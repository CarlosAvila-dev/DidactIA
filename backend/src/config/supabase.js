const jwt = require('jsonwebtoken');
const { createClient } = require('@supabase/supabase-js');
const { registrarErrorSeguro } = require('../security/sanitizers');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

const BUCKET_NAME = 'didactia-files';
const JWT_SECRET = process.env.JWT_SECRET || 'didactia_super_secret_key_2026';

// Política estricta: CERO generación de imágenes con IA
const LIMITE_IMAGENES_IA = 0;

function obtenerMesAnioActual() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

async function obtenerOInicializarUsoMensual(usuarioId) {
  const mesAnio = obtenerMesAnioActual();
  let { data: uso } = await supabase
    .from('uso_mensual')
    .select('*')
    .eq('usuario_id', usuarioId)
    .eq('mes_anio', mesAnio)
    .maybeSingle();

  if (!uso) {
    const { data: nuevoUso, error } = await supabase
      .from('uso_mensual')
      .upsert(
        {
          usuario_id: usuarioId,
          mes_anio: mesAnio,
          planeaciones_generadas: 0,
          mensajes_enviados: 0,
          imagenes_generadas: LIMITE_IMAGENES_IA
        },
        { onConflict: 'usuario_id,mes_anio' }
      )
      .select()
      .single();

    if (error) throw error;
    uso = nuevoUso;
  }

  // Garantizar invariante de cero imágenes con IA en memoria
  uso.imagenes_generadas = LIMITE_IMAGENES_IA;
  return uso;
}

/**
 * Incremento atómico mediante RPC incrementar_uso en PostgreSQL (Candado 3),
 * con respaldo seguro en caso de error transitorio. Bloquea imagenes_generadas.
 */
async function incrementarUsoAtomico(usuarioId, campo, usoActual = null) {
  if (!['planeaciones_generadas', 'mensajes_enviados'].includes(campo)) {
    throw new Error(`Campo de cuota no permitido (${campo}). Política: limite_imagenes = 0.`);
  }

  const mesAnio = obtenerMesAnioActual();
  const { data: rpcData, error: rpcErr } = await supabase.rpc('incrementar_uso', {
    p_usuario: usuarioId,
    p_mes: mesAnio,
    p_campo: campo
  });

  if (!rpcErr && rpcData) {
    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (row) {
      row.imagenes_generadas = LIMITE_IMAGENES_IA;
      return row;
    }
  }

  // Fallback seguro si RPC no devolvió fila
  const base = usoActual || (await obtenerOInicializarUsoMensual(usuarioId));
  const nuevoValor = Number(base[campo] || 0) + 1;
  const { data: actualizado, error: upErr } = await supabase
    .from('uso_mensual')
    .update({
      [campo]: nuevoValor,
      imagenes_generadas: LIMITE_IMAGENES_IA
    })
    .eq('id', base.id)
    .eq('usuario_id', usuarioId)
    .select()
    .single();

  if (upErr) throw upErr;
  return actualizado;
}

async function obtenerSuscripcionActiva(usuarioId) {
  const { data: suscripcion } = await supabase
    .from('suscripciones')
    .select('*, planes(*)')
    .eq('usuario_id', usuarioId)
    .in('estado', ['trial', 'active'])
    .gt('fecha_vencimiento', new Date().toISOString())
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (suscripcion?.planes) {
    suscripcion.planes.limite_imagenes = LIMITE_IMAGENES_IA;
  }
  return suscripcion || null;
}

async function verificarAcceso(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    const sessionToken = req.headers['x-session-token'];

    if (!authHeader || !authHeader.startsWith('Bearer ') || !sessionToken) {
      return res.status(401).json({ error: 'NO_AUTHORIZED', message: 'Credenciales incompletas.' });
    }

    const token = authHeader.split(' ')[1];
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'INVALID_TOKEN', message: 'Tu sesión expiró.' });
    }

    const { data: usuario, error } = await supabase
      .from('usuarios')
      .select('id, nombre, email, rol, grado_escolar, session_token, onboarding_completado, created_at')
      .eq('id', decoded.id)
      .single();

    if (error || !usuario) {
      return res.status(401).json({ error: 'USER_NOT_FOUND', message: 'Usuario no encontrado.' });
    }

    if (usuario.session_token !== sessionToken) {
      return res.status(401).json({
        error: 'SESSION_DUPLICATED',
        message: 'Se inició sesión con esta cuenta en otro dispositivo.'
      });
    }

    req.usuario = usuario;
    next();
  } catch (err) {
    registrarErrorSeguro('verificarAcceso', err);
    res.status(500).json({ error: 'SERVER_ERROR' });
  }
}

function verificarMembresia(tipoConsumo = 'mensaje') {
  return async (req, res, next) => {
    try {
      const uso = await obtenerOInicializarUsoMensual(req.usuario.id);
      req.usoMensual = uso;

      // Regla 5 SPEC: cuentas con rol = 'admin' operan sin límites de cuota ni bloqueos
      if (req.usuario.rol === 'admin') {
        const subAdmin = await obtenerSuscripcionActiva(req.usuario.id);
        req.suscripcion = subAdmin;
        req.plan = subAdmin?.planes || {
          nombre: 'Plan Administrador',
          limite_planeaciones: 999999,
          limite_mensajes_ia: 999999,
          limite_grupos: 999,
          limite_plantillas: 999,
          limite_imagenes: 0,
          permite_pdf_a_word: true
        };
        return next();
      }

      const suscripcion = await obtenerSuscripcionActiva(req.usuario.id);
      if (!suscripcion || !suscripcion.planes) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_OR_LIMIT_BLOCKED',
          message: 'Tu periodo de prueba o membresía ha vencido. Activa un plan para continuar.'
        });
      }

      const plan = suscripcion.planes;

      if (tipoConsumo === 'mensaje' && uso.mensajes_enviados >= plan.limite_mensajes_ia) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_OR_LIMIT_BLOCKED',
          message: `Alcanzaste tu límite de ${plan.limite_mensajes_ia} mensajes este mes.`
        });
      }

      if (tipoConsumo === 'planeacion' && uso.planeaciones_generadas >= plan.limite_planeaciones) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_OR_LIMIT_BLOCKED',
          message: `Alcanzaste tu límite de ${plan.limite_planeaciones} planeaciones este mes.`
        });
      }

      req.suscripcion = suscripcion;
      req.plan = plan;
      next();
    } catch (err) {
      registrarErrorSeguro('verificarMembresia', err);
      res.status(500).json({ error: 'SERVER_ERROR' });
    }
  };
}

module.exports = {
  supabase,
  BUCKET_NAME,
  JWT_SECRET,
  LIMITE_IMAGENES_IA,
  obtenerMesAnioActual,
  obtenerOInicializarUsoMensual,
  incrementarUsoAtomico,
  obtenerSuscripcionActiva,
  verificarAcceso,
  verificarMembresia
};
