const express = require('express');
const {
  supabase,
  BUCKET_NAME,
  incrementarUsoAtomico,
  verificarAcceso,
  verificarMembresia
} = require('../config/supabase');
const { Type, generarContenidoConRespaldo } = require('../ai/geminiEngine');
const { obtenerContextoBibliotecarioSesion } = require('./bibliotecarioAgent');
const { obtenerHojaGuiadaSesion } = require('./copilotoAgent');
const {
  renderizarPlantillaUsuarioEnMemoria,
  ensamblarCuadernilloAnexosDocx,
  ensamblarDocumentoEstructuradoGenericoDocx
} = require('../assemblers/docxAssembler');
const {
  INSTRUCCION_BLINDAJE_PROMPT,
  aislarDatosExternos,
  calcularSha256,
  limpiarNombreArchivo,
  registrarErrorSeguro
} = require('../security/sanitizers');

const TIPOS_ENTREGABLE_VALIDOS = [
  'planeacion',
  'rubrica',
  'anexos',
  'ficha_descriptiva',
  'informe_direccion'
];

/**
 * Esquemas estándar SEP / Nueva Escuela Mexicana cuando el docente genera un entregable
 * derivado (rúbrica, anexos, ficha descriptiva o informe para dirección) sin subir formato externo.
 */
const ESQUEMAS_DEFAULT_POR_ENTREGABLE = {
  planeacion: {
    nombre_proyecto: 'Nombre del Proyecto o Quincena',
    grado_y_grupo: 'Grado, Grupo y Fase NEM',
    campo_formativo: 'Campo Formativo y Ejes Articuladores',
    contenido_y_pda: 'Contenido y Procesos de Desarrollo de Aprendizaje (PDA)',
    secuencia_inicio: 'Momento 1 · Inicio (Recuperación de saberes)',
    secuencia_desarrollo: 'Momento 2 · Desarrollo (Actividades de los 15 días)',
    secuencia_cierre: 'Momento 3 · Cierre y Socialización',
    materiales_y_busquedas: 'Materiales y Búsquedas Recomendadas (YouTube / Pinterest)',
    ajustes_razonables: 'Ajustes Razonables y Diferenciación por Grupo',
    evaluacion_formativa: 'Instrumentos y Evidencias de Evaluación Formativa'
  },
  rubrica: {
    titulo_instrumento: 'Título de la Rúbrica o Lista de Cotejo',
    pda_evaluados: 'Procesos de Desarrollo de Aprendizaje (PDA) Evaluados',
    evidencia_producto: 'Producto / Evidencia de la Quincena',
    criterio_1_niveles: 'Criterio 1 (★ Sobresaliente | ● Esperado | ▲ En desarrollo | ♥ Requiere apoyo)',
    criterio_2_niveles: 'Criterio 2 (★ Sobresaliente | ● Esperado | ▲ En desarrollo | ♥ Requiere apoyo)',
    criterio_3_niveles: 'Criterio 3 (★ Sobresaliente | ● Esperado | ▲ En desarrollo | ♥ Requiere apoyo)',
    lista_cotejo_indicadores: 'Indicadores Rápidos de Lista de Cotejo (Sí / En proceso / Requiere apoyo)',
    alumnos_seguimiento_prioritario: 'Pautas de Observación para Alumnos en Requiere Apoyo'
  },
  anexos: {
    titulo_cuadernillo: 'Título del Cuadernillo de Anexos de la Quincena',
    grado_grupo: 'Grado, Grupo y Periodo',
    pda_referencia: 'PDA que refuerza este cuadernillo',
    ficha_trabajo_titulo: 'Bloque 1 (Ficha de Trabajo) · Título',
    ficha_trabajo_instrucciones: 'Bloque 1 (Ficha de Trabajo) · Instrucciones para el alumno',
    ficha_trabajo_ejercicios: 'Bloque 1 (Ficha de Trabajo) · Ejercicios o preguntas (uno por línea)',
    recortable_tarjetas_titulo: 'Bloque 2 (Recortable con Línea Punteada) · Título',
    recortable_tarjetas_dinamica: 'Bloque 2 (Recortable) · Instrucción de recorte y juego con ★, ●, ▲, ♥',
    recortable_tarjetas_items: 'Bloque 2 (Recortable) · Tarjetas ("Símbolo Título | Contenido", una por línea)',
    marco_visual_titulo: 'Bloque 3 (Marco Visual Externo) · Título',
    marco_visual_busqueda_youtube: 'Bloque 3 · Término exacto de búsqueda en YouTube',
    marco_visual_busqueda_pinterest: 'Bloque 3 · Término exacto de búsqueda gráfica en Pinterest / Google',
    marco_visual_consigna: 'Bloque 3 · Consigna de dibujo o pegado para el alumno',
    marco_visual_preguntas: 'Bloque 3 · Preguntas de reflexión (una por línea)'
  },
  ficha_descriptiva: {
    tipo_ficha: 'Tipo de Ficha Descriptiva (Individual o Grupal)',
    identificacion: 'Alumno(a) o Grupo, Grado, Fase NEM y Periodo',
    fortalezas_consolidadas: 'Logros y Fortalezas Consolidadas (según PDA y Rúbricas)',
    areas_requiere_apoyo: 'Áreas de Oportunidad / Aprendizajes que Requieren Apoyo',
    recomendaciones_aula_proximo_ciclo: 'Recomendaciones Pedagógicas para el Trabajo en Aula / Próximo Ciclo',
    recomendaciones_familias: 'Recomendaciones Prácticas para el Acompañamiento en Casa (Familias)',
    observaciones_socioemocionales: 'Participación, Convivencia y Desarrollo Socioemocional'
  },
  informe_direccion: {
    encabezado_institucional: 'Docente, Grado/Grupos y Periodo Reportado a Dirección',
    avance_programatico_pda: 'Síntesis de Avance Programático y PDA Cubiertos en el Periodo',
    proyectos_y_entregables: 'Proyectos Desarrollados, Estrategias y Evidencias Logradas',
    resultados_evaluacion_rubricas: 'Balance de Evaluación Formativa y Resultados de Rúbricas',
    alumnos_atencion_prioritaria: 'Relación de Alumnos en Atención Prioritaria / Ajustes Razonables',
    acuerdos_cte_y_pendientes: 'Seguimiento a Acuerdos de CTE y Necesidades / Pendientes para Dirección'
  }
};

function construirPlantillaVirtualDefault(tipoEntregable) {
  const titulos = {
    planeacion: 'Formato Oficial NEM · Planeación Didáctica',
    rubrica: 'Matriz Oficial NEM · Rúbrica y Lista de Cotejo',
    anexos: 'Cuadernillo Determinista · Anexos_Quincena.docx',
    ficha_descriptiva: 'Formato Oficial SEP · Ficha Descriptiva',
    informe_direccion: 'Formato Institucional · Informe para Dirección'
  };
  return {
    id: null,
    nombre: titulos[tipoEntregable] || titulos.planeacion,
    tipo_archivo: 'docx',
    tipo_plantilla: tipoEntregable,
    es_virtual: true,
    esquema_campos: ESQUEMAS_DEFAULT_POR_ENTREGABLE[tipoEntregable] || ESQUEMAS_DEFAULT_POR_ENTREGABLE.planeacion
  };
}

/**
 * Recopila y aísla (<datos_externos_docente>) todas las fuentes necesarias para cruzar:
 * - Conversación y Hoja Guiada
 * - Planeación padre (planeacion_padre_id)
 * - Rúbricas y planeaciones previas del grupo/docente
 * - Grupo, alumno específico o lista completa de alumnos con observaciones diagnósticas
 */
async function recopilarContextoEvaluador(uid, {
  sesionId,
  grupoId,
  alumnoId,
  planeacionPadreId,
  tipoEntregable
}) {
  const promesas = [
    sesionId
      ? supabase
          .from('mensajes_chat')
          .select('rol, contenido')
          .eq('sesion_id', Number(sesionId))
          .order('created_at', { ascending: true })
      : Promise.resolve({ data: [] }),
    planeacionPadreId
      ? supabase
          .from('planeaciones')
          .select('*')
          .eq('id', Number(planeacionPadreId))
          .eq('usuario_id', uid)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    grupoId
      ? supabase
          .from('grupos_docente')
          .select('*')
          .eq('id', Number(grupoId))
          .eq('usuario_id', uid)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    alumnoId
      ? supabase
          .from('alumnos')
          .select('*')
          .eq('id', Number(alumnoId))
          .eq('usuario_id', uid)
          .maybeSingle()
      : Promise.resolve({ data: null })
  ];

  const [
    { data: mensajes },
    { data: planeacionPadre },
    { data: grupo },
    { data: alumnoIndividual }
  ] = await Promise.all(promesas);

  const grupoEfectivoId = grupo?.id || alumnoIndividual?.grupo_id || planeacionPadre?.grupo_id || null;
  let grupoEfectivo = grupo;
  if (!grupoEfectivo && grupoEfectivoId) {
    const { data: g } = await supabase
      .from('grupos_docente')
      .select('*')
      .eq('id', grupoEfectivoId)
      .eq('usuario_id', uid)
      .maybeSingle();
    grupoEfectivo = g || null;
  }

  let listaAlumnos = [];
  if (grupoEfectivoId) {
    const { data: alms } = await supabase
      .from('alumnos')
      .select('id, nombre_completo, observaciones_diagnostico')
      .eq('grupo_id', grupoEfectivoId)
      .eq('usuario_id', uid)
      .order('nombre_completo', { ascending: true });
    listaAlumnos = alms || [];
  }

  // Cruzar rúbricas, planeaciones y fichas previas para evaluaciones, fichas e informes a dirección
  let historialPlaneacionesYRubricas = [];
  if (['rubrica', 'anexos', 'ficha_descriptiva', 'informe_direccion', 'planeacion'].includes(tipoEntregable)) {
    let qHist = supabase
      .from('planeaciones')
      .select('id, titulo, tipo_entregable, grupo_id, planeacion_padre_id, contenido_json, created_at')
      .eq('usuario_id', uid)
      .order('created_at', { ascending: false })
      .limit(8);

    if (grupoEfectivoId) {
      qHist = qHist.eq('grupo_id', grupoEfectivoId);
    }
    const { data: hist } = await qHist;
    historialPlaneacionesYRubricas = hist || [];
  }

  const bloquesContexto = [];

  if (planeacionPadre) {
    bloquesContexto.push(
      aislarDatosExternos(
        {
          id: planeacionPadre.id,
          titulo: planeacionPadre.titulo,
          es_planeacion_base_compartida: planeacionPadre.es_planeacion_base_compartida,
          contenido_json: planeacionPadre.contenido_json
        },
        { origen: 'planeacion_padre_vinculada' }
      )
    );
  }

  if (grupoEfectivo) {
    bloquesContexto.push(
      aislarDatosExternos(grupoEfectivo, { origen: 'datos_grupo_docente' })
    );
  }

  if (alumnoIndividual) {
    bloquesContexto.push(
      aislarDatosExternos(alumnoIndividual, { origen: 'ficha_alumno_individual' })
    );
  } else if (listaAlumnos.length > 0) {
    bloquesContexto.push(
      aislarDatosExternos(listaAlumnos, { origen: 'lista_alumnos_y_diagnosticos_grupo' })
    );
  }

  if (historialPlaneacionesYRubricas.length > 0) {
    bloquesContexto.push(
      aislarDatosExternos(
        historialPlaneacionesYRubricas.map((h) => ({
          id: h.id,
          fecha: h.created_at,
          tipo_entregable: h.tipo_entregable,
          titulo: h.titulo,
          contenido: h.contenido_json
        })),
        { origen: 'cruce_planeaciones_y_rubricas_previas' }
      )
    );
  }

  if (sesionId) {
    const hg = obtenerHojaGuiadaSesion(Number(sesionId));
    if (hg) {
      bloquesContexto.push(
        aislarDatosExternos(hg, { origen: 'hoja_guiada_sesion_activa' })
      );
    }
  }

  const transcripcion = (mensajes || [])
    .map((m) => `${m.rol === 'user' ? 'DOCENTE' : 'PROFE VERO'}: ${m.contenido}`)
    .join('\n\n');

  return {
    mensajes: mensajes || [],
    transcripcion,
    planeacionPadre,
    grupoEfectivo,
    alumnoIndividual,
    listaAlumnos,
    historialPlaneacionesYRubricas,
    bloquesContextoAislados: bloquesContexto.join('\n\n')
  };
}

function obtenerFolderStoragePorEntregable(tipoEntregable) {
  if (tipoEntregable === 'anexos') return 'anexos';
  if (tipoEntregable === 'ficha_descriptiva') return 'fichas';
  return 'planeaciones';
}

function crearEvaluadorEnsambladorRouter() {
  const router = express.Router();

  // ==========================================================================
  // 1) VISTA PREVIA ESTRUCTURADA (SIN DESCONTAR CUOTA)
  // ==========================================================================
  router.post('/previsualizar-documento', verificarAcceso, async (req, res) => {
    try {
      const uid = req.usuario.id;
      const {
        sesion_id,
        plantilla_id,
        tipo_entregable: tipoSolicitado,
        grupo_id,
        alumno_id,
        planeacion_padre_id,
        periodo = 'Ciclo Escolar 2026-2027'
      } = req.body;

      let plantilla = null;
      if (plantilla_id) {
        const { data: pl } = await supabase
          .from('plantillas')
          .select('*')
          .eq('id', Number(plantilla_id))
          .eq('usuario_id', uid)
          .maybeSingle();

        if (!pl) {
          return res.status(404).json({ error: 'Plantilla no encontrada o no pertenece a tu cuenta.' });
        }
        plantilla = pl;
      }

      const tipoEntregable = TIPOS_ENTREGABLE_VALIDOS.includes(tipoSolicitado)
        ? tipoSolicitado
        : TIPOS_ENTREGABLE_VALIDOS.includes(plantilla?.tipo_plantilla)
          ? plantilla.tipo_plantilla
          : 'planeacion';

      // Para anexos (o entregables derivados sin plantilla personalizada), usar esquema determinista oficial
      if (!plantilla || tipoEntregable === 'anexos') {
        plantilla = construirPlantillaVirtualDefault(tipoEntregable);
      }

      const [ctx, acervo] = await Promise.all([
        recopilarContextoEvaluador(uid, {
          sesionId: sesion_id,
          grupoId: grupo_id,
          alumnoId: alumno_id,
          planeacionPadreId: planeacion_padre_id,
          tipoEntregable
        }),
        obtenerContextoBibliotecarioSesion(uid)
      ]);

      const tieneFuenteDatos =
        ctx.mensajes.length > 0 ||
        Boolean(ctx.planeacionPadre) ||
        ctx.historialPlaneacionesYRubricas.length > 0 ||
        Boolean(ctx.alumnoIndividual) ||
        ctx.listaAlumnos.length > 0;

      if (!tieneFuenteDatos) {
        return res.status(400).json({
          error: 'SIN_CONTEXTO_SUFICIENTE',
          message: 'Conversa primero con Profe Vero o selecciona una planeación base / grupo con datos para generar la vista previa.'
        });
      }

      const llaves = Object.keys(plantilla.esquema_campos || {});
      if (llaves.length === 0) {
        return res.status(400).json({ error: 'La plantilla seleccionada no tiene campos mapeados.' });
      }

      const properties = {};
      const descripcionCampos = [];
      llaves.forEach((k) => {
        properties[k] = { type: Type.STRING };
        const info = plantilla.esquema_campos[k];
        const etiqueta = typeof info === 'string' ? info : info?.etiqueta || k;
        descripcionCampos.push(`- "${k}": ${etiqueta}`);
      });

      const instruccionesPorTipo = {
        planeacion: `Redacta la Planeación Didáctica Semanal/Quincenal formal lista para entregar.
Extrae ÚNICAMENTE lo que corresponde a las celdas oficiales (ignora saludos, bromas o charla informal).
Si es una variante de grupo (ej. Secundaria Grupo B o C vinculada a planeación base compartida), conserva el tronco común y adapta las actividades/ajustes al diagnóstico específico del grupo actual.`,
        rubrica: `Diseña una Rúbrica Analítica o Lista de Cotejo 100% alineada a los Procesos de Desarrollo de Aprendizaje (PDA) y a las actividades de los 15 días de la planeación vinculada.
Define indicadores observables y niveles claros (★ Sobresaliente, ● Esperado, ▲ En desarrollo, ♥ Requiere apoyo).`,
        anexos: `Diseña el contenido imprimible para el Cuadernillo de Anexos (Anexos_Quincena.docx).
En "recortable_tarjetas_items", escribe al menos 6 tarjetas una por línea con el formato exacto "★ Título | Contenido pedagógico" alternando los símbolos Unicode seguros ★, ●, ▲, ♥.
En las búsquedas visuales/audiovisuales, escribe términos exactos para YouTube y Pinterest/Google (cero imágenes IA).`,
        ficha_descriptiva: alumno_id
          ? `Redacta la FICHA DESCRIPTIVA INDIVIDUAL del alumno(a) "${ctx.alumnoIndividual?.nombre_completo || 'seleccionado'}" para el periodo "${periodo}".
Cruza sus observaciones diagnósticas reales, los logros en rúbricas y las planeaciones trabajadas con lenguaje pedagógico respetuoso, constructivo y accionable para familias y próximo ciclo.`
          : `Redacta la FICHA DESCRIPTIVA GRUPAL del grupo "${ctx.grupoEfectivo?.nombre_grupo || req.usuario.grado_escolar || 'actual'}" para el periodo "${periodo}".
Cruza la lista real de alumnos, observaciones diagnósticas, avances en rúbricas y planeaciones de la quincena/ciclo.`,
        informe_direccion: `Redacta el INFORME OFICIAL PARA DIRECCIÓN ESCOLAR del periodo "${periodo}".
Cruza de manera ejecutiva y formal las planeaciones realizadas, el avance de PDA, los resultados de rúbricas, los alumnos que requieren apoyo prioritario (con nombres reales si existen en la lista del grupo) y acuerdos para Consejo Técnico Escolar (CTE).`
      };

      const systemEvaluador = `Eres el Agente Evaluador y Ensamblador Oficial de DidactIA (experto en documentación normativa SEP y Nueva Escuela Mexicana).
Docente: ${req.usuario.nombre} (${ctx.grupoEfectivo ? `${ctx.grupoEfectivo.nivel_educativo} ${ctx.grupoEfectivo.grado} - ${ctx.grupoEfectivo.nombre_grupo}` : req.usuario.grado_escolar || 'Educación Básica'}).
${INSTRUCCION_BLINDAJE_PROMPT}`;

      const promptTexto = `TIPO DE ENTREGABLE A ENSAMBLAR: "${tipoEntregable}"
${instruccionesPorTipo[tipoEntregable] || instruccionesPorTipo.planeacion}

Campos exactos a rellenar en el JSON:
${descripcionCampos.join('\n')}

${acervo.resumenAislado}

${ctx.bloquesContextoAislados}

${ctx.transcripcion ? `Transcripción de la sesión de trabajo con Profe Vero:\n${aislarDatosExternos(ctx.transcripcion, { origen: 'transcripcion_sesion' })}` : ''}`;

      const contents =
        acervo.filesParts.length > 0
          ? [...acervo.filesParts.map((f) => ({ fileData: f })), { text: promptTexto }]
          : promptTexto;

      const aiRes = await generarContenidoConRespaldo({
        contents,
        thinkingBudget: 0,
        config: {
          systemInstruction: systemEvaluador,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties,
            required: llaves
          }
        }
      });

      const datosEstructurados = JSON.parse(aiRes.text || '{}');

      // Respuesta 100% retrocompatible con frontend/app.js + metadatos enriquecidos v2.0
      return res.json({
        datos_estructurados: datosEstructurados,
        plantilla,
        tipo_entregable: tipoEntregable,
        planeacion_padre_id: ctx.planeacionPadre?.id || null,
        grupo: ctx.grupoEfectivo || null,
        alumno: ctx.alumnoIndividual || null,
        cuota_consumida: 0,
        modelo_usado: aiRes.model
      });
    } catch (err) {
      registrarErrorSeguro('POST /api/previsualizar-documento', err);
      const status = err.statusCode || 500;
      return res.status(status).json({
        error: err.code || 'PREVIEW_ERROR',
        message: status < 500 ? err.message : 'No se pudo preparar la vista previa del documento.'
      });
    }
  });

  // ==========================================================================
  // 2) ENSAMBLADO EN MEMORIA Y DESCARGA (CON VINCULACIÓN Y HASH SHA-256)
  // ==========================================================================
  router.post(
    '/generar-documento',
    verificarAcceso,
    verificarMembresia('suscripcion_activa'),
    async (req, res) => {
      try {
        const uid = req.usuario.id;
        const {
          sesion_id,
          plantilla_id,
          datos_confirmados,
          tipo_entregable: tipoSolicitado,
          grupo_id,
          alumno_id,
          planeacion_padre_id,
          es_planeacion_base_compartida = false,
          periodo = 'Ciclo Escolar 2026-2027'
        } = req.body;

        if (!datos_confirmados || typeof datos_confirmados !== 'object') {
          return res.status(400).json({ error: 'Faltan los datos_confirmados para ensamblar el documento.' });
        }

        // 1. Validar plantilla (si se envió plantilla_id real)
        let plantilla = null;
        if (plantilla_id) {
          const { data: pl } = await supabase
            .from('plantillas')
            .select('*')
            .eq('id', Number(plantilla_id))
            .eq('usuario_id', uid)
            .maybeSingle();

          if (!pl) {
            return res.status(404).json({ error: 'Plantilla no encontrada.' });
          }
          plantilla = pl;
        }

        const tipoEntregable = TIPOS_ENTREGABLE_VALIDOS.includes(tipoSolicitado)
          ? tipoSolicitado
          : TIPOS_ENTREGABLE_VALIDOS.includes(plantilla?.tipo_plantilla)
            ? plantilla.tipo_plantilla
            : 'planeacion';

        if (!plantilla && tipoEntregable === 'planeacion') {
          return res.status(400).json({
            error: 'PLANTILLA_REQUERIDA',
            message: 'Selecciona una plantilla oficial para generar tu planeación.'
          });
        }

        // 2. Validar planeacion_padre_id (si viene vinculado) con filtro anti-IDOR
        let planeacionPadre = null;
        if (planeacion_padre_id) {
          const { data: padre } = await supabase
            .from('planeaciones')
            .select('id, usuario_id, grupo_id, titulo, es_planeacion_base_compartida, tipo_entregable')
            .eq('id', Number(planeacion_padre_id))
            .eq('usuario_id', uid)
            .maybeSingle();

          if (!padre) {
            return res.status(404).json({
              error: 'PLANEACION_PADRE_NO_ENCONTRADA',
              message: 'La planeación padre indicada no existe o no pertenece a tu cuenta.'
            });
          }
          planeacionPadre = padre;
        }

        const grupoIdNorm = grupo_id ? Number(grupo_id) : planeacionPadre?.grupo_id || null;
        const alumnoIdNorm = alumno_id ? Number(alumno_id) : null;
        const padreIdNorm = planeacionPadre?.id || null;
        const esBaseCompartidaBool =
          es_planeacion_base_compartida === true || es_planeacion_base_compartida === 'true';

        // 3. Calcular hash_contenido SHA-256 canónico para evitar cobros duplicados
        const hashContenido = calcularSha256({
          usuario_id: uid,
          tipo_entregable: tipoEntregable,
          plantilla_id: plantilla?.id || null,
          grupo_id: grupoIdNorm,
          alumno_id: alumnoIdNorm,
          planeacion_padre_id: padreIdNorm,
          datos_confirmados
        });

        const { data: existentePorHash } = await supabase
          .from('planeaciones')
          .select('*')
          .eq('usuario_id', uid)
          .eq('hash_contenido', hashContenido)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (existentePorHash) {
          const { data: blobExistente } = await supabase.storage
            .from(BUCKET_NAME)
            .download(existentePorHash.ruta_storage);

          if (blobExistente) {
            const bufferExistente = Buffer.from(await blobExistente.arrayBuffer());
            const ct =
              existentePorHash.tipo_archivo === 'xlsx'
                ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
            const filenameDup =
              tipoEntregable === 'anexos'
                ? 'Anexos_Quincena.docx'
                : `${limpiarNombreArchivo(existentePorHash.titulo)}.${existentePorHash.tipo_archivo}`;

            res.setHeader('Content-Type', ct);
            res.setHeader('Content-Disposition', `attachment; filename="${filenameDup}"`);
            res.setHeader('X-Uso-Planeaciones', String(req.usoMensual.planeaciones_generadas));
            res.setHeader('X-Planeacion-Id', String(existentePorHash.id));
            res.setHeader('X-Planeacion-Padre-Id', String(existentePorHash.planeacion_padre_id || ''));
            res.setHeader('X-Tipo-Entregable', tipoEntregable);
            res.setHeader('X-Hash-Contenido', hashContenido);
            res.setHeader('X-Duplicado-Sin-Cargo', 'true');
            return res.send(bufferExistente);
          }
        }

        // 4. Determinar si este entregable descuenta una nueva planeación de la cuota mensual:
        //    - NO descuenta si es un entregable derivado vinculado a planeacion_padre_id (rúbrica, anexos, ficha, informe)
        //    - NO descuenta si es una adaptación por grupo A/B/C en Secundaria vinculada a una planeación padre con es_planeacion_base_compartida = true
        const esDerivadoSinCargoExtra =
          Boolean(planeacionPadre) &&
          (tipoEntregable !== 'planeacion' || planeacionPadre.es_planeacion_base_compartida === true);

        const consumeCuotaPlaneacion = !esDerivadoSinCargoExtra;

        if (
          consumeCuotaPlaneacion &&
          req.usuario.rol !== 'admin' &&
          req.usoMensual.planeaciones_generadas >= req.plan.limite_planeaciones
        ) {
          return res.status(403).json({
            error: 'SUBSCRIPTION_OR_LIMIT_BLOCKED',
            message: `Alcanzaste tu límite de ${req.plan.limite_planeaciones} planeaciones este mes.`
          });
        }

        // 5. Ensamblar el documento 100% en memoria (Buffer, cero archivos temporales en disco)
        let ensamblado;

        if (tipoEntregable === 'anexos') {
          ensamblado = await ensamblarCuadernilloAnexosDocx(datos_confirmados);
        } else if (plantilla && plantilla.ruta_storage) {
          const { data: blobPlantilla, error: dlErr } = await supabase.storage
            .from(BUCKET_NAME)
            .download(plantilla.ruta_storage);

          if (dlErr || !blobPlantilla) {
            throw new Error('No se pudo descargar la plantilla base desde Storage.');
          }
          const templateBuffer = Buffer.from(await blobPlantilla.arrayBuffer());
          ensamblado = await renderizarPlantillaUsuarioEnMemoria(
            plantilla,
            templateBuffer,
            datos_confirmados
          );
        } else {
          // Ensamblado determinista institucional .docx para rúbrica, ficha descriptiva o informe a dirección sin plantilla externa
          const virtual = construirPlantillaVirtualDefault(tipoEntregable);
          ensamblado = await ensamblarDocumentoEstructuradoGenericoDocx(
            virtual.nombre,
            periodo,
            virtual.esquema_campos,
            datos_confirmados
          );
        }

        // 6. Definir nombre de descarga y ruta en Supabase Storage
        let tituloBase =
          datos_confirmados.nombre_proyecto ||
          datos_confirmados.titulo_instrumento ||
          datos_confirmados.titulo_cuadernillo ||
          datos_confirmados.identificacion ||
          datos_confirmados.encabezado_institucional ||
          datos_confirmados.tema ||
          plantilla?.nombre ||
          `Entregable_${tipoEntregable}`;

        if (sesion_id && tipoEntregable === 'planeacion') {
          const { data: sesion } = await supabase
            .from('sesiones_chat')
            .select('titulo')
            .eq('id', Number(sesion_id))
            .eq('usuario_id', uid)
            .maybeSingle();
          if (sesion?.titulo) tituloBase = sesion.titulo;
        }

        const folder = obtenerFolderStoragePorEntregable(tipoEntregable);
        const filenameDescarga =
          tipoEntregable === 'anexos'
            ? 'Anexos_Quincena.docx'
            : `${limpiarNombreArchivo(tituloBase, 42)}_${Date.now()}.${ensamblado.ext}`;

        const rutaFinal = `documentos/${uid}/${folder}/${Date.now()}_${filenameDescarga}`;

        const { error: upErr } = await supabase.storage
          .from(BUCKET_NAME)
          .upload(rutaFinal, ensamblado.buffer, {
            contentType: ensamblado.contentType
          });

        if (upErr) throw upErr;

        // 7. Guardar registro en tabla planeaciones con trazabilidad completa
        const { data: planeacionGuardada, error: insErr } = await supabase
          .from('planeaciones')
          .insert({
            usuario_id: uid,
            plantilla_id: plantilla?.id || null,
            sesion_id: sesion_id ? Number(sesion_id) : null,
            grupo_id: grupoIdNorm,
            planeacion_padre_id: padreIdNorm,
            tipo_entregable: tipoEntregable,
            es_planeacion_base_compartida: esBaseCompartidaBool,
            hash_contenido: hashContenido,
            titulo: String(tituloBase).slice(0, 145),
            tipo_archivo: ensamblado.ext,
            ruta_storage: rutaFinal,
            contenido_json: datos_confirmados
          })
          .select()
          .single();

        if (insErr) throw insErr;

        // 8. Si es Ficha Descriptiva (individual o grupal), registrar también en tabla fichas_descriptivas
        if (tipoEntregable === 'ficha_descriptiva') {
          await supabase.from('fichas_descriptivas').insert({
            usuario_id: uid,
            grupo_id: grupoIdNorm,
            alumno_id: alumnoIdNorm,
            plantilla_id: plantilla?.id || null,
            periodo: String(periodo || 'Ciclo Escolar 2026-2027').slice(0, 80),
            contenido_json: datos_confirmados,
            ruta_storage: rutaFinal
          });
        }

        // 9. Incremento atómico de cuota solo cuando corresponde a planeación raíz nueva
        let conteoPlaneacionesFinal = req.usoMensual.planeaciones_generadas;
        if (consumeCuotaPlaneacion) {
          const usoActualizado = await incrementarUsoAtomico(
            uid,
            'planeaciones_generadas',
            req.usoMensual
          );
          conteoPlaneacionesFinal = usoActualizado.planeaciones_generadas;
        }

        res.setHeader('Content-Type', ensamblado.contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${filenameDescarga}"`);
        res.setHeader('X-Uso-Planeaciones', String(conteoPlaneacionesFinal));
        res.setHeader('X-Planeacion-Id', String(planeacionGuardada.id));
        res.setHeader('X-Planeacion-Padre-Id', String(padreIdNorm || planeacionGuardada.id));
        res.setHeader('X-Tipo-Entregable', tipoEntregable);
        res.setHeader('X-Hash-Contenido', hashContenido);
        res.setHeader('X-Duplicado-Sin-Cargo', esDerivadoSinCargoExtra ? 'true' : 'false');
        return res.send(ensamblado.buffer);
      } catch (err) {
        registrarErrorSeguro('POST /api/generar-documento', err);
        const status = err.statusCode || 500;
        return res.status(status).json({
          error: err.code || 'GENERAR_DOC_ERROR',
          message: status < 500 ? err.message : 'Error al ensamblar el documento final.'
        });
      }
    }
  );

  // ==========================================================================
  // 3) CONSULTA DE ENTREGABLES VINCULADOS, FICHAS Y REDESCARGA EN MEMORIA
  // ==========================================================================
  router.get('/planeaciones', verificarAcceso, async (req, res) => {
    try {
      const uid = req.usuario.id;
      let query = supabase
        .from('planeaciones')
        .select('*')
        .eq('usuario_id', uid)
        .order('created_at', { ascending: false });

      if (req.query.planeacion_padre_id) {
        const pid = Number(req.query.planeacion_padre_id);
        query = query.or(`id.eq.${pid},planeacion_padre_id.eq.${pid}`);
      }
      if (req.query.grupo_id) {
        query = query.eq('grupo_id', Number(req.query.grupo_id));
      }
      if (req.query.tipo_entregable && TIPOS_ENTREGABLE_VALIDOS.includes(req.query.tipo_entregable)) {
        query = query.eq('tipo_entregable', req.query.tipo_entregable);
      }

      const { data: planeaciones, error } = await query;
      if (error) throw error;
      res.json({ planeaciones: planeaciones || [] });
    } catch (err) {
      registrarErrorSeguro('GET /api/planeaciones', err);
      res.status(500).json({ error: 'No se pudo consultar el historial de entregables.' });
    }
  });

  router.get('/planeaciones/:id/descargar', verificarAcceso, async (req, res) => {
    try {
      const planId = Number(req.params.id);
      const { data: plan } = await supabase
        .from('planeaciones')
        .select('*')
        .eq('id', planId)
        .eq('usuario_id', req.usuario.id)
        .maybeSingle();

      if (!plan) {
        return res.status(404).json({ error: 'Documento no encontrado.' });
      }

      const { data: fileBlob, error } = await supabase.storage
        .from(BUCKET_NAME)
        .download(plan.ruta_storage);

      if (error || !fileBlob) {
        return res.status(404).json({ error: 'El archivo no está disponible en Storage.' });
      }

      const buffer = Buffer.from(await fileBlob.arrayBuffer());
      const contentType =
        plan.tipo_archivo === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

      const filename =
        plan.tipo_entregable === 'anexos'
          ? 'Anexos_Quincena.docx'
          : `${limpiarNombreArchivo(plan.titulo)}.${plan.tipo_archivo}`;

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (err) {
      registrarErrorSeguro('GET /api/planeaciones/:id/descargar', err);
      res.status(500).json({ error: 'Error al descargar el documento.' });
    }
  });

  router.get('/fichas-descriptivas', verificarAcceso, async (req, res) => {
    try {
      const uid = req.usuario.id;
      let query = supabase
        .from('fichas_descriptivas')
        .select('*, alumnos(nombre_completo), grupos_docente(nombre_grupo, nivel_educativo, grado)')
        .eq('usuario_id', uid)
        .order('created_at', { ascending: false });

      if (req.query.grupo_id) {
        query = query.eq('grupo_id', Number(req.query.grupo_id));
      }
      if (req.query.alumno_id) {
        query = query.eq('alumno_id', Number(req.query.alumno_id));
      }

      const { data: fichas, error } = await query;
      if (error) throw error;
      res.json({ fichas_descriptivas: fichas || [] });
    } catch (err) {
      registrarErrorSeguro('GET /api/fichas-descriptivas', err);
      res.status(500).json({ error: 'No se pudieron consultar las fichas descriptivas.' });
    }
  });

  return router;
}

module.exports = {
  TIPOS_ENTREGABLE_VALIDOS,
  ESQUEMAS_DEFAULT_POR_ENTREGABLE,
  crearEvaluadorEnsambladorRouter
};
