const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  supabase,
  incrementarUsoAtomico,
  verificarAcceso,
  verificarMembresia
} = require('../config/supabase');
const { Type, ejecutarStreamCopilotoConRespaldo } = require('../ai/geminiEngine');
const { obtenerContextoBibliotecarioSesion } = require('./bibliotecarioAgent');
const {
  INSTRUCCION_BLINDAJE_PROMPT,
  aislarDatosExternos,
  registrarErrorSeguro
} = require('../security/sanitizers');

// Estado vivo en memoria de la Hoja Guiada por sesión (cero archivos en disco)
const estadoHojaGuiadaMemoria = new Map();

const BLOQUES_HOJA_GUIADA_DEFAULT = {
  encuadre_curricular: { etiqueta: 'Campo Formativo, Contenido y PDA', valor: '', listo: false },
  ejes_y_proposito: { etiqueta: 'Ejes Articuladores y Propósito', valor: '', listo: false },
  secuencia_inicio: { etiqueta: 'Inicio (Saberes previos y detonador)', valor: '', listo: false },
  secuencia_desarrollo: { etiqueta: 'Desarrollo (Actividades de la quincena)', valor: '', listo: false },
  secuencia_cierre: { etiqueta: 'Cierre y Socialización', valor: '', listo: false },
  materiales_y_recursos: { etiqueta: 'Materiales y Búsquedas (YouTube/Pinterest)', valor: '', listo: false },
  evaluacion_y_ajustes: { etiqueta: 'Evaluación Formativa y Ajustes Razonables', valor: '', listo: false }
};

function obtenerHojaGuiadaSesion(sesionId, esquemaPlantilla = null) {
  if (estadoHojaGuiadaMemoria.has(sesionId)) {
    return estadoHojaGuiadaMemoria.get(sesionId);
  }

  const campos = {};
  if (esquemaPlantilla && typeof esquemaPlantilla === 'object' && Object.keys(esquemaPlantilla).length > 0) {
    for (const [llave, meta] of Object.entries(esquemaPlantilla)) {
      const etiqueta = typeof meta === 'string' ? meta : meta?.etiqueta || llave;
      campos[llave] = { llave, etiqueta, valor: '', listo: false };
    }
  } else {
    for (const [llave, info] of Object.entries(BLOQUES_HOJA_GUIADA_DEFAULT)) {
      campos[llave] = { llave, etiqueta: info.etiqueta, valor: '', listo: false };
    }
  }

  const inicial = {
    campos,
    recursos_sugeridos: [],
    bloques_listos: [],
    updated_at: new Date().toISOString()
  };
  estadoHojaGuiadaMemoria.set(sesionId, inicial);
  return inicial;
}

function construirUrlBusquedaSegura(plataforma, termino) {
  const q = encodeURIComponent(String(termino || '').trim());
  const plat = String(plataforma || 'YouTube').toLowerCase();
  if (plat.includes('pinterest')) {
    return `https://www.pinterest.com.mx/search/pins/?q=${q}`;
  }
  if (plat.includes('google')) {
    return `https://www.google.com/search?tbm=isch&q=${q}`;
  }
  return `https://www.youtube.com/results?search_query=${q}`;
}

/**
 * Definición de herramientas nativas (Function Declarations) del Agente Copiloto
 * para emitir eventos SSE tool_event en vivo durante la charla con Profe Vero.
 */
function construirHerramientasCopiloto(llavesDisponibles = []) {
  const notaLlaves =
    llavesDisponibles.length > 0
      ? `Usa preferentemente una de las llaves de la plantilla activa: ${llavesDisponibles.join(', ')}.`
      : 'Usa llaves claras en snake_case como encuadre_curricular, secuencia_inicio, secuencia_desarrollo, secuencia_cierre, materiales_y_recursos, evaluacion_y_ajustes.';

  return [
    {
      functionDeclarations: [
        {
          name: 'actualizar_campo_hoja_guiada',
          description: `Actualiza o rellena en vivo un campo de la Hoja Guiada de la maestra cuando acuerden o definan información curricular, actividades, materiales, ajustes por grupo A/B/C o evaluación. ${notaLlaves}`,
          parameters: {
            type: Type.OBJECT,
            properties: {
              llave: {
                type: Type.STRING,
                description: 'Identificador snake_case del campo de la Hoja Guiada o plantilla.'
              },
              etiqueta: {
                type: Type.STRING,
                description: 'Nombre legible del campo en español.'
              },
              valor: {
                type: Type.STRING,
                description: 'Contenido pedagógico redactado para ese campo.'
              },
              listo: {
                type: Type.BOOLEAN,
                description: 'true si el campo ya quedó suficientemente definido.'
              }
            },
            required: ['llave', 'valor']
          }
        },
        {
          name: 'sugerir_recurso_busqueda',
          description:
            'Sugiere un término exacto de búsqueda audiovisual en YouTube o gráfico/imprimible en Pinterest o Google Imágenes (RECUERDA: cero generación de imágenes con IA).',
          parameters: {
            type: Type.OBJECT,
            properties: {
              plataforma: {
                type: Type.STRING,
                enum: ['YouTube', 'Pinterest', 'Google'],
                description: 'Plataforma donde buscar el recurso.'
              },
              termino_busqueda: {
                type: Type.STRING,
                description: 'Término exacto optimizado para copiar/buscar (ej. "El ciclo del agua niños primaria explicación corta SEP").'
              },
              proposito_didactico: {
                type: Type.STRING,
                description: 'Cómo usarlo en el inicio, desarrollo, cierre o anexo.'
              }
            },
            required: ['plataforma', 'termino_busqueda', 'proposito_didactico']
          }
        },
        {
          name: 'marcar_bloque_listo',
          description:
            'Ilumina en verde un bloque completo de la Hoja Guiada cuando ya quedó acordado con la maestra.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              bloque_id: {
                type: Type.STRING,
                description: 'Identificador snake_case del bloque o campo completado.'
              },
              titulo_bloque: {
                type: Type.STRING,
                description: 'Título legible del bloque completado.'
              },
              resumen: {
                type: Type.STRING,
                description: 'Breve confirmación de 1 línea sobre lo acordado en este bloque.'
              }
            },
            required: ['bloque_id', 'titulo_bloque']
          }
        }
      ]
    }
  ];
}

/**
 * Carga el contexto de continuidad entre quincenas (última planeación, rúbrica con alumnos
 * en "Requiere apoyo" y observaciones diagnósticas) encapsulado contra Prompt Injection.
 */
async function obtenerContextoContinuidadYGp(uid, { grupoId, gruposCompartidosIds, planeacionBaseId }) {
  const idsGrupos = Array.from(
    new Set(
      [grupoId, ...(Array.isArray(gruposCompartidosIds) ? gruposCompartidosIds : [])]
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
    )
  );

  let grupos = [];
  let alumnosPorGrupo = {};

  if (idsGrupos.length > 0) {
    const [{ data: grps }, { data: alms }] = await Promise.all([
      supabase.from('grupos_docente').select('*').eq('usuario_id', uid).in('id', idsGrupos),
      supabase
        .from('alumnos')
        .select('id, grupo_id, nombre_completo, observaciones_diagnostico')
        .eq('usuario_id', uid)
        .in('grupo_id', idsGrupos)
    ]);

    grupos = grps || [];
    (alms || []).forEach((a) => {
      if (!alumnosPorGrupo[a.grupo_id]) alumnosPorGrupo[a.grupo_id] = [];
      alumnosPorGrupo[a.grupo_id].push(a);
    });
  }

  // Buscar continuidad de la quincena anterior (planeación + rúbrica previa)
  let queryPrevias = supabase
    .from('planeaciones')
    .select('id, titulo, tipo_entregable, grupo_id, es_planeacion_base_compartida, contenido_json, created_at')
    .eq('usuario_id', uid)
    .order('created_at', { ascending: false })
    .limit(4);

  if (grupoId) {
    queryPrevias = queryPrevias.eq('grupo_id', Number(grupoId));
  }

  const { data: previas } = await queryPrevias;

  let planeacionBaseCompartida = null;
  if (planeacionBaseId) {
    const { data: pBase } = await supabase
      .from('planeaciones')
      .select('id, titulo, grupo_id, es_planeacion_base_compartida, contenido_json')
      .eq('id', Number(planeacionBaseId))
      .eq('usuario_id', uid)
      .maybeSingle();
    planeacionBaseCompartida = pBase || null;
  }

  const bloquesExternos = [];

  if (grupos.length > 0) {
    const descGrupos = grupos.map((g) => {
      const listaAl = alumnosPorGrupo[g.id] || [];
      const conObs = listaAl
        .filter((a) => a.observaciones_diagnostico)
        .map((a) => `  * ${a.nombre_completo}: ${a.observaciones_diagnostico}`)
        .join('\n');
      return `Grupo "${g.nombre_grupo}" (${g.nivel_educativo} ${g.grado}, ${g.fase_nem}${
        g.asignatura ? `, Asignatura: ${g.asignatura}` : ''
      }) | Total alumnos: ${listaAl.length} | Notas de contexto: ${g.notas_contexto || 'Sin notas'}${
        conObs ? `\n  Alumnos con diagnóstico / ajustes requeridos:\n${conObs}` : ''
      }`;
    });

    bloquesExternos.push(
      aislarDatosExternos(descGrupos.join('\n\n'), {
        origen: grupos.length > 1 ? 'grupos_secundaria_base_compartida' : 'grupo_activo_docente'
      })
    );
  }

  if (planeacionBaseCompartida) {
    bloquesExternos.push(
      aislarDatosExternos(
        {
          id: planeacionBaseCompartida.id,
          titulo: planeacionBaseCompartida.titulo,
          contenido: planeacionBaseCompartida.contenido_json
        },
        { origen: 'planeacion_base_compartida_secundaria' }
      )
    );
  }

  if (previas && previas.length > 0) {
    const resumenPrevias = previas.map((p) => ({
      id: p.id,
      fecha: p.created_at,
      tipo: p.tipo_entregable || 'planeacion',
      titulo: p.titulo,
      extracto: JSON.stringify(p.contenido_json || {}).slice(0, 1200)
    }));
    bloquesExternos.push(
      aislarDatosExternos(resumenPrevias, {
        origen: 'continuidad_quincena_anterior'
      })
    );
  }

  return {
    grupoPrincipal: grupos.find((g) => g.id === Number(grupoId)) || grupos[0] || null,
    gruposInvolucrados: grupos,
    esModoSecundariaCompartida:
      grupos.length > 1 ||
      grupos.some((g) => g.nivel_educativo === 'Secundaria') ||
      Boolean(planeacionBaseCompartida),
    continuidadDetectada: Boolean(previas && previas.length > 0),
    planeacionBaseCompartida,
    contextoAisladoTexto: bloquesExternos.join('\n\n')
  };
}

function crearCopilotoRouter() {
  const router = express.Router();

  // Candado 3 SPEC: Rate limit máx. 25 req/min por usuario en /api/chat
  const chatRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => String(req.usuario?.id || req.ip),
    message: {
      error: 'RATE_LIMIT_CHAT',
      message: 'Enviaste demasiados mensajes en un minuto. Respira un segundo e intenta de nuevo.'
    }
  });

  // Historial de mensajes de sesión + estado actual de Hoja Guiada
  router.get('/sesiones/:id/mensajes', verificarAcceso, async (req, res) => {
    try {
      const sesionId = Number(req.params.id);
      const { data: sesion } = await supabase
        .from('sesiones_chat')
        .select('*')
        .eq('id', sesionId)
        .eq('usuario_id', req.usuario.id)
        .maybeSingle();

      if (!sesion) {
        return res.status(404).json({ error: 'Sesión no encontrada.' });
      }

      const { data: mensajes, error } = await supabase
        .from('mensajes_chat')
        .select('*')
        .eq('sesion_id', sesionId)
        .order('created_at', { ascending: true });

      if (error) throw error;

      let esquemaPlantilla = null;
      if (sesion.plantilla_id) {
        const { data: pl } = await supabase
          .from('plantillas')
          .select('esquema_campos')
          .eq('id', sesion.plantilla_id)
          .eq('usuario_id', req.usuario.id)
          .maybeSingle();
        esquemaPlantilla = pl?.esquema_campos || null;
      }

      const hojaGuiada = sesion.hoja_guiada_json && Object.keys(sesion.hoja_guiada_json).length > 0
        ? sesion.hoja_guiada_json
        : obtenerHojaGuiadaSesion(sesionId, esquemaPlantilla);

      res.json({
        sesion,
        mensajes: mensajes || [],
        hoja_guiada: hojaGuiada
      });
    } catch (err) {
      registrarErrorSeguro('GET /api/sesiones/:id/mensajes', err);
      res.status(500).json({ error: 'Error cargando historial de conversación.' });
    }
  });

  // POST /api/chat — Agente Copiloto Híbrido en SSE (text/event-stream)
  router.post(
    '/chat',
    verificarAcceso,
    chatRateLimiter,
    verificarMembresia('mensaje'),
    async (req, res) => {
      const {
        sesion_id,
        plantilla_id,
        grupo_id,
        grupos_compartidos_ids,
        planeacion_base_id,
        pdfs_activos_ids,
        continuar_quincena_anterior = true,
        mensaje
      } = req.body;

      if (!mensaje || !String(mensaje).trim()) {
        return res.status(400).json({ error: 'El mensaje está vacío.' });
      }

      const uid = req.usuario.id;
      let sesionActual = null;

      try {
        // 1. Validar tope estricto de 3 PDFs activos en Mi Acervo antes de abrir SSE
        const contextoAcervo = await obtenerContextoBibliotecarioSesion(uid, pdfs_activos_ids);

        // 2. Obtener o crear sesión de chat (con protección IDOR)
        if (!sesion_id) {
          const msgClean = String(mensaje).trim();
          const tituloInicial = msgClean.slice(0, 52) + (msgClean.length > 52 ? '...' : '');
          const { data: nuevaSesion, error: sesErr } = await supabase
            .from('sesiones_chat')
            .insert({
              usuario_id: uid,
              plantilla_id: plantilla_id || null,
              titulo: tituloInicial
            })
            .select()
            .single();

          if (sesErr) throw sesErr;
          sesionActual = nuevaSesion;
        } else {
          const { data: existente } = await supabase
            .from('sesiones_chat')
            .select('*')
            .eq('id', Number(sesion_id))
            .eq('usuario_id', uid)
            .maybeSingle();

          if (!existente) {
            return res.status(404).json({ error: 'Sesión inválida o no autorizada.' });
          }
          sesionActual = existente;

          await supabase
            .from('sesiones_chat')
            .update({
              plantilla_id: plantilla_id || existente.plantilla_id,
              updated_at: new Date().toISOString()
            })
            .eq('id', sesionActual.id)
            .eq('usuario_id', uid);
        }

        // 3. Cargar plantilla activa si existe para sincronizar llaves de la Hoja Guiada
        const idPlantillaEfectiva = plantilla_id || sesionActual.plantilla_id || null;
        let plantillaActiva = null;
        if (idPlantillaEfectiva) {
          const { data: pl } = await supabase
            .from('plantillas')
            .select('id, nombre, tipo_archivo, tipo_plantilla, es_planeacion_base, esquema_campos')
            .eq('id', Number(idPlantillaEfectiva))
            .eq('usuario_id', uid)
            .maybeSingle();
          plantillaActiva = pl || null;
        }

        const hojaGuiada = obtenerHojaGuiadaSesion(
          sesionActual.id,
          plantillaActiva?.esquema_campos || null
        );
        const llavesPlantilla = Object.keys(hojaGuiada.campos || {});

        // 4. Cargar contexto de Grupo(s), Planeación Base Compartida (Secundaria A/B/C) y Continuidad entre Quincenas
        const contextoPedagogico = continuar_quincena_anterior !== false
          ? await obtenerContextoContinuidadYGp(uid, {
              grupoId: grupo_id,
              gruposCompartidosIds: grupos_compartidos_ids,
              planeacionBaseId: planeacion_base_id
            })
          : {
              grupoPrincipal: null,
              gruposInvolucrados: [],
              esModoSecundariaCompartida: false,
              continuidadDetectada: false,
              planeacionBaseCompartida: null,
              contextoAisladoTexto: ''
            };

        // 5. Registrar mensaje del docente en BD
        await supabase.from('mensajes_chat').insert({
          sesion_id: sesionActual.id,
          rol: 'user',
          contenido: String(mensaje).trim()
        });

        const { data: historial } = await supabase
          .from('mensajes_chat')
          .select('rol, contenido')
          .eq('sesion_id', sesionActual.id)
          .order('created_at', { ascending: true });

        // 6. Construir System Instruction blindada para Profe Vero
        const esquemaPlantillaAislado = plantillaActiva
          ? aislarDatosExternos(
              {
                nombre_plantilla: plantillaActiva.nombre,
                tipo_plantilla: plantillaActiva.tipo_plantilla || 'planeacion',
                campos: plantillaActiva.esquema_campos
              },
              { origen: 'esquema_plantilla_activa' }
            )
          : '';

        const gradoContextual = contextoPedagogico.grupoPrincipal
          ? `${contextoPedagogico.grupoPrincipal.nivel_educativo} ${contextoPedagogico.grupoPrincipal.grado} (${contextoPedagogico.grupoPrincipal.fase_nem}) - Grupo "${contextoPedagogico.grupoPrincipal.nombre_grupo}"`
          : req.usuario.grado_escolar || 'Educación Básica';

        const instruccionSecundaria = contextoPedagogico.esModoSecundariaCompartida
          ? `MODO PLANEACIÓN BASE COMPARTIDA (SECUNDARIA / MULTIGRUPO):
La docente trabaja con varios grupos de la misma asignatura (ej. Grupos A, B, C) o parte de una Planeación Base Compartida.
Diseña un tronco común sólido de actividades y especifica cápsulas breves de diferenciación/ajustes por grupo (ritmo, dinámica grupal y alumnos con BAP/diagnóstico de cada grupo) para que no tenga que rehacer ni pagar planeaciones duplicadas.`
          : '';

        const systemInstruction = `Eres "Profe Vero", una maestra mexicana experta en pedagogía, Nueva Escuela Mexicana (NEM, Fases 2 a 6) y planes y programas de la SEP.
Estás acompañando a tu colega ${req.usuario.nombre}, quien imparte clases en: ${gradoContextual}.

${INSTRUCCION_BLINDAJE_PROMPT}

COMPORTAMIENTO HÍBRIDO DE COPILOTO:
1. Conversa con calidez, naturalidad, empatía y creatividad práctica (puedes hacer lluvia de ideas, inventar cuentos cortos, canciones, preguntas detonadoras, dinámicas lúdicas y ajustes razonables con materiales económicos).
2. MIENTRAS conversas, actúa proactivamente sobre su Hoja Guiada usando tus herramientas:
   - Llama "actualizar_campo_hoja_guiada" cada vez que definan o mejoren un elemento de la planeación (campo formativo, PDA, inicio, desarrollo, cierre, materiales, evaluación o ajustes por grupo A/B/C).
   - Llama "sugerir_recurso_busqueda" para proponer términos exactos de búsqueda en YouTube, Pinterest o Google Imágenes cuando convenga un video, canción o lámina visual (recuerda: CERO generación de imágenes con IA).
   - Llama "marcar_bloque_listo" cuando un bloque quede bien aterrizado.
3. CONTINUIDAD ENTRE QUINCENAS: Si en los datos del contexto aparecen alumnos o rubros en "Requiere apoyo" de la quincena/rúbrica previa o con diagnóstico particular, incorpóralos con tacto pedagógico en tus sugerencias de seguimiento y ajustes razonables.
${instruccionSecundaria}

${contextoAcervo.resumenAislado}
${esquemaPlantillaAislado}
${contextoPedagogico.contextoAisladoTexto}`.trim();

        // 7. Construir contents multimodales (inyectando máximo 3 PDFs vigentes de Gemini Files API)
        const contents = (historial || []).map((m, idx) => {
          if (idx === 0 && contextoAcervo.filesParts.length > 0 && m.rol === 'user') {
            return {
              role: 'user',
              parts: [
                ...contextoAcervo.filesParts.map((f) => ({ fileData: f })),
                { text: m.contenido }
              ]
            };
          }
          return {
            role: m.rol === 'user' ? 'user' : 'model',
            parts: [{ text: m.contenido }]
          };
        });

        // 8. Abrir canal SSE (text/event-stream) en memoria
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Acervo-Activos', contextoAcervo.estadoAcervo.conteo);
        res.flushHeaders?.();

        const enviarEventoSSE = (payload) => {
          if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify(payload)}\n\n`);
          }
        };

        enviarEventoSSE({
          type: 'meta',
          sesion: sesionActual,
          grupo: contextoPedagogico.grupoPrincipal,
          acervo_activos: contextoAcervo.estadoAcervo.conteo,
          acervo_estado: contextoAcervo.estadoAcervo,
          modo_secundaria_compartida: contextoPedagogico.esModoSecundariaCompartida,
          continuidad_quincena: contextoPedagogico.continuidadDetectada,
          hoja_guiada: hojaGuiada
        });

        const toolEventsEmitidos = [];
        let primerRecursoUrl = null;
        const tools = construirHerramientasCopiloto(llavesPlantilla);

        // Handler local en RAM para cada llamada de herramienta del Copiloto -> emite tool_event SSE inmediato
        const ejecutarToolLocal = async (fc) => {
          const args = fc.args || {};

          if (fc.name === 'actualizar_campo_hoja_guiada') {
            const llave = String(args.llave || 'notas_generales')
              .replace(/[^a-zA-Z0-9_]/g, '_')
              .toLowerCase();
            const previo = hojaGuiada.campos[llave];
            const etiqueta = args.etiqueta || previo?.etiqueta || llave;
            const listo = Boolean(args.listo);

            hojaGuiada.campos[llave] = {
              llave,
              etiqueta,
              valor: String(args.valor || ''),
              listo
            };
            hojaGuiada.updated_at = new Date().toISOString();

            const evt = {
              type: 'tool_event',
              action: 'actualizar_campo',
              campo: hojaGuiada.campos[llave]
            };
            toolEventsEmitidos.push(evt);
            enviarEventoSSE(evt);
            return { ok: true, llave, actualizado: true };
          }

          if (fc.name === 'sugerir_recurso_busqueda') {
            const plataforma = args.plataforma || 'YouTube';
            const termino = String(args.termino_busqueda || '').trim();
            const urlBusqueda = construirUrlBusquedaSegura(plataforma, termino);
            if (!primerRecursoUrl && urlBusqueda.length <= 240) {
              primerRecursoUrl = urlBusqueda;
            }

            const recurso = {
              plataforma,
              termino_busqueda: termino,
              url_busqueda: urlBusqueda,
              proposito_didactico: String(args.proposito_didactico || '')
            };
            hojaGuiada.recursos_sugeridos.push(recurso);
            hojaGuiada.updated_at = new Date().toISOString();

            const evt = {
              type: 'tool_event',
              action: 'sugerir_recurso',
              recurso
            };
            toolEventsEmitidos.push(evt);
            enviarEventoSSE(evt);
            return { ok: true, url_busqueda: urlBusqueda };
          }

          if (fc.name === 'marcar_bloque_listo') {
            const bloqueId = String(args.bloque_id || '')
              .replace(/[^a-zA-Z0-9_]/g, '_')
              .toLowerCase();
            if (hojaGuiada.campos[bloqueId]) {
              hojaGuiada.campos[bloqueId].listo = true;
            }
            if (bloqueId && !hojaGuiada.bloques_listos.includes(bloqueId)) {
              hojaGuiada.bloques_listos.push(bloqueId);
            }
            hojaGuiada.updated_at = new Date().toISOString();

            const evt = {
              type: 'tool_event',
              action: 'marcar_bloque_listo',
              bloque: {
                id: bloqueId,
                titulo: String(args.titulo_bloque || bloqueId),
                listo: true,
                resumen: String(args.resumen || '')
              }
            };
            toolEventsEmitidos.push(evt);
            enviarEventoSSE(evt);
            return { ok: true, bloque_id: bloqueId, listo: true };
          }

          return { ok: true };
        };

        // 9. Ejecutar streaming con gemini-3.5-flash-lite, thinkingBudget: 0 y respaldo automático
        const streamResult = await ejecutarStreamCopilotoConRespaldo({
          contents,
          historialPlano: historial || [],
          systemInstruction,
          tools,
          temperature: 0.7,
          ejecutarTool: ejecutarToolLocal,
          onChunk: (textoChunk) => {
            enviarEventoSSE({ type: 'chunk', text: textoChunk });
          }
        });

        let respuestaTexto = streamResult.textoCompleto;
        if (!respuestaTexto.trim()) {
          respuestaTexto = '¡Listo, colega! Ya actualicé los avances en tu Hoja Guiada. ¿Qué te parece si afinamos el siguiente momento de la secuencia?';
          enviarEventoSSE({ type: 'chunk', text: respuestaTexto });
        }

        // 10. Persistir respuesta de Profe Vero e incrementar cuota de mensajes atómicamente
        const { data: mensajeModelo, error: modErr } = await supabase
          .from('mensajes_chat')
          .insert({
            sesion_id: sesionActual.id,
            rol: 'model',
            contenido: respuestaTexto,
            recurso_adjunto_url: primerRecursoUrl
          })
          .select()
          .single();

        if (modErr) throw modErr;

        // Intentar respaldar hoja_guiada_json en sesiones_chat si la columna ya fue migrada (no falla si aún no está)
        await supabase
          .from('sesiones_chat')
          .update({
            hoja_guiada_json: hojaGuiada,
            ...(grupo_id ? { grupo_id: Number(grupo_id) } : {}),
            updated_at: new Date().toISOString()
          })
          .eq('id', sesionActual.id)
          .eq('usuario_id', uid)
          .then(({ error }) => {
            if (error) {
              // Si la migración opcional de sesiones_chat aún no se ejecuta, actualizar solo updated_at
              return supabase
                .from('sesiones_chat')
                .update({ updated_at: new Date().toISOString() })
                .eq('id', sesionActual.id)
                .eq('usuario_id', uid);
            }
          });

        const usoActualizado = await incrementarUsoAtomico(
          uid,
          'mensajes_enviados',
          req.usoMensual
        );

        enviarEventoSSE({
          type: 'done',
          modelo_usado: streamResult.modeloFinal,
          mensaje_modelo: mensajeModelo,
          uso_mensual: usoActualizado,
          hoja_guiada: hojaGuiada,
          tool_events: toolEventsEmitidos,
          acervo_activos: contextoAcervo.estadoAcervo.conteo
        });
        res.end();
      } catch (err) {
        registrarErrorSeguro('POST /api/chat', err);
        const status = err.statusCode || 500;
        if (!res.headersSent) {
          return res.status(status).json({
            error: err.code || 'CHAT_ERROR',
            message:
              status < 500
                ? err.message
                : 'Profe Vero tuvo un problema al responder. Intenta de nuevo.'
          });
        }
        res.write(
          `data: ${JSON.stringify({
            type: 'error',
            message: 'Se interrumpió la conexión con Profe Vero. Intenta enviar tu mensaje nuevamente.'
          })}\n\n`
        );
        res.end();
      }
    }
  );

  return router;
}

module.exports = {
  obtenerHojaGuiadaSesion,
  estadoHojaGuiadaMemoria,
  crearCopilotoRouter
};
