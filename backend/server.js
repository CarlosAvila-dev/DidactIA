require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');

const {
  supabase,
  JWT_SECRET,
  LIMITE_IMAGENES_IA,
  obtenerOInicializarUsoMensual,
  verificarAcceso
} = require('./src/config/supabase');
const { obtenerModeloPrincipal, obtenerCadenaModelos } = require('./src/ai/geminiEngine');
const { MAX_UPLOAD_BYTES, registrarErrorSeguro } = require('./src/security/sanitizers');
const {
  MAX_PDFS_ACTIVOS,
  construirEstadoAcervo,
  crearBibliotecarioRouter
} = require('./src/agents/bibliotecarioAgent');
const { crearAnatomistaRouter } = require('./src/agents/anatomistaAgent');
const { crearCopilotoRouter } = require('./src/agents/copilotoAgent');
const { crearEvaluadorEnsambladorRouter } = require('./src/agents/evaluadorEnsambladorAgent');

const app = express();
const PORT = process.env.PORT || 3000;

// ============================================================================
// CABECERAS DE SEGURIDAD HTTP Y CORS RESTRINGIDO (Candados 2 y 7 SPEC)
// ============================================================================
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; base-uri 'self'"
  );
  next();
});

const allowedOrigins = (process.env.FRONTEND_URL || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.length === 0) return callback(null, true);
      if (
        allowedOrigins.includes(origin) ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
      ) {
        return callback(null, true);
      }
      return callback(new Error('Origen no autorizado por política CORS.'));
    },
    exposedHeaders: [
      'X-Uso-Planeaciones',
      'X-Planeacion-Id',
      'X-Planeacion-Padre-Id',
      'X-Tipo-Entregable',
      'X-Hash-Contenido',
      'X-Duplicado-Sin-Cargo',
      'X-Acervo-Activos'
    ]
  })
);

app.use(express.json({ limit: '15mb' }));

// Almacenamiento 100% en memoria (Buffer en RAM, cero archivos temporales en disco)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES } // 15 MB máx
});

// ============================================================================
// HEALTHCHECK Y KEEP-ALIVE SUPABASE
// ============================================================================
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'didactia-v2-multiagente',
    motor_principal: obtenerModeloPrincipal(),
    limite_imagenes_ia: LIMITE_IMAGENES_IA,
    timestamp: Date.now()
  });
});

app.get('/api/health/keep-alive', async (req, res) => {
  try {
    const cronSecret = process.env.CRON_SECRET;
    const headerSecret = req.headers['x-cron-secret'] || '';

    if (!cronSecret) {
      return res.status(503).json({ error: 'CRON_SECRET_NOT_CONFIGURED' });
    }

    const bufExpected = Buffer.from(String(cronSecret));
    const bufProvided = Buffer.from(String(headerSecret));
    if (
      bufExpected.length !== bufProvided.length ||
      !crypto.timingSafeEqual(bufExpected, bufProvided)
    ) {
      return res.status(401).json({ error: 'UNAUTHORIZED_CRON' });
    }

    const { data, error } = await supabase.from('planes').select('id').limit(1);
    if (error) throw error;

    return res.json({ status: 'alive', planes_ping: Boolean(data), timestamp: Date.now() });
  } catch (err) {
    registrarErrorSeguro('GET /api/health/keep-alive', err);
    return res.status(500).json({ error: 'KEEP_ALIVE_ERROR' });
  }
});

// ============================================================================
// AUTENTICACIÓN, SESIÓN ÚNICA Y PANEL INICIAL
// ============================================================================
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'RATE_LIMIT_AUTH',
    message: 'Demasiados intentos de autenticación. Espera 15 minutos antes de intentar nuevamente.'
  }
});

app.post('/api/auth/register', authRateLimiter, async (req, res) => {
  try {
    const { nombre, email, password, grado_escolar } = req.body;
    if (!nombre || !email || !password) {
      return res.status(400).json({ error: 'Faltan campos obligatorios.' });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
    }

    const emailNorm = String(email).trim().toLowerCase();
    const { data: existe } = await supabase
      .from('usuarios')
      .select('id')
      .eq('email', emailNorm)
      .maybeSingle();

    if (existe) {
      return res.status(409).json({ error: 'Este correo ya está registrado.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const sessionToken = uuidv4();

    const { data: usuario, error: userErr } = await supabase
      .from('usuarios')
      .insert({
        nombre: String(nombre).trim(),
        email: emailNorm,
        password_hash: passwordHash,
        rol: 'maestra',
        grado_escolar: grado_escolar || 'Preescolar 2°',
        session_token: sessionToken,
        onboarding_completado: false
      })
      .select('id, nombre, email, rol, grado_escolar, onboarding_completado, created_at')
      .single();

    if (userErr) throw userErr;

    let { data: planPrueba } = await supabase
      .from('planes')
      .select('*')
      .ilike('nombre', '%Prueba%')
      .limit(1)
      .maybeSingle();

    if (!planPrueba) {
      const { data: primerPlan } = await supabase
        .from('planes')
        .select('*')
        .order('precio_mxn', { ascending: true })
        .limit(1)
        .maybeSingle();
      planPrueba = primerPlan;
    }

    if (planPrueba) {
      const vencimiento = new Date();
      vencimiento.setDate(vencimiento.getDate() + 7);
      await supabase.from('suscripciones').insert({
        usuario_id: usuario.id,
        plan_id: planPrueba.id,
        estado: 'trial',
        fecha_inicio: new Date().toISOString(),
        fecha_vencimiento: vencimiento.toISOString()
      });
    }

    await obtenerOInicializarUsoMensual(usuario.id);

    const token = jwt.sign({ id: usuario.id, rol: usuario.rol }, JWT_SECRET, { expiresIn: '30d' });
    res.status(201).json({ token, session_token: sessionToken, usuario });
  } catch (err) {
    registrarErrorSeguro('POST /api/auth/register', err);
    res.status(500).json({ error: 'No se pudo completar el registro.' });
  }
});

app.post('/api/auth/login', authRateLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Ingresa tu correo y contraseña.' });
    }

    const { data: usuario, error } = await supabase
      .from('usuarios')
      .select('*')
      .eq('email', String(email).trim().toLowerCase())
      .maybeSingle();

    if (error || !usuario) {
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    }

    const validPass = await bcrypt.compare(password, usuario.password_hash);
    if (!validPass) {
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    }

    const newSessionToken = uuidv4();
    await supabase
      .from('usuarios')
      .update({ session_token: newSessionToken })
      .eq('id', usuario.id);

    const token = jwt.sign({ id: usuario.id, rol: usuario.rol }, JWT_SECRET, { expiresIn: '30d' });
    const { password_hash, session_token, ...usuarioSeguro } = usuario;

    res.json({
      token,
      session_token: newSessionToken,
      usuario: usuarioSeguro
    });
  } catch (err) {
    registrarErrorSeguro('POST /api/auth/login', err);
    res.status(500).json({ error: 'Error al iniciar sesión.' });
  }
});

app.get('/api/auth/me', verificarAcceso, (req, res) => {
  const { session_token, ...usuarioSeguro } = req.usuario;
  res.json({ usuario: usuarioSeguro });
});

app.patch('/api/auth/onboarding', verificarAcceso, async (req, res) => {
  try {
    const completado = req.body.onboarding_completado !== false;
    const { data: usuario, error } = await supabase
      .from('usuarios')
      .update({ onboarding_completado: completado })
      .eq('id', req.usuario.id)
      .select('id, nombre, email, rol, grado_escolar, onboarding_completado, created_at')
      .single();

    if (error) throw error;
    res.json({ usuario });
  } catch (err) {
    registrarErrorSeguro('PATCH /api/auth/onboarding', err);
    res.status(500).json({ error: 'No se pudo actualizar el estado del tour.' });
  }
});

app.get('/api/dashboard/init', verificarAcceso, async (req, res) => {
  try {
    const uid = req.usuario.id;
    const usoMensual = await obtenerOInicializarUsoMensual(uid);

    const [
      { data: suscripcion },
      { data: plantillas },
      { data: documentosGuia },
      { data: sesionesChat },
      { data: planeaciones },
      { data: gruposDocente },
      { data: fichasDescriptivas }
    ] = await Promise.all([
      supabase
        .from('suscripciones')
        .select('*, planes(*)')
        .eq('usuario_id', uid)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('plantillas')
        .select('*')
        .eq('usuario_id', uid)
        .eq('activa', true)
        .order('created_at', { ascending: false }),
      supabase
        .from('documentos_guia')
        .select('*')
        .eq('usuario_id', uid)
        .order('activo_en_sesion', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('sesiones_chat')
        .select('*')
        .eq('usuario_id', uid)
        .order('updated_at', { ascending: false }),
      supabase
        .from('planeaciones')
        .select('*')
        .eq('usuario_id', uid)
        .order('created_at', { ascending: false }),
      supabase
        .from('grupos_docente')
        .select('*, alumnos(count)')
        .eq('usuario_id', uid)
        .order('created_at', { ascending: true }),
      supabase
        .from('fichas_descriptivas')
        .select('*')
        .eq('usuario_id', uid)
        .order('created_at', { ascending: false })
        .limit(30)
    ]);

    const planNormalizado = suscripcion?.planes
      ? { ...suscripcion.planes, limite_imagenes: LIMITE_IMAGENES_IA }
      : null;

    const listaGuias = documentosGuia || [];
    const activosCount = listaGuias.filter((g) => g.activo_en_sesion !== false).length;
    const estadoAcervo = construirEstadoAcervo(Math.min(activosCount, MAX_PDFS_ACTIVOS));

    const gruposFormateados = (gruposDocente || []).map((g) => ({
      ...g,
      total_alumnos: Array.isArray(g.alumnos) ? Number(g.alumnos[0]?.count || 0) : 0
    }));

    const { session_token, ...usuarioSeguro } = req.usuario;

    res.setHeader('X-Acervo-Activos', estadoAcervo.conteo);
    res.json({
      usuario: usuarioSeguro,
      suscripcion: suscripcion || null,
      plan: planNormalizado,
      uso_mensual: usoMensual,
      plantillas: plantillas || [],
      documentos_guia: listaGuias,
      acervo_estado: estadoAcervo,
      conteo_acervo_activos: estadoAcervo.conteo,
      sesiones_chat: sesionesChat || [],
      planeaciones: planeaciones || [],
      grupos_docente: gruposFormateados,
      fichas_descriptivas: fichasDescriptivas || [],
      arquitectura_ia: {
        modelo_principal: obtenerModeloPrincipal(),
        modelos_respaldo: obtenerCadenaModelos(),
        limite_imagenes: LIMITE_IMAGENES_IA
      }
    });
  } catch (err) {
    registrarErrorSeguro('GET /api/dashboard/init', err);
    res.status(500).json({ error: 'Error cargando datos del panel.' });
  }
});

// ============================================================================
// MONTAJE DE LOS 4 AGENTES ESPECIALIZADOS DE DIDACTIA v2.0
// ============================================================================
// 1. Agente Copiloto (POST /api/chat SSE + GET /api/sesiones/:id/mensajes)
app.use('/api', crearCopilotoRouter());

// 2. Agente Bibliotecario — Mi Acervo Didáctico (/api/acervo/* y /api/guias/* con tope 3/3)
app.use('/api', crearBibliotecarioRouter(upload));

// 3. Agente Anatomista Documental / Reciclador + Grupos y Alumnos (/api/plantillas/*, /api/grupos/*, /api/alumnos/*)
app.use('/api', crearAnatomistaRouter(upload));

// 4. Agente Evaluador y Ensamblador (/api/previsualizar-documento, /api/generar-documento, /api/planeaciones/*, /api/fichas-descriptivas)
app.use('/api', crearEvaluadorEnsambladorRouter());

// Bloqueo explícito de cualquier intento de endpoint de generación de imágenes con IA
app.all(/^\/api\/.*imagen/i, (req, res) => {
  res.status(410).json({
    error: 'IMAGE_GENERATION_DISABLED',
    limite_imagenes: 0,
    message:
      'La generación de imágenes con IA está desactivada (limite_imagenes = 0). Profe Vero sugiere términos exactos de búsqueda en YouTube, Pinterest y Google.'
  });
});

// Middleware global de errores seguros (sin exponer err.stack ni llaves internas)
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: 'FILE_TOO_LARGE',
        message: 'El archivo supera el límite máximo permitido de 15 MB.'
      });
    }
    return res.status(400).json({
      error: 'UPLOAD_ERROR',
      message: 'Error al procesar el archivo subido en memoria.'
    });
  }

  if (err?.message?.includes('CORS')) {
    return res.status(403).json({ error: 'CORS_BLOCKED', message: err.message });
  }

  registrarErrorSeguro('UnhandledMiddlewareError', err);
  if (!res.headersSent) {
    return res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'Ocurrió un error interno en el servidor.'
    });
  }
  next();
});
const path = require('path');
app.use(express.static(path.join(__dirname, '../frontend')));
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(
      `Servidor DidactIA v2.0 Multi-Agente (${obtenerModeloPrincipal()}) corriendo en http://localhost:${PORT}`
    );
  });
}

module.exports = app;
