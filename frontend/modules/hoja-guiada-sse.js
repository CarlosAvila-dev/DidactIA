// ============================================================================
// MÓDULO 3: CHAT HÍBRIDO SSE + ARRANQUE DUAL + HOJA GUIADA VIVA + 5 ENTREGABLES
// frontend/modules/hoja-guiada-sse.js
// ============================================================================
(function () {
  'use strict';

  window.DidactIAModules = window.DidactIAModules || {};

  function sanitize(dirty) {
    if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
      return window.DOMPurify.sanitize(String(dirty || ''), {
        USE_PROFILES: { html: true, svg: true },
        ADD_ATTR: [
          'target',
          'rel',
          'data-bs-toggle',
          'data-bs-target',
          'data-bs-dismiss',
          'aria-controls',
          'aria-expanded',
          'aria-selected',
          'aria-label'
        ]
      });
    }
    const tpl = document.createElement('template');
    tpl.innerHTML = String(dirty || '');
    tpl.content.querySelectorAll('script,iframe,object,embed').forEach((n) => n.remove());
    return tpl.innerHTML;
  }

  function escapeText(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatearMensajeSeguro(texto) {
    let html = escapeText(texto);
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
    html = html.replace(/\n/g, '<br>');
    return sanitize(html);
  }

  const BLOQUES_NEM_DEFAULT = [
    { llave: 'campo_formativo', etiqueta: 'Campo Formativo', regex: /campo\s+formativo[:\s\-*]+([^\n]+)/i },
    { llave: 'contenido_pda', etiqueta: 'Contenido y PDA', regex: /(?:pda|proceso[s]?\s+de\s+desarrollo)[:\s\-*]+([^\n]+)/i },
    { llave: 'ejes_articuladores', etiqueta: 'Ejes Articuladores', regex: /ejes?\s+articuladores?[:\s\-*]+([^\n]+)/i },
    { llave: 'actividad_inicio', etiqueta: 'Secuencia · Inicio', regex: /(?:momento\s+de\s+)?inicio[:\s\-*]+([^\n]+)/i },
    { llave: 'actividad_desarrollo', etiqueta: 'Secuencia · Desarrollo', regex: /desarrollo[:\s\-*]+([^\n]+)/i },
    { llave: 'actividad_cierre', etiqueta: 'Secuencia · Cierre', regex: /cierre[:\s\-*]+([^\n]+)/i },
    { llave: 'evaluacion_materiales', etiqueta: 'Materiales y Evaluación', regex: /(?:evaluaci[oó]n|materiales|instrumento)[:\s\-*]+([^\n]+)/i }
  ];

  const ENTREGABLES_CATALOGO = [
    {
      id: 'planeacion',
      nombreCorto: '1. Planeación',
      tituloModal: 'Revisa tu Planeación Didáctica',
      icono: 'bi-journal-text',
      subtitulo: 'Verifica y edita cualquier celda antes de exportar tu formato oficial.'
    },
    {
      id: 'rubrica',
      nombreCorto: '2. Rúbrica / Cotejo',
      tituloModal: 'Revisa tu Rúbrica o Lista de Cotejo',
      icono: 'bi-check2-square',
      subtitulo: 'Criterios e indicadores alineados a los PDA y actividades de la quincena.'
    },
    {
      id: 'anexos',
      nombreCorto: '3. Anexos Imprimibles',
      tituloModal: 'Cuadernillo de Anexos Imprimibles (.docx)',
      icono: 'bi-scissors',
      subtitulo: 'Fichas de trabajo, tarjetas recortables (★ ● ▲ ♥) y referencias visuales.'
    },
    {
      id: 'ficha_descriptiva',
      nombreCorto: '4. Fichas Descriptivas',
      tituloModal: 'Fichas Descriptivas (Grupal / Individual)',
      icono: 'bi-person-vcard',
      subtitulo: 'Cruza observaciones diagnósticas, avances y recomendaciones para las familias.'
    },
    {
      id: 'informe_direccion',
      nombreCorto: '+ Informe Dirección',
      tituloModal: 'Informe Consolidado para Dirección',
      icono: 'bi-building-check',
      subtitulo: 'Resumen ejecutivo de avances curriculares, atención a rezago y acuerdos.'
    }
  ];

  const ESQUEMAS_FALLBACK_ENTREGABLES = {
    rubrica: {
      criterio_pda_1: 'Indicador / PDA Principal Evaluado',
      nivel_destacado: 'Nivel Destacado / Logrado',
      nivel_en_proceso: 'Nivel En Proceso / Con Apoyo',
      nivel_requiere_apoyo: 'Nivel Requiere Apoyo Focalizado',
      instrumento_observaciones: 'Pautas de Observación Formativa'
    },
    anexos: {
      titulo_cuadernillo: 'Título del Cuadernillo de Anexos',
      ficha_trabajo: 'Ficha de Trabajo Imprimible (Instrucciones para el alumno)',
      recortable_tarjetas: 'Tarjetas Recortables Punteadas (★ ● ▲ ♥ · Conceptos o Sílabas)',
      marco_visual_externo: 'Búsqueda Gráfica Sugerida (Pinterest / Google Imágenes)',
      referencia_audiovisual_yt: ' Término Exacto de Búsqueda en YouTube'
    },
    ficha_descriptiva: {
      destinatario_periodo: 'Grupo / Alumno y Periodo Evaluado',
      fortalezas_logros: 'Fortalezas y Logros Consolidados',
      areas_oportunidad: 'Áreas de Oportunidad / PDA en Proceso',
      recomendaciones_aula: 'Acuerdos y Ajustes Razonables para el Próximo Periodo',
      recomendaciones_familia: 'Sugerencias Prácticas para Apoyo en Casa'
    },
    informe_direccion: {
      datos_escuela_grupo: 'Datos del Grupo, Fase NEM y Periodo',
      avances_curriculares: 'Contenidos y PDA Abordados en la Quincena',
      atencion_alumnos_apoyo: 'Seguimiento a Alumnos que Requieren Apoyo',
      incidencias_cte: 'Ajustes por Calendario Escolar / Acuerdos de CTE',
      compromisos_siguiente_quincena: 'Proyección para el Siguiente Periodo'
    }
  };

  const hojaGuiadaSSE = {
    _initialized: false,
    _ctx: null,
    modoArranque: 'desde_cero', // 'desde_cero' | 'adaptar_existente'
    colapsada: false,
    bloquesEstado: {}, // { [llave]: { valor: string, listo: boolean, reciente: boolean } }
    recursosSugeridos: [], // [{ tipo: 'youtube'|'pinterest', query: string, titulo: string }]
    tipoEntregableActivo: 'planeacion',
    alumnoFichaId: '', // '' = Grupal, o ID numérico de alumno
    esPlaneacionBaseCompartida: false,
    ultimaPlaneacionPadreId: null,
    _offcanvasMovilEl: null,

    init(ctx) {
      if (this._initialized) return;
      this._initialized = true;
      this._ctx = ctx;

      this._mountMobileFloatingAndOffcanvas();
      this._interceptChatSubmit();
      this._interceptNuevaSesion();
      this._interceptVistaPreviaYDescarga();

      window.addEventListener('didactia:grupo-cambiado', () => {
        this.renderHojaGuiada();
        if (!this._ctx?.state?.sesionActivaId) {
          this.asegurarTarjetaArranqueDual();
        }
      });

      this.renderHojaGuiada();
      this.asegurarTarjetaArranqueDual();
    },

    onDashboardData(state) {
      if (!state) return;
      if (Array.isArray(state.planeaciones) && state.planeaciones.length > 0 && !this.ultimaPlaneacionPadreId) {
        const ultimaPadre = state.planeaciones.find(
          (p) => !p.tipo_entregable || p.tipo_entregable === 'planeacion'
        );
        if (ultimaPadre) this.ultimaPlaneacionPadreId = ultimaPadre.id;
      }
      this.renderHojaGuiada();
      if (!state.sesionActivaId) {
        this.asegurarTarjetaArranqueDual();
      }
    },

    onPlantillaCambiada() {
      this.renderHojaGuiada();
    },

    onSesionCargada(mensajes = []) {
      this.bloquesEstado = {};
      this.recursosSugeridos = [];
      mensajes.forEach((m) => {
        if (m.rol !== 'user' && m.contenido) {
          this._extraerHeuristicaDesdeTexto(m.contenido, false);
        }
      });
      this.renderHojaGuiada();
    },

    // ========================================================================
    // ESQUEMA DE BLOQUES DE LA HOJA GUIADA VIVA
    // ========================================================================
    _obtenerDefinicionBloques() {
      const state = this._ctx?.state;
      const plantilla = state?.plantillas?.find((p) => Number(p.id) === Number(state.plantillaActivaId));

      if (plantilla && plantilla.esquema_campos && Object.keys(plantilla.esquema_campos).length > 0) {
        return Object.entries(plantilla.esquema_campos).map(([llave, meta]) => ({
          llave,
          etiqueta: typeof meta === 'string' ? meta : meta?.etiqueta || llave,
          coordenada: typeof meta === 'object' ? meta?.coordenada || '' : ''
        }));
      }
      return BLOQUES_NEM_DEFAULT;
    },

    actualizarBloqueDesdeEvento(llaveRaw, valorRaw, etiquetaOpcional = '') {
      if (!llaveRaw && !etiquetaOpcional) return;
      const definicion = this._obtenerDefinicionBloques();
      const norm = (s) =>
        String(s || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]/g, '');

      const buscado = norm(llaveRaw || etiquetaOpcional);
      let llaveDestino = llaveRaw;

      const coincidencia = definicion.find(
        (b) =>
          norm(b.llave) === buscado ||
          norm(b.etiqueta) === buscado ||
          norm(b.llave).includes(buscado) ||
          buscado.includes(norm(b.llave))
      );
      if (coincidencia) {
        llaveDestino = coincidencia.llave;
      }

      const valorTexto = typeof valorRaw === 'string' ? valorRaw.trim() : JSON.stringify(valorRaw ?? '');
      this.bloquesEstado[llaveDestino] = {
        etiqueta: etiquetaOpcional || coincidencia?.etiqueta || llaveDestino,
        valor: valorTexto || 'Bloque validado por Profe Vero',
        listo: true,
        reciente: true
      };

      this.renderHojaGuiada();
      this._destellarContadorMovil();

      setTimeout(() => {
        if (this.bloquesEstado[llaveDestino]) {
          this.bloquesEstado[llaveDestino].reciente = false;
        }
      }, 1400);
    },

    agregarRecursoExterno(recurso) {
      const query = String(recurso.termino_busqueda || recurso.query || recurso.busqueda || '').trim();
      if (!query) return;
      const tipo = String(recurso.tipo || recurso.plataforma || 'youtube').toLowerCase().includes('pin')
        ? 'pinterest'
        : 'youtube';
      const titulo = String(recurso.titulo || recurso.descripcion || query).trim();

      const yaExiste = this.recursosSugeridos.some((r) => r.tipo === tipo && r.query.toLowerCase() === query.toLowerCase());
      if (!yaExiste) {
        this.recursosSugeridos.push({ tipo, query, titulo });
        this.renderHojaGuiada();
      }
    },

    _extraerHeuristicaDesdeTexto(texto, animar = true) {
      if (!texto) return;
      const definicion = this._obtenerDefinicionBloques();
      let huboCambio = false;

      definicion.forEach((b) => {
        if (this.bloquesEstado[b.llave]?.listo) return;

        // Buscar por regex predefinida o encabezado con el nombre de la etiqueta
        const defDefault = BLOQUES_NEM_DEFAULT.find((d) => d.llave === b.llave);
        let match = defDefault?.regex ? texto.match(defDefault.regex) : null;

        if (!match) {
          const etiquetaEsc = b.etiqueta.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const rxDinamico = new RegExp(`(?:\\*\\*)?${etiquetaEsc}(?:\\*\\*)?\\s*[:\\-–]\\s*([^\\n]+)`, 'i');
          match = texto.match(rxDinamico);
        }

        if (match && match[1] && match[1].trim().length > 3) {
          this.bloquesEstado[b.llave] = {
            etiqueta: b.etiqueta,
            valor: match[1].replace(/\*\*/g, '').trim(),
            listo: true,
            reciente: animar
          };
          huboCambio = true;
        }
      });

      // Detectar sugerencias explícitas de búsqueda YouTube / Pinterest en el texto
      const ytMatch = texto.match(/(?:youtube|video sugerido)[:\s\-*"«]+([^"\n»]{5,80})/i);
      if (ytMatch && ytMatch[1]) {
        const q = ytMatch[1].replace(/\*\*/g, '').trim();
        if (!this.recursosSugeridos.some((r) => r.query === q)) {
          this.recursosSugeridos.push({ tipo: 'youtube', query: q, titulo: q });
          huboCambio = true;
        }
      }

      if (huboCambio) {
        this.renderHojaGuiada();
        if (animar) this._destellarContadorMovil();
      }
    },

    // ========================================================================
    // RENDERIZADO DE LA HOJA GUIADA (ESCRITORIO + OFFCANVAS MÓVIL)
    // ========================================================================
    _mountMobileFloatingAndOffcanvas() {
      const fabSlot = document.getElementById('hojaGuiadaMovilFloatingSlot');
      if (fabSlot) {
        const fabHtml = `
          <button
            type="button"
            class="hg-fab-movil d-lg-none"
            id="btnFloatingHojaGuiada"
            data-bs-toggle="offcanvas"
            data-bs-target="#offcanvasHojaGuiadaMovil"
            aria-controls="offcanvasHojaGuiadaMovil"
          >
            <i class="bi bi-card-checklist"></i>
            <span>Hoja Guiada</span>
            <span class="hg-fab-count" id="hgFabCounter">0/7</span>
          </button>
        `;
        fabSlot.innerHTML = sanitize(fabHtml);
      }

      if (!document.getElementById('offcanvasHojaGuiadaMovil')) {
        const root = document.getElementById('didactiaModalsRoot') || document.body;
        const wrap = document.createElement('div');
        wrap.innerHTML = sanitize(`
          <div class="offcanvas offcanvas-end" tabindex="-1" id="offcanvasHojaGuiadaMovil" aria-labelledby="tituloOffcanvasHG" style="width:min(92vw,390px);background:var(--crema);">
            <div class="offcanvas-header border-bottom bg-white">
              <h2 class="h6 fw-bold m-0 d-flex align-items-center gap-2" id="tituloOffcanvasHG">
                <i class="bi bi-check2-circle" style="color:var(--verde);"></i>
                Hoja Guiada en Vivo
              </h2>
              <button type="button" class="btn-close" data-bs-dismiss="offcanvas" aria-label="Cerrar"></button>
            </div>
            <div class="offcanvas-body p-3 d-flex flex-column gap-2" id="hojaGuiadaMovilBody"></div>
          </div>
        `);
        this._offcanvasMovilEl = wrap.firstElementChild;
        root.appendChild(this._offcanvasMovilEl);
      }
    },

    _destellarContadorMovil() {
      const fab = document.getElementById('btnFloatingHojaGuiada');
      if (!fab) return;
      fab.classList.add('destello');
      setTimeout(() => fab.classList.remove('destello'), 900);
    },

    renderHojaGuiada() {
      const panelDesktop = document.getElementById('hojaGuiadaPanel');
      const bodyMovil = document.getElementById('hojaGuiadaMovilBody');
      const fabCounter = document.getElementById('hgFabCounter');

      const bloques = this._obtenerDefinicionBloques();
      const total = bloques.length;
      const listos = bloques.filter((b) => this.bloquesEstado[b.llave]?.listo).length;
      const porcentaje = total > 0 ? Math.round((listos / total) * 100) : 0;

      if (fabCounter) {
        fabCounter.textContent = `${listos}/${total}`;
      }

      const grupo = this._ctx?.state?.grupoActivo;
      const subGrupo = grupo
        ? `${grupo.nivel_educativo} ${grupo.grado} "${grupo.nombre_grupo}" · ${grupo.fase_nem}`
        : this._ctx?.state?.usuario?.grado_escolar || 'Estructura NEM';

      const bloquesCardsHtml = bloques
        .map((b) => {
          const estado = this.bloquesEstado[b.llave];
          const esListo = Boolean(estado?.listo);
          const cls = `bloque-hg ${esListo ? 'listo' : ''} ${estado?.reciente ? 'iluminado-reciente' : ''}`;

          return `
            <div class="${cls}" data-hg-key="${escapeText(b.llave)}">
              <div class="bloque-hg-head">
                <span class="bloque-hg-nombre">
                  <i class="bi ${esListo ? 'bi-check-circle-fill' : 'bi-circle'}" style="color:${esListo ? 'var(--verde)' : '#9aa2aa'};"></i>
                  ${escapeText(b.etiqueta)}
                  ${b.coordenada ? `<span class="celda-tag">${escapeText(b.coordenada)}</span>` : ''}
                </span>
                <span class="bloque-hg-estado">${esListo ? 'Listo' : 'Pendiente'}</span>
              </div>
              ${
                esListo && estado?.valor
                  ? `<div class="bloque-hg-valor">${escapeText(estado.valor)}</div>`
                  : `<div class="bloque-hg-vacio">Se iluminará en verde conforme lo acuerdes con Profe Vero.</div>`
              }
              <div class="mt-2 d-flex justify-content-end">
                <button type="button" class="mini-btn py-0 px-2" style="font-size:0.72rem;" data-hg-afinar="${escapeText(b.etiqueta)}">
                  ${esListo ? 'Afinar en chat' : '+ Definir ahora'}
                </button>
              </div>
            </div>
          `;
        })
        .join('');

      const recursosHtml =
        this.recursosSugeridos.length > 0
          ? `
            <div class="hg-recursos-box">
              <div class="small fw-bold mb-2" style="color:var(--terracota);">
                <i class="bi bi-compass-fill me-1"></i>Búsquedas Audiovisuales y Gráficas
              </div>
              <div class="d-flex flex-column gap-1">
                ${this.recursosSugeridos
                  .map((r) => {
                    const url =
                      r.tipo === 'pinterest'
                        ? `https://www.pinterest.com.mx/search/pins/?q=${encodeURIComponent(r.query)}`
                        : `https://www.youtube.com/results?search_query=${encodeURIComponent(r.query)}`;
                    const ico = r.tipo === 'pinterest' ? 'bi-pinterest' : 'bi-youtube';
                    return `
                      <a href="${escapeText(url)}" target="_blank" rel="noopener noreferrer" class="small text-decoration-none d-flex align-items-center gap-2 p-1 px-2 rounded-3 bg-white border text-dark">
                        <i class="bi ${ico} text-danger"></i>
                        <span class="text-truncate flex-grow-1">${escapeText(r.titulo)}</span>
                        <i class="bi bi-box-arrow-up-right text-muted" style="font-size:0.7rem;"></i>
                      </a>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `
          : '';

      if (panelDesktop) {
        panelDesktop.classList.toggle('colapsada', this.colapsada);
        const desktopHtml = `
          <header class="hg-head">
            <div class="hg-head-info flex-grow-1 min-w-0">
              <div class="d-flex align-items-center justify-content-between gap-2">
                <h2 class="hg-titulo">
                  <i class="bi bi-check2-circle" style="color:var(--verde);"></i>
                  <span>Hoja Guiada</span>
                </h2>
                <span class="hg-progreso-pill">${listos}/${total} listos</span>
              </div>
              <div class="small text-muted text-truncate mt-1" style="font-size:0.76rem;">
                ${escapeText(subGrupo)}
              </div>
              <div class="hg-barra-wrap" aria-label="Progreso de bloques listos">
                <div class="hg-barra-fill" style="width:${porcentaje}%;"></div>
              </div>
            </div>
            <button type="button" class="mini-btn flex-shrink-0" id="btnToggleColapsarHG" title="${this.colapsada ? 'Expandir Hoja Guiada' : 'Contraer Hoja Guiada'}" aria-label="Alternar panel Hoja Guiada">
              <i class="bi ${this.colapsada ? 'bi-chevron-left' : 'bi-chevron-right'}"></i>
            </button>
          </header>

          <div class="hg-body">
            ${bloquesCardsHtml}
            ${recursosHtml}
          </div>

          <footer class="hg-footer">
            <button type="button" class="btn-pill btn-verde w-100 py-2" style="font-size:0.86rem;" id="btnAbrirPreviewDesdeHG">
              <i class="bi bi-eye-fill"></i>
              <span>Revisar 4 Entregables + Informe</span>
            </button>
          </footer>
        `;

        panelDesktop.innerHTML = sanitize(desktopHtml);

        document.getElementById('btnToggleColapsarHG')?.addEventListener('click', () => {
          this.colapsada = !this.colapsada;
          this.renderHojaGuiada();
        });

        document.getElementById('btnAbrirPreviewDesdeHG')?.addEventListener('click', () => {
          this.abrirModalVistaPrevia('planeacion');
        });

        this._bindAfinarBloqueButtons(panelDesktop);
      }

      if (bodyMovil) {
        const movilHtml = `
          <div class="p-2 px-3 bg-white rounded-4 border mb-1">
            <div class="d-flex justify-content-between align-items-center">
              <span class="small fw-bold">${escapeText(subGrupo)}</span>
              <span class="hg-progreso-pill">${listos}/${total} listos</span>
            </div>
            <div class="hg-barra-wrap">
              <div class="hg-barra-fill" style="width:${porcentaje}%;"></div>
            </div>
          </div>
          ${bloquesCardsHtml}
          ${recursosHtml}
          <button type="button" class="btn-pill btn-verde w-100 py-2 mt-2" id="btnAbrirPreviewDesdeHGMovil">
            <i class="bi bi-eye-fill"></i> Revisar Entregables
          </button>
        `;
        bodyMovil.innerHTML = sanitize(movilHtml);

        document.getElementById('btnAbrirPreviewDesdeHGMovil')?.addEventListener('click', () => {
          const off = bootstrap.Offcanvas.getInstance(this._offcanvasMovilEl);
          off?.hide();
          this.abrirModalVistaPrevia('planeacion');
        });

        this._bindAfinarBloqueButtons(bodyMovil);
      }
    },

    _bindAfinarBloqueButtons(rootEl) {
      rootEl.querySelectorAll('[data-hg-afinar]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const etiqueta = btn.getAttribute('data-hg-afinar');
          const input = document.getElementById('chatInput');
          if (!input) return;
          if (this._offcanvasMovilEl) {
            bootstrap.Offcanvas.getInstance(this._offcanvasMovilEl)?.hide();
          }
          input.value = `Profe Vero, definamos o afinemos el bloque "${etiqueta}" para mi grupo: `;
          input.focus();
        });
      });
    },

    // ========================================================================
    // ARRANQUE DUAL (EMPEZAR DESDE CERO VS. ADAPTAR PLANEACIÓN EXISTENTE)
    // ========================================================================
    _interceptNuevaSesion() {
      const btnNueva = document.getElementById('btnNuevaSesion');
      if (!btnNueva) return;

      btnNueva.addEventListener('click', () => {
        this.bloquesEstado = {};
        this.recursosSugeridos = [];
        this.modoArranque = 'desde_cero';
        this.renderHojaGuiada();
        setTimeout(() => this.asegurarTarjetaArranqueDual(), 20);
      });
    },

    asegurarTarjetaArranqueDual() {
      const state = this._ctx?.state;
      if (state?.sesionActivaId) return;

      const container = document.getElementById('chatMessagesContainer');
      if (!container) return;

      const existente = document.getElementById('tarjetaArranqueDual');
      if (existente) existente.remove();

      const grupo = state?.grupoActivo;
      const etiquetaGrupo = grupo
        ? `${grupo.nivel_educativo} ${grupo.grado} (${grupo.fase_nem})`
        : state?.usuario?.grado_escolar || 'tu grupo';

      const cardWrap = document.createElement('div');
      cardWrap.id = 'tarjetaArranqueDual';
      cardWrap.className = 'arranque-dual-card';

      const html = `
        <div class="d-flex align-items-center justify-content-between flex-wrap gap-2">
          <div>
            <span class="badge rounded-pill" style="background:#efe8da;color:#37414a;">NUEVA PLANEACIÓN · ${escapeText(etiquetaGrupo.toUpperCase())}</span>
            <h2 class="h6 fw-bold mt-1 mb-0">¿Cómo quieres comenzar hoy con Profe Vero?</h2>
          </div>
        </div>

        <div class="arranque-dual-grid">
          <button type="button" class="btn-arranque-opcion opcion-verde ${this.modoArranque === 'desde_cero' ? 'seleccionado' : ''}" id="btnModoDesdeCero">
            <span class="ico-arranque" style="background:rgba(118,184,42,0.16);color:var(--verde);">
              <i class="bi bi-stars"></i>
            </span>
            <strong class="small">Empezar desde cero</strong>
            <span class="text-muted" style="font-size:0.78rem;line-height:1.35;">
              Armamos tu proyecto, secuencia o quincena paso a paso con tus PDFs SEP activos.
            </span>
          </button>

          <button type="button" class="btn-arranque-opcion ${this.modoArranque === 'adaptar_existente' ? 'seleccionado' : ''}" id="btnModoAdaptarExistente">
            <span class="ico-arranque" style="background:rgba(232,106,51,0.15);color:var(--terracota);">
              <i class="bi bi-arrow-repeat"></i>
            </span>
            <strong class="small">Adaptar planeación existente</strong>
            <span class="text-muted" style="font-size:0.78rem;line-height:1.35;">
              Recicla una planeación previa o comprada (.docx, .xlsx, .pdf) a tu grado, tema o calendario CTE.
            </span>
          </button>
        </div>

        <div id="panelReciclarArchivo" class="mt-3 p-3 bg-white rounded-4 border ${this.modoArranque === 'adaptar_existente' ? '' : 'd-none'}">
          <div class="d-flex align-items-center justify-content-between flex-wrap gap-2">
            <div class="small">
              <strong>Sube la planeación base a reciclar:</strong>
              <span class="text-muted d-block" style="font-size:0.77rem;">Extraemos su estructura para adaptarla a ${escapeText(etiquetaGrupo)} contemplando días inhábiles y CTE.</span>
            </div>
            <div>
              <input type="file" id="inputReciclarPlaneacionFile" accept=".docx,.xlsx,.pdf" hidden>
              <button type="button" class="btn-pill btn-terracota py-2 px-3" style="font-size:0.82rem;" id="btnSubirPlaneacionReciclar">
                <i class="bi bi-upload"></i> Elegir archivo a adaptar
              </button>
            </div>
          </div>
        </div>
      `;

      cardWrap.innerHTML = sanitize(html);
      container.prepend(cardWrap);

      document.getElementById('btnModoDesdeCero')?.addEventListener('click', () => {
        this.modoArranque = 'desde_cero';
        this.asegurarTarjetaArranqueDual();
        const input = document.getElementById('chatInput');
        if (input) {
          input.placeholder = `Cuéntame el tema, PDA o problemática para ${etiquetaGrupo}...`;
          input.focus();
        }
      });

      document.getElementById('btnModoAdaptarExistente')?.addEventListener('click', () => {
        this.modoArranque = 'adaptar_existente';
        this.asegurarTarjetaArranqueDual();
        const input = document.getElementById('chatInput');
        if (input && !input.value.trim()) {
          input.placeholder = 'Indica qué grado, fechas, días CTE o tema deseas adaptar...';
        }
      });

      const inpReciclar = document.getElementById('inputReciclarPlaneacionFile');
      document.getElementById('btnSubirPlaneacionReciclar')?.addEventListener('click', () => inpReciclar?.click());
      inpReciclar?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        await this._subirPlaneacionParaAdaptar(file);
        inpReciclar.value = '';
      });
    },

    async _subirPlaneacionParaAdaptar(file) {
      const btn = document.getElementById('btnSubirPlaneacionReciclar');
      const original = btn ? btn.innerHTML : '';
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = sanitize('<span class="spinner-border spinner-border-sm"></span> Analizando...');
      }

      try {
        const formData = new FormData();
        formData.append('archivo', file);
        formData.append('es_planeacion_base', 'true');
        formData.append('modo', 'adaptar_existente');

        const res = await this._ctx.apiFetch('/plantillas/subir', {
          method: 'POST',
          body: formData
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || data.error || 'No se pudo analizar la planeación base.');
        }

        if (data.plantilla) {
          this._ctx.state.plantillas.unshift(data.plantilla);
          this._ctx.state.plantillaActivaId = data.plantilla.id;
          this._ctx.renderizarPlantillas?.();
          this._ctx.actualizarBotonGenerar?.();
          this.renderHojaGuiada();
        }

        const grupo = this._ctx?.state?.grupoActivo;
        const destino = grupo
          ? `${grupo.nivel_educativo} ${grupo.grado} "${grupo.nombre_grupo}" (${grupo.fase_nem})`
          : this._ctx?.state?.usuario?.grado_escolar || 'mi grupo actual';

        const input = document.getElementById('chatInput');
        if (input) {
          input.value = `Acabo de cargar la planeación "${file.name}" para reciclarla y adaptarla a ${destino}. Ayúdame a ajustar sus actividades, PDA y calendario contemplando días de CTE.`;
          input.focus();
        }
        this._ctx.mostrarToast(`Planeación "${file.name}" lista para adaptar con Profe Vero.`, 'success');
      } catch (err) {
        this._ctx.mostrarToast(err.message, 'danger');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = sanitize(original);
        }
      }
    },

    // ========================================================================
    // STREAMING SSE EN /api/chat (SOPORTE PARA chunk Y tool_event)
    // ========================================================================
    _interceptChatSubmit() {
      const chatForm = document.getElementById('chatForm');
      if (!chatForm) return;

      document.addEventListener(
        'submit',
        async (e) => {
          if (!e.target || e.target.id !== 'chatForm') return;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          await this._enviarMensajeSSE();
        },
        true
      );

      // Permitir enviar con Enter (sin Shift) en el textarea
      const chatInput = document.getElementById('chatInput');
      chatInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          chatForm.dispatchEvent(new Event('submit', { cancelable: true }));
        }
      });
    },

    async _enviarMensajeSSE() {
      const input = document.getElementById('chatInput');
      if (!input) return;
      const texto = input.value.trim();
      if (!texto) return;

      const state = this._ctx.state;
      input.value = '';

      document.getElementById('tarjetaArranqueDual')?.remove();

      this._ctx.agregarBurbujaChat('user', texto);
      this._ctx.mostrarIndicadorEscribiendo();

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 55000);

      let burbujaTextoEl = null;
      let textoAcumulado = '';

      try {
        const res = await this._ctx.apiFetch('/chat', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            sesion_id: state.sesionActivaId,
            plantilla_id: state.plantillaActivaId,
            grupo_id: state.grupoActivoId || null,
            modo_arranque: this.modoArranque,
            guias_activas_ids: state.guiasActivasIds || [],
            mensaje: texto
          })
        });

        if (!res.ok) {
          this._ctx.quitarIndicadorEscribiendo();
          const errData = await res.json().catch(() => ({}));
          if (res.status === 403) return; // checkout-codi.js muestra modal automáticamente
          throw new Error(errData.message || errData.error || 'Error en la comunicación con Profe Vero.');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        const procesarFrameSSE = (frameRaw) => {
          const lineas = frameRaw.split(/\r?\n/);
          let eventName = '';
          const dataParts = [];

          for (const ln of lineas) {
            if (ln.startsWith('event:')) {
              eventName = ln.slice(6).trim();
            } else if (ln.startsWith('data:')) {
              dataParts.push(ln.slice(5).trim());
            }
          }

          if (dataParts.length === 0) return;
          const rawJson = dataParts.join('\n');
          if (rawJson === '[DONE]') return;

          let evento;
          try {
            evento = JSON.parse(rawJson);
          } catch {
            return;
          }

          const tipoEvento = evento.type || eventName;

          if (tipoEvento === 'meta' && !state.sesionActivaId && evento.sesion) {
            state.sesionActivaId = evento.sesion.id;
            state.sesiones.unshift(evento.sesion);
            this._ctx.renderizarHistorial?.();
          }

          if (tipoEvento === 'chunk') {
            if (!burbujaTextoEl) {
              this._ctx.quitarIndicadorEscribiendo();
              const container = document.getElementById('chatMessagesContainer');
              const row = document.createElement('div');
              row.className = 'msg-row model';
              row.innerHTML = sanitize(`
                <img src="assets/img/avatar-vero.png" alt="Profe Vero" class="avatar-chat">
                <div class="bubble-model"></div>
              `);
              container.appendChild(row);
              burbujaTextoEl = row.querySelector('.bubble-model');
            }
            textoAcumulado += evento.text || evento.delta || '';
            burbujaTextoEl.innerHTML = formatearMensajeSeguro(textoAcumulado);
            const container = document.getElementById('chatMessagesContainer');
            if (container) container.scrollTop = container.scrollHeight;
          }

          if (tipoEvento === 'tool_event') {
            this._procesarToolEvent(evento);
          }

          if (tipoEvento === 'done') {
            if (evento.uso_mensual) {
              state.usoMensual = evento.uso_mensual;
              this._ctx.renderizarPerfilYMembresia?.();
            }
            if (evento.hoja_guiada && typeof evento.hoja_guiada === 'object') {
              Object.entries(evento.hoja_guiada).forEach(([k, v]) => {
                if (v) this.actualizarBloqueDesdeEvento(k, v);
              });
            }
          }

          if (tipoEvento === 'error') {
            throw new Error(evento.message || 'Se interrumpió la respuesta.');
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() || '';

          for (const frame of frames) {
            if (frame.trim()) procesarFrameSSE(frame);
          }
        }

        if (buffer.trim()) {
          procesarFrameSSE(buffer);
        }

        // Complementar iluminación de Hoja Guiada si el texto definió secciones curriculares
        if (textoAcumulado) {
          this._extraerHeuristicaDesdeTexto(textoAcumulado, true);
        }
      } catch (err) {
        this._ctx.quitarIndicadorEscribiendo();
        const msg =
          err.name === 'AbortError'
            ? 'La respuesta tardó demasiado. Intenta nuevamente.'
            : err.message;
        this._ctx.mostrarToast(msg, 'danger');
      } finally {
        clearTimeout(timeoutId);
      }
    },

    _procesarToolEvent(evento) {
      const payload = evento.data || evento.args || evento.payload || evento;
      const toolName = String(evento.tool || evento.name || evento.action || '').toLowerCase();

      // Caso 1: Sugerencia audiovisual YouTube / Pinterest / gráfica
      if (
        toolName.includes('recurso') ||
        toolName.includes('youtube') ||
        toolName.includes('visual') ||
        payload.termino_busqueda ||
        payload.busqueda_youtube ||
        payload.query
      ) {
        if (payload.busqueda_youtube) {
          this.agregarRecursoExterno({ tipo: 'youtube', query: payload.busqueda_youtube, titulo: payload.titulo || payload.busqueda_youtube });
        }
        if (payload.busqueda_grafica) {
          this.agregarRecursoExterno({ tipo: 'pinterest', query: payload.busqueda_grafica, titulo: payload.titulo || payload.busqueda_grafica });
        }
        if (payload.termino_busqueda || payload.query) {
          this.agregarRecursoExterno(payload);
        }
      }

      // Caso 2: Mapa múltiple de campos actualizados
      const mapa = payload.campos || payload.bloques || payload.hoja_guiada;
      if (mapa && typeof mapa === 'object' && !Array.isArray(mapa)) {
        Object.entries(mapa).forEach(([k, v]) => {
          if (v) this.actualizarBloqueDesdeEvento(k, v);
        });
        return;
      }

      // Caso 3: Actualización individual de campo o bloque listo
      const llave = payload.campo || payload.llave || payload.bloque || payload.field || '';
      const etiqueta = payload.etiqueta || payload.label || '';
      const valor = payload.valor ?? payload.contenido ?? payload.texto ?? payload.value ?? '';

      if (llave || etiqueta) {
        this.actualizarBloqueDesdeEvento(llave, valor, etiqueta);
      }
    },

    // ========================================================================
    // MODAL DE VISTA PREVIA EDITABLE (4 ENTREGABLES + INFORME PARA DIRECCIÓN)
    // ========================================================================
    _interceptVistaPreviaYDescarga() {
      document.addEventListener(
        'click',
        async (e) => {
          const btnAbrir = e.target?.closest?.('#btnAbrirVistaPrevia, #btnAbrirVistaPreviaMobile');
          if (btnAbrir) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            await this.abrirModalVistaPrevia('planeacion');
            return;
          }

          const btnConfirmar = e.target?.closest?.('#btnConfirmarDescargar');
          if (btnConfirmar) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            await this._confirmarYDescargarEntregable();
          }
        },
        true
      );
    },

    async abrirModalVistaPrevia(tipoEntregable = 'planeacion') {
      const state = this._ctx.state;

      if (!state.sesionActivaId) {
        this._ctx.mostrarToast(
          'Platica primero con Profe Vero sobre tu planeación antes de abrir la Vista Previa.',
          'warning'
        );
        return;
      }

      // Para planeación principal se requiere plantilla salvo que sea cuadernillo de anexos determinista
      if (tipoEntregable === 'planeacion' && !state.plantillaActivaId && state.plantillas.length === 0) {
        this._ctx.mostrarToast(
          'Sube o selecciona primero tu plantilla oficial (.docx, .xlsx o .pdf) en el menú izquierdo.',
          'warning'
        );
        return;
      }

      this.tipoEntregableActivo = tipoEntregable;
      const modalEl = document.getElementById('modalVistaPrevia');
      const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
      modal.show();

      this._renderBarraEntregablesModal();
      await this._cargarDatosVistaPrevia();
    },

    _renderBarraEntregablesModal() {
      const slot = document.getElementById('previewEntregablesSlot');
      if (!slot) return;

      const state = this._ctx.state;
      const alumnos = state.alumnos || [];
      const esSecundaria = state.grupoActivo?.nivel_educativo === 'Secundaria';
      const entregableInfo =
        ENTREGABLES_CATALOGO.find((e) => e.id === this.tipoEntregableActivo) || ENTREGABLES_CATALOGO[0];

      const tabsHtml = ENTREGABLES_CATALOGO.map((ent) => {
        const activo = ent.id === this.tipoEntregableActivo ? 'activo' : '';
        return `
          <button type="button" class="btn-entregable-tab ${activo}" data-entregable-id="${ent.id}">
            <i class="bi ${ent.icono}"></i>
            <span>${escapeText(ent.nombreCorto)}</span>
          </button>
        `;
      }).join('');

      const subControlesFicha =
        this.tipoEntregableActivo === 'ficha_descriptiva'
          ? `
            <div class="d-flex align-items-center gap-2 mt-2 p-2 px-3 bg-white rounded-3 border">
              <label class="small fw-bold mb-0" for="selectAlumnoFichaPreview">Alcance de la Ficha:</label>
              <select id="selectAlumnoFichaPreview" class="form-select form-select-sm rounded-pill w-auto fw-semibold">
                <option value="" ${this.alumnoFichaId === '' ? 'selected' : ''}>Ficha Grupal Consolidada</option>
                ${alumnos
                  .map(
                    (a) =>
                      `<option value="${Number(a.id)}" ${String(this.alumnoFichaId) === String(a.id) ? 'selected' : ''}>Individual: ${escapeText(a.nombre_completo)}</option>`
                  )
                  .join('')}
              </select>
            </div>
          `
          : '';

      const subControlSecundaria =
        esSecundaria && this.tipoEntregableActivo === 'planeacion'
          ? `
            <div class="form-check mt-2 px-3 py-2 bg-white rounded-3 border d-flex align-items-center gap-2">
              <input class="form-check-input m-0" type="checkbox" id="chkBaseCompartidaSec" ${this.esPlaneacionBaseCompartida ? 'checked' : ''}>
              <label class="form-check-label small fw-semibold" for="chkBaseCompartidaSec">
                Planeación Base Compartida (adaptable para grupos A, B, C sin descontar cuota adicional)
              </label>
            </div>
          `
          : '';

      const html = `
        <div class="entregables-bar" role="tablist" aria-label="Seleccionar entregable a previsualizar">
          ${tabsHtml}
        </div>
        <div class="small text-muted mb-2">
          <i class="bi bi-info-circle me-1"></i>${escapeText(entregableInfo.subtitulo)}
        </div>
        ${subControlesFicha}
        ${subControlSecundaria}
      `;

      slot.innerHTML = sanitize(html);

      slot.querySelectorAll('[data-entregable-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const nuevoTipo = btn.getAttribute('data-entregable-id');
          if (nuevoTipo === this.tipoEntregableActivo) return;
          this.tipoEntregableActivo = nuevoTipo;
          this._renderBarraEntregablesModal();
          await this._cargarDatosVistaPrevia();
        });
      });

      document.getElementById('selectAlumnoFichaPreview')?.addEventListener('change', async (e) => {
        this.alumnoFichaId = e.target.value;
        await this._cargarDatosVistaPrevia();
      });

      document.getElementById('chkBaseCompartidaSec')?.addEventListener('change', (e) => {
        this.esPlaneacionBaseCompartida = e.target.checked;
      });
    },

    _resolverPlantillaParaEntregable(tipoEntregable) {
      const state = this._ctx.state;
      const plantillas = state.plantillas || [];
      const coincidente = plantillas.find((p) => p.tipo_plantilla === tipoEntregable);
      if (coincidente) return coincidente;
      return plantillas.find((p) => Number(p.id) === Number(state.plantillaActivaId)) || plantillas[0] || null;
    },

    async _cargarDatosVistaPrevia() {
      const state = this._ctx.state;
      const loader = document.getElementById('previewLoader');
      const sheetContainer = document.getElementById('previewSheetContainer');
      const formCampos = document.getElementById('formCamposPreview');
      const tituloEl = document.getElementById('previewPlantillaTitulo');
      const badgeEl = document.getElementById('previewFormatoBadge');
      const btnDescargaTxt = document.getElementById('textoBtnConfirmarDescarga');

      loader?.classList.remove('d-none');
      sheetContainer?.classList.add('d-none');

      const infoCat =
        ENTREGABLES_CATALOGO.find((e) => e.id === this.tipoEntregableActivo) || ENTREGABLES_CATALOGO[0];
      const plantillaRef = this._resolverPlantillaParaEntregable(this.tipoEntregableActivo);
      const ext = this.tipoEntregableActivo === 'anexos' ? 'docx' : plantillaRef?.tipo_archivo || 'docx';

      if (tituloEl) tituloEl.textContent = infoCat.tituloModal;
      if (badgeEl) badgeEl.textContent = `${infoCat.nombreCorto.toUpperCase()} · .${ext.toUpperCase()}`;
      if (btnDescargaTxt) {
        btnDescargaTxt.textContent = `Confirmar y Descargar ${infoCat.nombreCorto.replace(/^[0-9+.\s]+/, '')} (.${ext})`;
      }

      const borradorLocal = {};
      Object.entries(this.bloquesEstado).forEach(([k, v]) => {
        if (v?.valor) borradorLocal[k] = v.valor;
      });

      try {
        let datosEstructurados = null;
        let esquemaEtiquetas = {};

        if (plantillaRef || this.tipoEntregableActivo === 'anexos') {
          const res = await this._ctx.apiFetch('/previsualizar-documento', {
            method: 'POST',
            body: JSON.stringify({
              sesion_id: state.sesionActivaId,
              plantilla_id: plantillaRef?.id || null,
              grupo_id: state.grupoActivoId || null,
              tipo_entregable: this.tipoEntregableActivo,
              alumno_id: this.alumnoFichaId ? Number(this.alumnoFichaId) : null,
              planeacion_padre_id: this.ultimaPlaneacionPadreId,
              borrador_hoja_guiada: borradorLocal
            })
          });

          if (res.ok) {
            const data = await res.json();
            datosEstructurados = data.datos_estructurados || null;
            esquemaEtiquetas = data.plantilla?.esquema_campos || plantillaRef?.esquema_campos || {};
          }
        }

        // Si es un entregable especializado y el backend devolvió el esquema genérico o 400 sin plantilla de anexos
        if (!datosEstructurados || (this.tipoEntregableActivo !== 'planeacion' && ESQUEMAS_FALLBACK_ENTREGABLES[this.tipoEntregableActivo] && !plantillaRef?.tipo_plantilla)) {
          const esquemaEsp = ESQUEMAS_FALLBACK_ENTREGABLES[this.tipoEntregableActivo];
          if (esquemaEsp && (!datosEstructurados || this.tipoEntregableActivo === 'anexos')) {
            esquemaEtiquetas = esquemaEsp;
            datosEstructurados = this._construirBorradorEntregable(this.tipoEntregableActivo, esquemaEsp, datosEstructurados);
          }
        }

        state.datosPreviewActuales = datosEstructurados || {};

        const cardsHtml = Object.entries(state.datosPreviewActuales)
          .map(([llave, valor]) => {
            const meta = esquemaEtiquetas[llave];
            const etiqueta = typeof meta === 'string' ? meta : meta?.etiqueta || llave;
            const coordInfo =
              typeof meta === 'object' && meta?.coordenada
                ? `<span>Celda ${escapeText(meta.coordenada)}</span>`
                : '';

            const valStr = typeof valor === 'object' ? JSON.stringify(valor, null, 2) : String(valor ?? '');

            return `
              <div class="preview-field-card">
                <label class="preview-field-label" for="prev_${escapeText(llave)}">
                  <span>${escapeText(etiqueta)}</span>
                  ${coordInfo}
                </label>
                <textarea
                  id="prev_${escapeText(llave)}"
                  name="${escapeText(llave)}"
                  class="preview-field-textarea"
                  rows="3"
                >${escapeText(valStr)}</textarea>
              </div>
            `;
          })
          .join('');

        if (formCampos) {
          formCampos.innerHTML = sanitize(cardsHtml);
        }
        loader?.classList.add('d-none');
        sheetContainer?.classList.remove('d-none');
      } catch (err) {
        loader?.classList.add('d-none');
        this._ctx.mostrarToast(err.message || 'No se pudo cargar la vista previa.', 'danger');
      }
    },

    _construirBorradorEntregable(tipo, esquema, datosBase) {
      const state = this._ctx.state;
      const grupo = state.grupoActivo;
      const alumnos = state.alumnos || [];
      const grupoTxt = grupo
        ? `${grupo.nivel_educativo} ${grupo.grado} "${grupo.nombre_grupo}" (${grupo.fase_nem})`
        : state.usuario?.grado_escolar || 'Grupo activo';
      const resumenBloques = Object.values(this.bloquesEstado)
        .filter((b) => b?.valor)
        .map((b) => `${b.etiqueta}: ${b.valor}`)
        .join(' | ');

      if (tipo === 'anexos') {
        const yt = this.recursosSugeridos.find((r) => r.tipo === 'youtube')?.query || 'Canción o video educativo SEP del tema';
        const pin = this.recursosSugeridos.find((r) => r.tipo === 'pinterest')?.query || 'Material didáctico ilustrado para colorear';
        return {
          titulo_cuadernillo: `Cuadernillo de Anexos · ${grupoTxt}`,
          ficha_trabajo: datosBase?.actividad_desarrollo || resumenBloques || 'Instrucciones claras paso a paso para resolver la actividad en el aula.',
          recortable_tarjetas: '★ Tarjeta 1: Concepto clave\n● Tarjeta 2: Ejemplo cotidiano\n▲ Tarjeta 3: Reto en equipo\n♥ Tarjeta 4: Autoevaluación',
          marco_visual_externo: pin,
          referencia_audiovisual_yt: yt
        };
      }

      if (tipo === 'ficha_descriptiva') {
        const al = this.alumnoFichaId
          ? alumnos.find((a) => String(a.id) === String(this.alumnoFichaId))
          : null;
        const alumnosApoyo = alumnos
          .filter((a) => a.observaciones_diagnostico)
          .map((a) => `${a.nombre_completo} (${a.observaciones_diagnostico})`)
          .join('; ');
        return {
          destinatario_periodo: al ? `${al.nombre_completo} · ${grupoTxt}` : `Ficha Grupal · ${grupoTxt}`,
          fortalezas_logros: 'Participación activa en actividades colaborativas y avance sostenido en los PDA trabajados.',
          areas_oportunidad: al?.observaciones_diagnostico || alumnosApoyo || 'Reforzar consolidación de lectura comprensiva y resolución autónoma.',
          recomendaciones_aula: 'Implementar material concreto, acompañamiento entre pares y consignas breves verificables.',
          recomendaciones_familia: 'Dedicar 15 minutos diarios de lectura comentada y diálogo sobre lo aprendido en escuela.'
        };
      }

      if (tipo === 'informe_direccion') {
        const conDiag = alumnos.filter((a) => a.observaciones_diagnostico);
        return {
          datos_escuela_grupo: `${grupoTxt} · Total alumnos registrados: ${alumnos.length}`,
          avances_curriculares: resumenBloques || 'Cumplimiento de secuencia didáctica y PDA programados para la quincena.',
          atencion_alumnos_apoyo:
            conDiag.length > 0
              ? conDiag.map((a) => `• ${a.nombre_completo}: ${a.observaciones_diagnostico}`).join('\n')
              : 'Seguimiento formativo continuo a estudiantes con ritmo focalizado.',
          incidencias_cte: 'Adecuación de tiempos conforme a acuerdos del Consejo Técnico Escolar y calendario SEP.',
          compromisos_siguiente_quincena: 'Continuidad de evaluación formativa con rúbrica y vinculación con las familias.'
        };
      }

      const out = {};
      Object.keys(esquema).forEach((k) => {
        out[k] = datosBase?.[k] || '';
      });
      return out;
    },

    async _confirmarYDescargarEntregable() {
      const state = this._ctx.state;
      const btn = document.getElementById('btnConfirmarDescargar');
      const htmlOriginal = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = sanitize('<span class="spinner-border spinner-border-sm"></span> Generando entregable...');

      try {
        const formCampos = document.getElementById('formCamposPreview');
        const datosConfirmados = {};
        formCampos.querySelectorAll('textarea').forEach((ta) => {
          datosConfirmados[ta.name] = ta.value;
        });

        const plantillaRef = this._resolverPlantillaParaEntregable(this.tipoEntregableActivo);

        const res = await this._ctx.apiFetch('/generar-documento', {
          method: 'POST',
          body: JSON.stringify({
            sesion_id: state.sesionActivaId,
            plantilla_id: plantillaRef?.id || state.plantillaActivaId,
            grupo_id: state.grupoActivoId || null,
            tipo_entregable: this.tipoEntregableActivo,
            alumno_id: this.alumnoFichaId ? Number(this.alumnoFichaId) : null,
            planeacion_padre_id:
              this.tipoEntregableActivo === 'planeacion' ? null : this.ultimaPlaneacionPadreId,
            es_planeacion_base_compartida: this.esPlaneacionBaseCompartida,
            datos_confirmados: datosConfirmados
          })
        });

        if (!res.ok) {
          if (res.status === 403) return; // checkout-codi.js maneja el bloqueo 403
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.message || errData.error || 'No se pudo generar el entregable.');
        }

        const planIdHeader = res.headers.get('X-Planeacion-Id');
        if (planIdHeader && this.tipoEntregableActivo === 'planeacion') {
          this.ultimaPlaneacionPadreId = Number(planIdHeader);
        }

        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="?([^";]+)"?/);
        const fallbackName =
          this.tipoEntregableActivo === 'anexos'
            ? 'Anexos_Quincena.docx'
            : `${this.tipoEntregableActivo}_DidactIA.${plantillaRef?.tipo_archivo || 'docx'}`;
        const filename = match ? match[1] : fallbackName;

        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);

        this._ctx.mostrarToast(`¡Entregable "${filename}" descargado con éxito!`, 'success');
        await this._ctx.cargarDatosIniciales?.();
      } catch (err) {
        this._ctx.mostrarToast(err.message, 'danger');
      } finally {
        btn.disabled = false;
        btn.innerHTML = sanitize(htmlOriginal);
      }
    }
  };

  window.DidactIAModules.hojaGuiadaSSE = hojaGuiadaSSE;
})();
