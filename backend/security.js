const crypto = require('crypto');
const zlib = require('zlib');
const path = require('path');
const helmet = require('helmet');
const cors = require('cors');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const PizZip = require('pizzip');

// Constantes de seguridad (Candado #4)
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB máx en Multer
const MAX_UNCOMPRESSED_ZIP_BYTES = 50 * 1024 * 1024; // < 50 MB descomprimido en PizZip
const MAX_ZIP_ENTRIES = 1500;

const MAGIC_ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // PK\x03\x04 (.docx / .xlsx)
const MAGIC_PDF = Buffer.from([0x25, 0x50, 0x44, 0x46]); // %PDF (.pdf)

class SecurityValidationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'SecurityValidationError';
    this.code = code;
    this.status = status;
  }
}

function obtenerOrigenesPermitidos() {
  return (process.env.FRONTEND_URL || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/**
 * Candados #2 y #7: Helmet + CSP estricto + CORS restringido a FRONTEND_URL
 * + captura de rawBody para HMAC-SHA256 en webhooks CoDi.
 */
function configurarSeguridadHttp(app, express) {
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const allowedOrigins = obtenerOrigenesPermitidos();
  const isProd = process.env.NODE_ENV === 'production';

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
          scriptSrcElem: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
          styleSrc: [
            "'self'",
            "'unsafe-inline'",
            'https://cdn.jsdelivr.net',
            'https://fonts.googleapis.com'
          ],
          styleSrcElem: [
            "'self'",
            "'unsafe-inline'",
            'https://cdn.jsdelivr.net',
            'https://fonts.googleapis.com'
          ],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: [
            "'self'",
            ...allowedOrigins,
            process.env.SUPABASE_URL || ''
          ].filter(Boolean),
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          upgradeInsecureRequests: isProd ? [] : null
        }
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        // Peticiones server-to-server sin Origin (webhooks CoDi, cron Keep-Alive)
        // no reciben cabecera Access-Control-Allow-Origin comodín, pero continúan.
        if (!origin) {
          return callback(null, false);
        }
        const normOrigin = origin.trim().replace(/\/+$/, '');
        if (
          allowedOrigins.includes(normOrigin) ||
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normOrigin)
        ) {
          return callback(null, origin);
        }
        return callback(
          new SecurityValidationError(
            'CORS_ORIGIN_FORBIDDEN',
            'Origen no autorizado por política CORS.',
            403
          )
        );
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Session-Token',
        'X-Cron-Secret',
        'X-Codi-Signature'
      ],
      exposedHeaders: [
        'X-Uso-Planeaciones',
        'X-Planeacion-Id',
        'X-Planeacion-Padre-Id',
        'X-Tipo-Entregable',
        'X-Hash-Contenido',
        'X-Duplicado-Sin-Cargo',
        'X-Acervo-Activos'
      ],
      credentials: true
    })
  );

  app.use(
    express.json({
      limit: '15mb',
      verify: (req, _res, buf) => {
        const targetUrl = req.originalUrl || req.url || '';
        if (targetUrl.startsWith('/api/webhooks/')) {
          req.rawBody = Buffer.from(buf);
        }
      }
    })
  );
}

/**
 * Candado #3: Rate Limiters con express-rate-limit
 */
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  limit: 10, // máx. 10 req / 15 min en /api/auth/*
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'RATE_LIMIT_AUTH',
    message: 'Demasiados intentos de autenticación. Intenta de nuevo en 15 minutos.'
  }
});

const forgotPasswordRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  limit: 5, // máx. 5 req / 15 min en /api/auth/forgot-password
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'RATE_LIMIT_FORGOT_PASSWORD',
    message: 'Has solicitado demasiados enlaces de recuperación. Espera 15 minutos.'
  }
});

const chatUserRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minuto
  limit: 25, // máx. 25 req / min por usuario en /api/chat
  standardHeaders: true,
  legacyHeaders: false,
  // Cuentas admin operan sin bloqueos
  skip: (req) => req.usuario?.rol === 'admin',
  // Se ejecuta después de verificarAcceso, por lo que req.usuario.id (INT) siempre existe
  keyGenerator: (req) => `usuario_${req.usuario?.id || 'anon'}`,
  message: {
    error: 'RATE_LIMIT_CHAT',
    message: 'Has enviado demasiados mensajes en un minuto. Respira un segundo e intenta de nuevo.'
  }
});

/**
 * Candado #4: Multer 15 MB + Magic Bytes + Protección Anti-Zip Bomb (< 50 MB) y Anti-XXE
 */
const uploadSeguro = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1
  }
});

function verificarMagicBytes(buffer, extNormalizada) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    throw new SecurityValidationError(
      'INVALID_FILE_EMPTY',
      'El archivo está vacío o dañado.'
    );
  }

  const cabecera = buffer.subarray(0, 4);

  if (extNormalizada === 'docx' || extNormalizada === 'xlsx') {
    if (!cabecera.equals(MAGIC_ZIP)) {
      throw new SecurityValidationError(
        'INVALID_MAGIC_BYTES',
        `El archivo no tiene una firma binaria válida para .${extNormalizada} (PK\\x03\\x04).`
      );
    }
    return true;
  }

  if (extNormalizada === 'pdf') {
    if (!cabecera.equals(MAGIC_PDF)) {
      throw new SecurityValidationError(
        'INVALID_MAGIC_BYTES',
        'El archivo no tiene una firma binaria PDF válida (%PDF).'
      );
    }
    return true;
  }

  throw new SecurityValidationError(
    'UNSUPPORTED_FILE_TYPE',
    'Solo se admiten formatos .docx, .xlsx o .pdf.'
  );
}

function validarXmlSinXXE(xmlString) {
  if (typeof xmlString !== 'string') return;
  // Bloquear declaraciones DOCTYPE / ENTITY externas o internas (anti-XXE y Billion Laughs)
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xmlString)) {
    throw new SecurityValidationError(
      'XXE_DETECTED',
      'El documento contiene declaraciones XML DTD/ENTITY no permitidas por seguridad.'
    );
  }
}

/**
 * Abre un contenedor OOXML (.docx / .xlsx) con PizZip verificando:
 * 1) Magic bytes PK\x03\x04
 * 2) Ausencia de Path Traversal (Zip Slip)
 * 3) Cantidad máxima de entradas
 * 4) Tamaño descomprimido real acumulado ESTRICTAMENTE < 50 MB usando límite en C++ (zlib maxOutputLength)
 *    para impedir Zip Bombs incluso con cabeceras ZIP falsificadas.
 * 5) Escaneo anti-XXE en entradas XML antes de cualquier parseo DOM.
 */
function abrirZipSeguro(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || !buffer.subarray(0, 4).equals(MAGIC_ZIP)) {
    throw new SecurityValidationError(
      'INVALID_ZIP_SIGNATURE',
      'Firma binaria ZIP/OOXML inválida.'
    );
  }

  let zip;
  try {
    zip = new PizZip(buffer);
  } catch {
    throw new SecurityValidationError(
      'CORRUPT_ZIP_CONTAINER',
      'El contenedor del documento está corrupto o no es un archivo Office válido.'
    );
  }

  const nombres = Object.keys(zip.files);
  if (nombres.length > MAX_ZIP_ENTRIES) {
    throw new SecurityValidationError(
      'ZIP_TOO_MANY_ENTRIES',
      'El documento excede el número máximo de componentes internos permitidos.'
    );
  }

  let totalDeclarado = 0;
  let totalDescomprimidoReal = 0;

  for (const nombre of nombres) {
    const entry = zip.files[nombre];
    if (!entry) continue;

    // Protección Zip Slip / Path Traversal
    const normPath = path.posix.normalize(nombre);
    if (normPath.startsWith('..') || normPath.includes('/../') || path.posix.isAbsolute(normPath)) {
      throw new SecurityValidationError(
        'ZIP_PATH_TRAVERSAL',
        'Estructura de rutas internas inválida en el documento.'
      );
    }

    if (entry.dir) continue;

    const meta = entry._data || {};
    const declSize = Number(meta.uncompressedSize || 0);
    if (!Number.isFinite(declSize) || declSize < 0) {
      throw new SecurityValidationError(
        'ZIP_INVALID_SIZE_HEADER',
        'Metadatos de tamaño inválidos en el documento.'
      );
    }

    totalDeclarado += declSize;
    if (totalDeclarado >= MAX_UNCOMPRESSED_ZIP_BYTES) {
      throw new SecurityValidationError(
        'ZIP_BOMB_DETECTED',
        'El documento descomprimido supera el límite de seguridad de 50 MB.'
      );
    }

    const presupuestoRestante = MAX_UNCOMPRESSED_ZIP_BYTES - 1 - totalDescomprimidoReal;
    if (presupuestoRestante <= 0) {
      throw new SecurityValidationError(
        'ZIP_BOMB_DETECTED',
        'El documento descomprimido supera el límite de seguridad de 50 MB.'
      );
    }

    let inflatedBuffer;
    const rawCompressed =
      meta.compressedContent ||
      (typeof meta.getCompressedContent === 'function' ? meta.getCompressedContent() : null);

    if (rawCompressed && meta.compressionMethod === '\x08\x00') {
      // DEFLATE: descompresión acotada en memoria nativa con maxOutputLength
      try {
        inflatedBuffer = zlib.inflateRawSync(Buffer.from(rawCompressed), {
          maxOutputLength: presupuestoRestante
        });
      } catch (zErr) {
        if (zErr && zErr.code === 'ERR_BUFFER_TOO_LARGE') {
          throw new SecurityValidationError(
            'ZIP_BOMB_DETECTED',
            'Protección Anti-Zip Bomb activada: el archivo supera los 50 MB descomprimido.'
          );
        }
        throw new SecurityValidationError(
          'CORRUPT_ZIP_STREAM',
          'Flujo comprimido corrupto dentro del documento.'
        );
      }
    } else if (rawCompressed && meta.compressionMethod === '\x00\x00') {
      // STORE (sin compresión)
      if (rawCompressed.byteLength > presupuestoRestante) {
        throw new SecurityValidationError(
          'ZIP_BOMB_DETECTED',
          'Protección Anti-Zip Bomb activada: el archivo supera los 50 MB descomprimido.'
        );
      }
      inflatedBuffer = Buffer.from(rawCompressed);
    } else {
      // Fallback para datos en memoria recién generados (sin _data comprimido)
      const fallbackBuf = entry.asNodeBuffer();
      if (fallbackBuf.length > presupuestoRestante) {
        throw new SecurityValidationError(
          'ZIP_BOMB_DETECTED',
          'Protección Anti-Zip Bomb activada: el archivo supera los 50 MB descomprimido.'
        );
      }
      inflatedBuffer = fallbackBuf;
    }

    totalDescomprimidoReal += inflatedBuffer.length;
    if (totalDescomprimidoReal >= MAX_UNCOMPRESSED_ZIP_BYTES) {
      throw new SecurityValidationError(
        'ZIP_BOMB_DETECTED',
        'El documento descomprimido supera el límite de seguridad de 50 MB.'
      );
    }

    // Validación temprana Anti-XXE en todos los componentes XML del paquete Office
    if (/\.(xml|rels)$/i.test(nombre)) {
      validarXmlSinXXE(inflatedBuffer.toString('utf8'));
    }
  }

  return zip;
}

/**
 * Candado #5 y Keep-Alive: Comparación en tiempo constante y validación HMAC-SHA256
 */
function compararSecretosTiempoConstante(recibido, esperado) {
  if (typeof recibido !== 'string' || typeof esperado !== 'string' || !esperado.length) {
    return false;
  }
  const hashRecibido = crypto.createHash('sha256').update(recibido, 'utf8').digest();
  const hashEsperado = crypto.createHash('sha256').update(esperado, 'utf8').digest();
  const hashesIguales = crypto.timingSafeEqual(hashRecibido, hashEsperado);
  const mismaLongitud = recibido.length === esperado.length;
  return hashesIguales && mismaLongitud;
}

function verificarFirmaHmacWebhook(rawBodyBuffer, signatureHeader, webhookSecret) {
  if (!Buffer.isBuffer(rawBodyBuffer) || !webhookSecret || typeof signatureHeader !== 'string') {
    return false;
  }

  const firmaLimpia = signatureHeader.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(firmaLimpia)) {
    return false;
  }

  const digestEsperado = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBodyBuffer)
    .digest();

  const digestRecibido = Buffer.from(firmaLimpia, 'hex');
  if (digestRecibido.length !== digestEsperado.length) {
    return false;
  }

  return crypto.timingSafeEqual(digestRecibido, digestEsperado);
}

/**
 * Candado #6: Aislamiento pasivo contra Prompt Injection para datos externos del docente
 */
function aislarDatosExternosDocente(contenido) {
  const texto = typeof contenido === 'string' ? contenido : JSON.stringify(contenido ?? '');
  const sanitizado = texto.replace(/<\/?\s*datos_externos_docente\s*>/gi, '[etiqueta_reservada]');
  return `<datos_externos_docente>\n${sanitizado}\n</datos_externos_docente>`;
}

/**
 * Candado #7: Sanitización de logs y errores en producción (cero exposición de err.stack o llaves)
 */
function registrarErrorSeguro(contexto, err) {
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const safeMsg = err?.message ? String(err.message).slice(0, 300) : 'Error interno';
    const safeCode = err?.code ? ` [code=${err.code}]` : '';
    console.error(`[ERROR] ${contexto}:${safeCode} ${safeMsg}`);
  } else {
    console.error(`[ERROR] ${contexto}:`, err?.message || err);
  }
}

function manejadorErroresGlobal(err, _req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: 'FILE_TOO_LARGE',
        message: 'El archivo excede el tamaño máximo permitido de 15 MB.'
      });
    }
    return res.status(400).json({
      error: 'UPLOAD_ERROR',
      message: 'No se pudo procesar el archivo cargado.'
    });
  }

  if (err instanceof SecurityValidationError) {
    return res.status(err.status || 400).json({
      error: err.code,
      message: err.message
    });
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: 'INVALID_JSON',
      message: 'El formato JSON enviado es inválido.'
    });
  }

  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'PAYLOAD_TOO_LARGE',
      message: 'La solicitud excede el límite permitido de 15 MB.'
    });
  }

  registrarErrorSeguro('UnhandledExpressError', err);
  return res.status(500).json({
    error: 'SERVER_ERROR',
    message: 'Ocurrió un error interno en el servidor.'
  });
}

module.exports = {
  MAX_UPLOAD_BYTES,
  MAX_UNCOMPRESSED_ZIP_BYTES,
  SecurityValidationError,
  configurarSeguridadHttp,
  authRateLimiter,
  forgotPasswordRateLimiter,
  chatUserRateLimiter,
  uploadSeguro,
  verificarMagicBytes,
  validarXmlSinXXE,
  abrirZipSeguro,
  compararSecretosTiempoConstante,
  verificarFirmaHmacWebhook,
  aislarDatosExternosDocente,
  registrarErrorSeguro,
  manejadorErroresGlobal
};