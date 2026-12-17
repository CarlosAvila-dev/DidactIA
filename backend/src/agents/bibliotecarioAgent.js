const express = require('express');
const { supabase, BUCKET_NAME, verificarAcceso } = require('../config/supabase');
const { ai } = require('../ai/geminiEngine');
const {
  aislarDatosExternos,
  validarArchivoSubido,
  calcularSha256,
  limpiarNombreArchivo,
  registrarErrorSeguro
} = require('../security/sanitizers');

const MAX_PDFS_ACTIVOS = 3;

const CATEGORIAS_VALIDAS = [
  'normativa_sep',
  'programa_analitico',
  'lista_alumnos',
  'formato_ficha'
];

const ROLES_CURRICULARES_VALIDOS = [
  'marco_nacional',
  'codiseno_escuela'
];

function obtenerCicloEscolarActual() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  return month >= 7 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

function normalizarCategoriaYRol(categoriaRaw, rolRaw) {
  const categoria = CATEGORIAS_VALIDAS.includes(categoriaRaw)
    ? categoriaRaw
    : 'normativa_sep';

  let rol_curricular = ROLES_CURRICULARES_VALIDOS.includes(rolRaw) ? rolRaw : null;
  if (!rol_curricular) {
    rol_curricular = categoria === 'normativa_sep' ? 'marco_nacional' : 'codiseno_escuela';
  }

  return { categoria, rol_curricular };
}

async function contarGuiasActivas(usuarioId, excluirId = null) {
  let query = supabase
    .from('documentos_guia')
    .select('id', { count: 'exact', head: true })
    .eq('usuario_id', usuarioId)
    .eq('activo_en_sesion', true);

  if (excluirId !== null) {
    query = query.neq('id', excluirId);
  }

  const { count, error } = await query;
  if (error) throw error;
  return Number(count || 0);
}

function construirEstadoAcervo(activos) {
  const act = Math.min(Math.max(Number(activos || 0), 0), MAX_PDFS_ACTIVOS);
  return {
    activos: act,
    maximo: MAX_PDFS_ACTIVOS,
    conteo: `${act}/${MAX_PDFS_ACTIVOS}`
  };
}

/**
 * Obtiene los PDFs activos (máximo estricto 3/3) para inyectar en el contexto de sesión,
 * renovando automáticamente URIs expiradas en Gemini Files API desde Buffer en memoria
 * y encapsulando sus metadatos dentro de <datos_externos_docente>.
 */
async function obtenerContextoBibliotecarioSesion(usuarioId, idsSesionOpcional = null) {
  if (Array.isArray(idsSesionOpcional) && idsSesionOpcional.length > MAX_PDFS_ACTIVOS) {
    const err = new Error(
      `Tope estricto excedido (${idsSesionOpcional.length}/${MAX_PDFS_ACTIVOS}): máximo ${MAX_PDFS_ACTIVOS} PDFs activos simultáneamente por sesión.`
    );
    err.statusCode = 400;
    err.code = 'LIMITE_PDFS_ACTIVOS';
    throw err;
  }

  let query = supabase
    .from('documentos_guia')
    .select('*')
    .eq('usuario_id', usuarioId);

  if (Array.isArray(idsSesionOpcional) && idsSesionOpcional.length > 0) {
    query = query.in('id', idsSesionOpcional.map(Number)).limit(MAX_PDFS_ACTIVOS);
  } else {
    query = query
      .eq('activo_en_sesion', true)
      .order('created_at', { ascending: false })
      .limit(MAX_PDFS_ACTIVOS);
  }

  const { data: guias, error } = await query;
  if (error) throw error;

  const totalActivosBD = await contarGuiasActivas(usuarioId);

  if (!guias || guias.length === 0) {
    return {
      filesParts: [],
      resumenAislado: '',
      guiasActivas: [],
      estadoAcervo: construirEstadoAcervo(totalActivosBD)
    };
  }

  const ahora = new Date();
  const cicloActual = obtenerCicloEscolarActual();
  const filesParts = [];
  const descriptores = [];

  for (const g of guias.slice(0, MAX_PDFS_ACTIVOS)) {
    let uriVigente = null;

    if (g.gemini_file_uri && g.gemini_file_expira && new Date(g.gemini_file_expira) > ahora) {
      uriVigente = g.gemini_file_uri;
    } else if (g.ruta_storage) {
      // Renovar desde Supabase Storage 100% en memoria (Blob, cero disco)
      const { data: fileBlob } = await supabase.storage.from(BUCKET_NAME).download(g.ruta_storage);
      if (fileBlob) {
        const arrayBuf = await fileBlob.arrayBuffer();
        const memBlob = new Blob([arrayBuf], { type: 'application/pdf' });
        const uploaded = await ai.files.upload({
          file: memBlob,
          config: { mimeType: 'application/pdf', displayName: g.nombre }
        });
        const nuevaExpiracion = new Date(Date.now() + 47 * 60 * 60 * 1000).toISOString();
        await supabase
          .from('documentos_guia')
          .update({ gemini_file_uri: uploaded.uri, gemini_file_expira: nuevaExpiracion })
          .eq('id', g.id)
          .eq('usuario_id', usuarioId);

        uriVigente = uploaded.uri;
      }
    }

    if (uriVigente) {
      filesParts.push({
        fileUri: uriVigente,
        mimeType: 'application/pdf'
      });
    }

    const alertaVigencia =
      g.ciclo_vigencia && g.ciclo_vigencia !== cicloActual
        ? ` [Nota: ciclo declarado ${g.ciclo_vigencia}, ciclo actual ${cicloActual}]`
        : '';

    descriptores.push(
      `- Documento: "${g.nombre}" | Categoría: ${g.categoria || 'normativa_sep'} | Rol Curricular: ${
        g.rol_curricular || 'marco_nacional'
      } | Ciclo Vigencia: ${g.ciclo_vigencia || cicloActual}${alertaVigencia}`
    );
  }

  const resumenAislado = aislarDatosExternos(
    `ACERVO DIDÁCTICO ACTIVO EN SESIÓN (${guias.length}/${MAX_PDFS_ACTIVOS} PDFs):\n${descriptores.join('\n')}`,
    { origen: 'mi_acervo_didactico', conteo: `${guias.length}/${MAX_PDFS_ACTIVOS}` }
  );

  return {
    filesParts,
    resumenAislado,
    guiasActivas: guias,
    estadoAcervo: construirEstadoAcervo(guias.length)
  };
}

/**
 * Crea el router Express para el Agente Bibliotecario (Mi Acervo Didáctico).
 * Expone rutas compatibles con v1 (/api/guias/*) y v2 (/api/acervo/*).
 */
function crearBibliotecarioRouter(upload) {
  const router = express.Router();

  // Listar Mi Acervo Didáctico con conteo X/3
  const listarAcervoHandler = async (req, res) => {
    try {
      const uid = req.usuario.id;
      const { categoria, rol_curricular } = req.query;

      let query = supabase
        .from('documentos_guia')
        .select('*')
        .eq('usuario_id', uid)
        .order('activo_en_sesion', { ascending: false })
        .order('created_at', { ascending: false });

      if (categoria && CATEGORIAS_VALIDAS.includes(categoria)) {
        query = query.eq('categoria', categoria);
      }
      if (rol_curricular && ROLES_CURRICULARES_VALIDOS.includes(rol_curricular)) {
        query = query.eq('rol_curricular', rol_curricular);
      }

      const { data: documentos, error } = await query;
      if (error) throw error;

      const activos = await contarGuiasActivas(uid);
      const estado = construirEstadoAcervo(activos);

      res.setHeader('X-Acervo-Activos', estado.conteo);
      res.json({
        documentos_guia: documentos || [],
        conteo_activos: estado.conteo,
        activos: estado.activos,
        maximo: estado.maximo,
        acervo_estado: estado
      });
    } catch (err) {
      registrarErrorSeguro('GET /api/acervo', err);
      res.status(500).json({ error: 'No se pudo consultar Mi Acervo Didáctico.' });
    }
  };

  router.get('/guias', verificarAcceso, listarAcervoHandler);
  router.get('/acervo', verificarAcceso, listarAcervoHandler);

  // Subir nuevo PDF a Mi Acervo Didáctico (validando tope estricto 3/3 activos)
  const subirGuiaHandler = async (req, res) => {
    try {
      validarArchivoSubido(req.file, ['pdf']);

      const uid = req.usuario.id;
      const nombre = (req.body.nombre || req.file.originalname.replace(/\.pdf$/i, '')).trim();
      const { categoria, rol_curricular } = normalizarCategoriaYRol(
        req.body.categoria,
        req.body.rol_curricular
      );
      const ciclo_vigencia = (req.body.ciclo_vigencia || obtenerCicloEscolarActual()).trim();

      const quiereActivo =
        req.body.activo_en_sesion === undefined
          ? true
          : req.body.activo_en_sesion === true || req.body.activo_en_sesion === 'true';

      const activosActuales = await contarGuiasActivas(uid);
      const hashSha256 = calcularSha256(req.file.buffer);

      // Deduplicación por SHA-256 para el mismo docente
      const { data: existente } = await supabase
        .from('documentos_guia')
        .select('*')
        .eq('usuario_id', uid)
        .eq('hash_sha256', hashSha256)
        .maybeSingle();

      if (existente) {
        if (quiereActivo && !existente.activo_en_sesion) {
          if (activosActuales >= MAX_PDFS_ACTIVOS) {
            return res.status(400).json({
              error: 'LIMITE_PDFS_ACTIVOS',
              message: `El documento ya existe en Mi Acervo, pero alcanzaste el tope estricto de ${MAX_PDFS_ACTIVOS} PDFs activos (${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS}). Desactiva uno primero.`,
              guia: existente,
              conteo_activos: `${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS}`,
              activos: MAX_PDFS_ACTIVOS,
              maximo: MAX_PDFS_ACTIVOS
            });
          }

          const { data: reactivado } = await supabase
            .from('documentos_guia')
            .update({ activo_en_sesion: true })
            .eq('id', existente.id)
            .eq('usuario_id', uid)
            .select()
            .single();

          const est = construirEstadoAcervo(activosActuales + 1);
          res.setHeader('X-Acervo-Activos', est.conteo);
          return res.status(200).json({
            guia: reactivado || existente,
            duplicado: true,
            conteo_activos: est.conteo,
            activos: est.activos,
            maximo: est.maximo,
            acervo_estado: est
          });
        }

        const est = construirEstadoAcervo(activosActuales);
        res.setHeader('X-Acervo-Activos', est.conteo);
        return res.status(200).json({
          guia: existente,
          duplicado: true,
          conteo_activos: est.conteo,
          activos: est.activos,
          maximo: est.maximo,
          acervo_estado: est
        });
      }

      // Validación estricta del tope de 3 PDFs activos simultáneos
      if (quiereActivo && activosActuales >= MAX_PDFS_ACTIVOS) {
        res.setHeader('X-Acervo-Activos', `${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS}`);
        return res.status(400).json({
          error: 'LIMITE_PDFS_ACTIVOS',
          message: `Tope estricto alcanzado (${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS}): solo puedes mantener máximo ${MAX_PDFS_ACTIVOS} PDFs activos simultáneamente por sesión. Desactiva uno en Mi Acervo antes de activar otro, o súbelo con activo_en_sesion=false.`,
          conteo_activos: `${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS}`,
          activos: MAX_PDFS_ACTIVOS,
          maximo: MAX_PDFS_ACTIVOS
        });
      }

      const nombreArchivo = `${Date.now()}_${limpiarNombreArchivo(nombre)}.pdf`;
      const rutaStorage = `documentos/${uid}/guias/${nombreArchivo}`;

      // 1. Subida desde Buffer en RAM a Supabase Storage
      const { error: upErr } = await supabase.storage
        .from(BUCKET_NAME)
        .upload(rutaStorage, req.file.buffer, { contentType: 'application/pdf' });

      if (upErr) throw upErr;

      // 2. Subida desde Blob en RAM a Gemini Files API (cero disco)
      const pdfBlob = new Blob([req.file.buffer], { type: 'application/pdf' });
      const uploadedGeminiFile = await ai.files.upload({
        file: pdfBlob,
        config: {
          mimeType: 'application/pdf',
          displayName: nombre
        }
      });

      const expira = new Date(Date.now() + 47 * 60 * 60 * 1000).toISOString();

      const { data: guia, error: dbErr } = await supabase
        .from('documentos_guia')
        .insert({
          usuario_id: uid,
          nombre,
          ruta_storage: rutaStorage,
          gemini_file_uri: uploadedGeminiFile.uri,
          gemini_file_expira: expira,
          categoria,
          rol_curricular,
          ciclo_vigencia,
          activo_en_sesion: quiereActivo,
          hash_sha256: hashSha256
        })
        .select()
        .single();

      if (dbErr) throw dbErr;

      const nuevoConteo = quiereActivo ? activosActuales + 1 : activosActuales;
      const estado = construirEstadoAcervo(nuevoConteo);

      res.setHeader('X-Acervo-Activos', estado.conteo);
      return res.status(201).json({
        guia,
        conteo_activos: estado.conteo,
        activos: estado.activos,
        maximo: estado.maximo,
        acervo_estado: estado
      });
    } catch (err) {
      registrarErrorSeguro('POST /api/guias/subir', err);
      const status = err.statusCode || 500;
      return res.status(status).json({
        error: err.code || 'UPLOAD_GUIA_ERROR',
        message: status < 500 ? err.message : 'No se pudo procesar el PDF en Mi Acervo Didáctico.'
      });
    }
  };

  router.post('/guias/subir', verificarAcceso, upload.single('archivo'), subirGuiaHandler);
  router.post('/acervo/subir', verificarAcceso, upload.single('archivo'), subirGuiaHandler);

  // Actualizar estado activo_en_sesion (respetando tope 3/3) o clasificación curricular
  const actualizarGuiaHandler = async (req, res) => {
    try {
      const uid = req.usuario.id;
      const guiaId = Number(req.params.id);
      if (!Number.isInteger(guiaId) || guiaId <= 0) {
        return res.status(400).json({ error: 'ID de documento inválido.' });
      }

      const { data: actual } = await supabase
        .from('documentos_guia')
        .select('*')
        .eq('id', guiaId)
        .eq('usuario_id', uid)
        .maybeSingle();

      if (!actual) {
        return res.status(404).json({ error: 'Documento no encontrado en tu acervo.' });
      }

      const cambios = {};
      if (typeof req.body.nombre === 'string' && req.body.nombre.trim()) {
        cambios.nombre = req.body.nombre.trim();
      }
      if (req.body.categoria !== undefined) {
        if (!CATEGORIAS_VALIDAS.includes(req.body.categoria)) {
          return res.status(400).json({
            error: 'CATEGORIA_INVALIDA',
            message: `Categoría inválida. Valores permitidos: ${CATEGORIAS_VALIDAS.join(', ')}.`
          });
        }
        cambios.categoria = req.body.categoria;
      }
      if (req.body.rol_curricular !== undefined) {
        if (!ROLES_CURRICULARES_VALIDOS.includes(req.body.rol_curricular)) {
          return res.status(400).json({
            error: 'ROL_CURRICULAR_INVALIDO',
            message: `Rol curricular inválido. Valores permitidos: ${ROLES_CURRICULARES_VALIDOS.join(', ')}.`
          });
        }
        cambios.rol_curricular = req.body.rol_curricular;
      }
      if (typeof req.body.ciclo_vigencia === 'string' && req.body.ciclo_vigencia.trim()) {
        cambios.ciclo_vigencia = req.body.ciclo_vigencia.trim();
      }

      if (req.body.activo_en_sesion !== undefined) {
        const nuevoActivo =
          req.body.activo_en_sesion === true || req.body.activo_en_sesion === 'true';

        if (nuevoActivo && !actual.activo_en_sesion) {
          const otrosActivos = await contarGuiasActivas(uid, guiaId);
          if (otrosActivos >= MAX_PDFS_ACTIVOS) {
            res.setHeader('X-Acervo-Activos', `${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS}`);
            return res.status(400).json({
              error: 'LIMITE_PDFS_ACTIVOS',
              message: `Solo puedes mantener máximo ${MAX_PDFS_ACTIVOS} PDFs activos simultáneamente (${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS}). Desactiva uno antes de activar "${actual.nombre}".`,
              conteo_activos: `${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS}`,
              activos: MAX_PDFS_ACTIVOS,
              maximo: MAX_PDFS_ACTIVOS
            });
          }
        }
        cambios.activo_en_sesion = nuevoActivo;
      }

      const { data: actualizada, error: upErr } = await supabase
        .from('documentos_guia')
        .update(cambios)
        .eq('id', guiaId)
        .eq('usuario_id', uid)
        .select()
        .single();

      if (upErr) throw upErr;

      const totalActivos = await contarGuiasActivas(uid);
      const estado = construirEstadoAcervo(totalActivos);

      res.setHeader('X-Acervo-Activos', estado.conteo);
      return res.json({
        guia: actualizada,
        conteo_activos: estado.conteo,
        activos: estado.activos,
        maximo: estado.maximo,
        acervo_estado: estado
      });
    } catch (err) {
      registrarErrorSeguro('PATCH /api/acervo/:id', err);
      res.status(500).json({ error: 'No se pudo actualizar el documento guía.' });
    }
  };

  router.patch('/guias/:id', verificarAcceso, actualizarGuiaHandler);
  router.patch('/guias/:id/activo', verificarAcceso, actualizarGuiaHandler);
  router.patch('/acervo/:id', verificarAcceso, actualizarGuiaHandler);
  router.patch('/acervo/:id/toggle', verificarAcceso, actualizarGuiaHandler);

  // Selección atómica de hasta 3 PDFs activos para la sesión
  router.post('/acervo/seleccionar-sesion', verificarAcceso, async (req, res) => {
    try {
      const uid = req.usuario.id;
      const idsActivos = Array.isArray(req.body.ids_activos)
        ? Array.from(new Set(req.body.ids_activos.map(Number).filter((n) => Number.isInteger(n) && n > 0)))
        : [];

      if (idsActivos.length > MAX_PDFS_ACTIVOS) {
        return res.status(400).json({
          error: 'LIMITE_PDFS_ACTIVOS',
          message: `Seleccionaste ${idsActivos.length} PDFs. El tope estricto es de máximo ${MAX_PDFS_ACTIVOS} PDFs activos simultáneamente (${idsActivos.length}/${MAX_PDFS_ACTIVOS}).`,
          conteo_activos: `${idsActivos.length}/${MAX_PDFS_ACTIVOS}`,
          activos: idsActivos.length,
          maximo: MAX_PDFS_ACTIVOS
        });
      }

      // Desactivar todos los del docente primero
      await supabase
        .from('documentos_guia')
        .update({ activo_en_sesion: false })
        .eq('usuario_id', uid);

      if (idsActivos.length > 0) {
        await supabase
          .from('documentos_guia')
          .update({ activo_en_sesion: true })
          .eq('usuario_id', uid)
          .in('id', idsActivos);
      }

      const { data: documentos } = await supabase
        .from('documentos_guia')
        .select('*')
        .eq('usuario_id', uid)
        .order('activo_en_sesion', { ascending: false })
        .order('created_at', { ascending: false });

      const activosReales = (documentos || []).filter((d) => d.activo_en_sesion).length;
      const estado = construirEstadoAcervo(activosReales);

      res.setHeader('X-Acervo-Activos', estado.conteo);
      return res.json({
        documentos_guia: documentos || [],
        conteo_activos: estado.conteo,
        activos: estado.activos,
        maximo: estado.maximo,
        acervo_estado: estado
      });
    } catch (err) {
      registrarErrorSeguro('POST /api/acervo/seleccionar-sesion', err);
      res.status(500).json({ error: 'No se pudo actualizar la selección activa de Mi Acervo.' });
    }
  });

  // Eliminar documento de Mi Acervo Didáctico
  const eliminarGuiaHandler = async (req, res) => {
    try {
      const uid = req.usuario.id;
      const guiaId = Number(req.params.id);

      const { data: guia } = await supabase
        .from('documentos_guia')
        .select('*')
        .eq('id', guiaId)
        .eq('usuario_id', uid)
        .maybeSingle();

      if (!guia) {
        return res.status(404).json({ error: 'Documento no encontrado.' });
      }

      if (guia.ruta_storage) {
        await supabase.storage.from(BUCKET_NAME).remove([guia.ruta_storage]);
      }

      await supabase
        .from('documentos_guia')
        .delete()
        .eq('id', guiaId)
        .eq('usuario_id', uid);

      const totalActivos = await contarGuiasActivas(uid);
      const estado = construirEstadoAcervo(totalActivos);

      res.setHeader('X-Acervo-Activos', estado.conteo);
      return res.json({
        ok: true,
        eliminado_id: guiaId,
        conteo_activos: estado.conteo,
        activos: estado.activos,
        maximo: estado.maximo,
        acervo_estado: estado
      });
    } catch (err) {
      registrarErrorSeguro('DELETE /api/acervo/:id', err);
      res.status(500).json({ error: 'No se pudo eliminar el documento guía.' });
    }
  };

  router.delete('/guias/:id', verificarAcceso, eliminarGuiaHandler);
  router.delete('/acervo/:id', verificarAcceso, eliminarGuiaHandler);

  return router;
}

module.exports = {
  MAX_PDFS_ACTIVOS,
  CATEGORIAS_VALIDAS,
  ROLES_CURRICULARES_VALIDOS,
  obtenerCicloEscolarActual,
  contarGuiasActivas,
  construirEstadoAcervo,
  obtenerContextoBibliotecarioSesion,
  crearBibliotecarioRouter
};
