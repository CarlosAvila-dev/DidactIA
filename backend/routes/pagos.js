const express = require('express');
const crypto = require('crypto');
const {
  verificarFirmaHmacWebhook,
  registrarErrorSeguro
} = require('../security');

const VIGENCIA_QR_MS = 5 * 60 * 1000; // 5 minutos (SPEC 5.2)

const SELLOS_CONFIANZA_CODI = [
  'Cero datos bancarios expuestos: autorizas dentro de la app de tu propio banco.',
  '0% de comisión y sin cargos ocultos: pagas exactamente el monto de tu plan.',
  'Activación en segundos (24/7): desbloqueo automático al autorizar.',
  'Sin cobros automáticos forzosos: control total para renovar cada mes.'
];

const INSTRUCCIONES_CODI = [
  'Paso 1: Abre la app de tu banco en tu celular y entra a CoDi / Pagar con QR.',
  'Paso 2: Escanea el código en pantalla y verifica que diga DidactIA y el monto de tu plan.',
  'Paso 3: Autoriza con tu huella o clave y ¡listo! Tu pantalla se actualizará sola.'
];

function generarReferenciaCodi() {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `DID${ts}${rnd}`.slice(0, 30);
}

function construirPayloadsCodi({ referenciaCodi, montoMxn, nombrePlan, expiraEpochMs }) {
  const clabeRespaldo = (process.env.CODI_SPEI_CLABE || '646180000000000007').trim();
  const concepto = `DidactIA ${nombrePlan}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .trim()
    .slice(0, 40);

  const montoFijo = Number(Number(montoMxn).toFixed(2));

  // Payload estructurado CoDi para renderizar QR dinámico en PC/Laptop
  const qrPayload = JSON.stringify({
    TYP: 19,
    v: {
      DEV: 'DidactIA',
      NAM: 'DidactIA Educacion',
      ACC: clabeRespaldo
    },
    ic: {
      IDC: referenciaCodi,
      DES: concepto,
      AMO: montoFijo,
      DAT: expiraEpochMs
    },
    CRY: 'MXN'
  });

  // Deep-link directo para experiencia Móvil (SPEC 5.2)
  const params = new URLSearchParams({
    ref: referenciaCodi,
    amo: montoFijo.toFixed(2),
    des: concepto,
    ben: 'DidactIA',
    acc: clabeRespaldo,
    exp: String(expiraEpochMs)
  });
  const deepLinkMovil = `codi://cobro?${params.toString()}`;

  return {
    qrPayload,
    deepLinkMovil,
    clabeRespaldo
  };
}

function crearRouterPagos({ supabase, verificarAcceso, obtenerOInicializarUsoMensual }) {
  const router = express.Router();

  // 1) Catálogo de planes: GET /api/planes
  router.get('/planes', async (_req, res) => {
    try {
      const { data: planes, error } = await supabase
        .from('planes')
        .select(
          'id, nombre, precio_mxn, limite_planeaciones, limite_mensajes_ia, limite_grupos, limite_plantillas, permite_pdf_a_word'
        )
        .order('precio_mxn', { ascending: true });

      if (error) throw error;

      return res.json({
        planes: planes || [],
        sellos_confianza: SELLOS_CONFIANZA_CODI,
        instrucciones_codi: INSTRUCCIONES_CODI
      });
    } catch (err) {
      registrarErrorSeguro('GET /api/planes', err);
      return res.status(500).json({
        error: 'PLANES_LOAD_ERROR',
        message: 'No se pudo cargar el catálogo de planes.'
      });
    }
  });

  // 2) Crear intento de cobro CoDi / SPEI: POST /api/pagos/crear-intento
  router.post('/pagos/crear-intento', verificarAcceso, async (req, res) => {
    try {
      const uid = req.usuario.id; // INT
      const planId = Number(req.body?.plan_id);

      if (!Number.isInteger(planId) || planId <= 0) {
        return res.status(400).json({
          error: 'INVALID_PLAN_ID',
          message: 'Selecciona un plan válido.'
        });
      }

      const { data: plan, error: planErr } = await supabase
        .from('planes')
        .select('*')
        .eq('id', planId)
        .maybeSingle();

      if (planErr) throw planErr;
      if (!plan) {
        return res.status(404).json({
          error: 'PLAN_NOT_FOUND',
          message: 'El plan seleccionado no existe.'
        });
      }

      const montoPlan = Number(plan.precio_mxn);
      if (!Number.isFinite(montoPlan) || montoPlan <= 0) {
        return res.status(400).json({
          error: 'FREE_PLAN_NO_CHECKOUT',
          message: 'El plan de Prueba Gratuita no requiere pago CoDi.'
        });
      }

      // Expirar intentos pendientes vencidos (> 5 min) de este mismo usuario (anti-IDOR)
      const limiteExpiradoIso = new Date(Date.now() - VIGENCIA_QR_MS).toISOString();
      await supabase
        .from('intentos_pago_codi')
        .update({ estado: 'expired' })
        .eq('usuario_id', uid)
        .eq('estado', 'pending')
        .lt('created_at', limiteExpiradoIso);

      const referenciaCodi = generarReferenciaCodi();
      const ahoraMs = Date.now();
      const expiraEpochMs = ahoraMs + VIGENCIA_QR_MS;
      const expiraAtIso = new Date(expiraEpochMs).toISOString();

      const { qrPayload, deepLinkMovil, clabeRespaldo } = construirPayloadsCodi({
        referenciaCodi,
        montoMxn: montoPlan,
        nombrePlan: plan.nombre,
        expiraEpochMs
      });

      const { data: intento, error: insErr } = await supabase
        .from('intentos_pago_codi')
        .insert({
          usuario_id: uid,
          plan_id: plan.id,
          referencia_codi: referenciaCodi,
          monto_mxn: montoPlan,
          estado: 'pending',
          qr_payload: qrPayload,
          deep_link_movil: deepLinkMovil,
          clabe_spei_respaldo: clabeRespaldo
        })
        .select('*')
        .single();

      if (insErr) throw insErr;

      return res.status(201).json({
        intento: {
          id: intento.id,
          referencia_codi: intento.referencia_codi,
          plan_id: plan.id,
          plan_nombre: plan.nombre,
          monto_mxn: Number(intento.monto_mxn),
          estado: intento.estado,
          vigencia_segundos: Math.floor(VIGENCIA_QR_MS / 1000),
          expira_at: expiraAtIso,
          qr_payload: intento.qr_payload,
          deep_link_movil: intento.deep_link_movil,
          clabe_spei_respaldo: intento.clabe_spei_respaldo,
          created_at: intento.created_at
        },
        sellos_confianza: SELLOS_CONFIANZA_CODI,
        instrucciones_codi: INSTRUCCIONES_CODI
      });
    } catch (err) {
      registrarErrorSeguro('POST /api/pagos/crear-intento', err);
      return res.status(500).json({
        error: 'PAYMENT_INTENT_ERROR',
        message: 'No se pudo generar la referencia de pago CoDi.'
      });
    }
  });

  // 3) Polling de estado cada 3s: GET /api/pagos/estado/:referencia (con filtro anti-IDOR)
  router.get('/pagos/estado/:referencia', verificarAcceso, async (req, res) => {
    try {
      const uid = req.usuario.id; // INT
      const referencia = String(req.params.referencia || '').trim();

      if (!/^[A-Za-z0-9_-]{4,64}$/.test(referencia)) {
        return res.status(400).json({
          error: 'INVALID_REFERENCE',
          message: 'Formato de referencia inválido.'
        });
      }

      // Candado #1 Anti-IDOR: filtro obligatorio .eq('usuario_id', req.usuario.id)
      const { data: intento, error } = await supabase
        .from('intentos_pago_codi')
        .select('*, planes(*)')
        .eq('referencia_codi', referencia)
        .eq('usuario_id', uid)
        .maybeSingle();

      if (error) throw error;
      if (!intento) {
        return res.status(404).json({
          error: 'PAYMENT_ATTEMPT_NOT_FOUND',
          message: 'Intento de pago no encontrado.'
        });
      }

      const creadoMs = new Date(intento.created_at).getTime();
      const expiraMs = creadoMs + VIGENCIA_QR_MS;
      let estadoActual = intento.estado;

      if (estadoActual === 'pending' && Date.now() > expiraMs) {
        estadoActual = 'expired';
        await supabase
          .from('intentos_pago_codi')
          .update({ estado: 'expired' })
          .eq('id', intento.id)
          .eq('usuario_id', uid)
          .eq('estado', 'pending');
      }

      let suscripcionActiva = null;
      let usoMensual = null;

      if (estadoActual === 'paid') {
        const [{ data: sub }, uso] = await Promise.all([
          supabase
            .from('suscripciones')
            .select('*, planes(*)')
            .eq('usuario_id', uid)
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle(),
          obtenerOInicializarUsoMensual(uid)
        ]);
        suscripcionActiva = sub || null;
        usoMensual = uso || null;
      }

      return res.json({
        referencia_codi: intento.referencia_codi,
        estado: estadoActual,
        monto_mxn: Number(intento.monto_mxn),
        paid_at: intento.paid_at,
        expira_at: new Date(expiraMs).toISOString(),
        segundos_restantes:
          estadoActual === 'pending' ? Math.max(0, Math.floor((expiraMs - Date.now()) / 1000)) : 0,
        plan: intento.planes || null,
        suscripcion: suscripcionActiva,
        uso_mensual: usoMensual
      });
    } catch (err) {
      registrarErrorSeguro('GET /api/pagos/estado/:referencia', err);
      return res.status(500).json({
        error: 'PAYMENT_STATUS_ERROR',
        message: 'No se pudo consultar el estado del pago.'
      });
    }
  });

  // 4) Webhook CoDi / SPEI: POST /api/webhooks/pagos (Candado #5)
  router.post('/webhooks/pagos', async (req, res) => {
    try {
      const webhookSecret = process.env.CODI_WEBHOOK_SECRET;
      if (!webhookSecret) {
        registrarErrorSeguro('POST /api/webhooks/pagos', new Error('CODI_WEBHOOK_SECRET ausente'));
        return res.status(503).json({
          error: 'WEBHOOK_NOT_CONFIGURED',
          message: 'Configuración de webhook incompleta.'
        });
      }

      const signatureHeader =
        req.headers['x-codi-signature'] || req.headers['x-webhook-signature'];

      // 1. Validación estricta de firma HMAC-SHA256 con crypto.timingSafeEqual sobre rawBody
      const firmaValida = verificarFirmaHmacWebhook(req.rawBody, signatureHeader, webhookSecret);
      if (!firmaValida) {
        return res.status(401).json({
          error: 'INVALID_WEBHOOK_SIGNATURE',
          message: 'Firma HMAC-SHA256 inválida.'
        });
      }

      const referenciaCodi = String(
        req.body?.referencia_codi || req.body?.referencia || ''
      ).trim();
      const montoRecibido = Number(req.body?.monto_mxn ?? req.body?.monto);
      const estadoEvento = String(req.body?.estado || req.body?.status || '')
        .trim()
        .toLowerCase();

      if (!referenciaCodi || !Number.isFinite(montoRecibido)) {
        return res.status(400).json({
          error: 'INVALID_WEBHOOK_PAYLOAD',
          message: 'Faltan referencia_codi o monto_mxn válidos.'
        });
      }

      const { data: intento, error: findErr } = await supabase
        .from('intentos_pago_codi')
        .select('*, planes(*)')
        .eq('referencia_codi', referenciaCodi)
        .maybeSingle();

      if (findErr) throw findErr;
      if (!intento) {
        return res.status(404).json({
          error: 'REFERENCE_NOT_FOUND',
          message: 'Referencia CoDi no registrada.'
        });
      }

      // 2. Idempotencia estricta por referencia_codi
      if (intento.estado === 'paid') {
        return res.status(200).json({
          received: true,
          idempotent: true,
          referencia_codi: referenciaCodi,
          estado: 'paid'
        });
      }

      // Eventos de rechazo o expiración notificados por la pasarela
      const estadosFallidos = ['failed', 'rejected', 'canceled', 'cancelled', 'expired'];
      if (estadosFallidos.includes(estadoEvento)) {
        const nuevoEstado = estadoEvento === 'expired' ? 'expired' : 'failed';
        await supabase
          .from('intentos_pago_codi')
          .update({
            estado: nuevoEstado,
            webhook_raw: req.body
          })
          .eq('id', intento.id)
          .neq('estado', 'paid');

        return res.status(200).json({
          received: true,
          idempotent: false,
          referencia_codi: referenciaCodi,
          estado: nuevoEstado
        });
      }

      const estadosAprobados = ['paid', 'approved', 'completed', 'succeeded', 'liquidado'];
      if (!estadosAprobados.includes(estadoEvento)) {
        return res.status(400).json({
          error: 'UNSUPPORTED_PAYMENT_STATE',
          message: 'Estado de pago no reconocido.'
        });
      }

      // 3. Verificación estricta de monto contra planes.precio_mxn e intento.monto_mxn
      const precioPlan = Number(intento.planes?.precio_mxn);
      const montoEsperadoIntento = Number(intento.monto_mxn);

      if (
        !Number.isFinite(precioPlan) ||
        Math.abs(montoRecibido - precioPlan) > 0.005 ||
        Math.abs(montoRecibido - montoEsperadoIntento) > 0.005
      ) {
        await supabase
          .from('intentos_pago_codi')
          .update({
            estado: 'failed',
            webhook_raw: req.body
          })
          .eq('id', intento.id)
          .neq('estado', 'paid');

        return res.status(400).json({
          error: 'AMOUNT_MISMATCH',
          message: 'El monto recibido no coincide con el precio oficial del plan.'
        });
      }

      // 4. Transición atómica a 'paid' en PostgreSQL (evita doble activación concurrente)
      const ahora = new Date();
      const ahoraIso = ahora.toISOString();

      const { data: intentoPagado, error: updErr } = await supabase
        .from('intentos_pago_codi')
        .update({
          estado: 'paid',
          paid_at: ahoraIso,
          webhook_raw: req.body
        })
        .eq('id', intento.id)
        .neq('estado', 'paid')
        .select('*')
        .maybeSingle();

      if (updErr) throw updErr;

      // Si otro webhook idéntico concurrente ganó el lock milisegundos antes:
      if (!intentoPagado) {
        return res.status(200).json({
          received: true,
          idempotent: true,
          referencia_codi: referenciaCodi,
          estado: 'paid'
        });
      }

      // 5. Activar o extender suscripción de 30 días para el usuario (INT)
      const { data: subVigente } = await supabase
        .from('suscripciones')
        .select('*')
        .eq('usuario_id', intento.usuario_id)
        .eq('estado', 'active')
        .gt('fecha_vencimiento', ahoraIso)
        .order('fecha_vencimiento', { ascending: false })
        .limit(1)
        .maybeSingle();

      // Si renueva el mismo plan antes de vencer, conserva sus días restantes + 30 días
      const baseVencimiento =
        subVigente && subVigente.plan_id === intento.plan_id
          ? new Date(subVigente.fecha_vencimiento)
          : ahora;

      const nuevoVencimiento = new Date(
        baseVencimiento.getTime() + 30 * 24 * 60 * 60 * 1000
      ).toISOString();

      // Cerrar suscripciones previas activas/trial del usuario
      await supabase
        .from('suscripciones')
        .update({
          estado: 'canceled',
          updated_at: ahoraIso
        })
        .eq('usuario_id', intento.usuario_id)
        .in('estado', ['trial', 'active']);

      const { error: subInsErr } = await supabase.from('suscripciones').insert({
        usuario_id: intento.usuario_id,
        plan_id: intento.plan_id,
        estado: 'active',
        proveedor_sub_id: referenciaCodi,
        fecha_inicio: ahoraIso,
        fecha_vencimiento: nuevoVencimiento,
        updated_at: ahoraIso
      });

      if (subInsErr) throw subInsErr;

      await obtenerOInicializarUsoMensual(intento.usuario_id);

      return res.status(200).json({
        received: true,
        idempotent: false,
        activated: true,
        referencia_codi: referenciaCodi,
        estado: 'paid',
        fecha_vencimiento: nuevoVencimiento
      });
    } catch (err) {
      registrarErrorSeguro('POST /api/webhooks/pagos', err);
      return res.status(500).json({
        error: 'WEBHOOK_PROCESSING_ERROR',
        message: 'Error procesando notificación de pago.'
      });
    }
  });

  return router;
}

module.exports = { crearRouterPagos };
