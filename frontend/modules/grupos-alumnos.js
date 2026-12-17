// ============================================================================
// MÓDULO 2: GRUPOS MULTINIVEL, ALUMNOS REALES Y MI ACERVO DIDÁCTICO (X/3)
// frontend/modules/grupos-alumnos.js
// ============================================================================
(function () {
  'use strict';

  window.DidactIAModules = window.DidactIAModules || {};

  const MAX_PDFS_ACTIVOS = 3;

  function sanitize(dirty) {
    if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
      return window.DOMPurify.sanitize(String(dirty || ''), {
        USE_PROFILES: { html: true, svg: true },
        ADD_ATTR: [
          'target',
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

  function calcularFaseNEM(nivel, grado) {
    const g = parseInt(String(grado || '1'), 10) || 1;
    if (nivel === 'Preescolar') return 'Fase 2';
    if (nivel === 'Secundaria') return 'Fase 6';
    if (g <= 2) return 'Fase 3';
    if (g <= 4) return 'Fase 4';
    return 'Fase 5';
  }

  function gradosPorNivel(nivel) {
    if (nivel === 'Primaria') return ['1°', '2°', '3°', '4°', '5°', '6°'];
    return ['1°', '2°', '3°'];
  }

  const CATEGORIAS_ACERVO = {
    normativa_sep: { label: 'SEP / Sintético', rolDefault: 'marco_nacional' },
    programa_analitico: { label: 'Prog. Analítico', rolDefault: 'codiseno_escuela' },
    lista_alumnos: { label: 'Diagnóstico', rolDefault: 'codiseno_escuela' },
    formato_ficha: { label: 'Formato Ficha', rolDefault: 'codiseno_escuela' }
  };

  const gruposAlumnos = {
    _initialized: false,
    _ctx: null,
    grupos: [],
    alumnosPorGrupo: {},
    grupoActivoId: Number(localStorage.getItem('didactia_grupo_activo')) || null,
    _acervoCategoriaSeleccionada: 'normativa_sep',
    _acervoCicloVigencia: '2026-2027',
    _modalEl: null,

    init(ctx) {
      if (this._initialized) return;
      this._initialized = true;
      this._ctx = ctx;

      this._mountModal();
      this._mountAcervoControles();
      this._interceptGuiaUpload();
      this.renderSelectorTopBar();
    },

    async onDashboardData(state) {
      if (!state) return;

      // 1) Normalizar PDFs de Mi Acervo Didáctico (tope 3 activos)
      this._normalizarGuiasActivas(state.guias || []);
      this.renderAcervoSidebar();

      // 2) Cargar grupos multinivel desde payload de init o GET /grupos
      if (Array.isArray(state.grupos_docente) || Array.isArray(state.grupos)) {
        this.grupos = state.grupos_docente || state.grupos || [];
      } else {
        await this.cargarGruposRemotos();
      }

      // Si no hay grupos aún pero el usuario tiene grado_escolar, sugerir o seleccionar
      if (this.grupos.length > 0) {
        const existe = this.grupos.some((g) => Number(g.id) === Number(this.grupoActivoId));
        if (!existe) {
          const preferido = this.grupos.find((g) => g.activo !== false) || this.grupos[0];
          this.grupoActivoId = Number(preferido.id);
        }
        await this.cargarAlumnosGrupo(this.grupoActivoId);
      } else {
        this.grupoActivoId = null;
      }

      this._sincronizarEstadoGlobal();
      this.renderSelectorTopBar();
    },

    _sincronizarEstadoGlobal() {
      const state = this._ctx?.state;
      if (!state) return;
      state.grupos = this.grupos;
      state.grupoActivoId = this.grupoActivoId;
      state.grupoActivo = this.grupos.find((g) => Number(g.id) === Number(this.grupoActivoId)) || null;
      state.alumnos = this.grupoActivoId ? this.alumnosPorGrupo[this.grupoActivoId] || [] : [];
      state.guiasActivasIds = this.getGuiasActivas().map((g) => g.id);

      if (this.grupoActivoId) {
        localStorage.setItem('didactia_grupo_activo', String(this.grupoActivoId));
      }

      window.dispatchEvent(
        new CustomEvent('didactia:grupo-cambiado', {
          detail: {
            grupo: state.grupoActivo,
            alumnos: state.alumnos
          }
        })
      );
    },

    // ========================================================================
    // MI ACERVO DIDÁCTICO (SIDEBAR X/3 PDFs ACTIVOS)
    // ========================================================================
    _normalizarGuiasActivas(guias) {
      let conteoActivos = 0;
      guias.forEach((g) => {
        if (typeof g.activo_en_sesion !== 'boolean') {
          g.activo_en_sesion = conteoActivos < MAX_PDFS_ACTIVOS;
        }
        if (g.activo_en_sesion) {
          if (conteoActivos >= MAX_PDFS_ACTIVOS) {
            g.activo_en_sesion = false;
          } else {
            conteoActivos += 1;
          }
        }
        if (!g.categoria) g.categoria = 'normativa_sep';
        if (!g.rol_curricular) {
          g.rol_curricular = CATEGORIAS_ACERVO[g.categoria]?.rolDefault || 'marco_nacional';
        }
      });
    },

    getGuiasActivas() {
      const guias = this._ctx?.state?.guias || [];
      return guias.filter((g) => g.activo_en_sesion === true).slice(0, MAX_PDFS_ACTIVOS);
    },

    _mountAcervoControles() {
      const slot = document.getElementById('acervoControlesSlot');
      if (!slot) return;

      const html = `
        <div class="px-1 mb-2">
          <div class="d-flex gap-1 align-items-center">
            <select id="selectCategoriaAcervo" class="form-select form-select-sm rounded-pill py-1" style="font-size:0.74rem;font-weight:600;" aria-label="Categoría del PDF para Mi Acervo">
              <option value="normativa_sep">Marco SEP / Plan Sintético</option>
              <option value="programa_analitico">Codiseño / Prog. Analítico</option>
              <option value="lista_alumnos">Diagnóstico Grupal PDF</option>
              <option value="formato_ficha">Referencia de Fichas</option>
            </select>
          </div>
        </div>
      `;
      slot.innerHTML = sanitize(html);

      const sel = document.getElementById('selectCategoriaAcervo');
      sel?.addEventListener('change', () => {
        this._acervoCategoriaSeleccionada = sel.value;
      });
    },

    _interceptGuiaUpload() {
      document.addEventListener(
        'change',
        async (e) => {
          const inputGuia = e.target && e.target.id === 'inputGuiaFile' ? e.target : null;
          if (!inputGuia) return;
          const file = inputGuia.files && inputGuia.files[0];
          if (!file) return;

          e.stopPropagation();
          e.stopImmediatePropagation();

          const cat = this._acervoCategoriaSeleccionada || 'normativa_sep';
          const rolCurricular = CATEGORIAS_ACERVO[cat]?.rolDefault || 'marco_nacional';
          const activosActuales = this.getGuiasActivas().length;
          const activarAlSubir = activosActuales < MAX_PDFS_ACTIVOS;

          this._ctx.mostrarToast('Subiendo PDF a Mi Acervo Didáctico...', 'dark');

          try {
            const formData = new FormData();
            formData.append('archivo', file);
            formData.append('categoria', cat);
            formData.append('rol_curricular', rolCurricular);
            formData.append('ciclo_vigencia', this._acervoCicloVigencia);
            formData.append('activo_en_sesion', String(activarAlSubir));

            const res = await this._ctx.apiFetch('/guias/subir', {
              method: 'POST',
              body: formData
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              throw new Error(data.message || data.error || 'No se pudo subir el PDF al acervo.');
            }

            const nuevaGuia = data.guia || {
              id: Date.now(),
              nombre: file.name.replace(/\.pdf$/i, ''),
              categoria: cat,
              rol_curricular: rolCurricular,
              activo_en_sesion: activarAlSubir
            };
            if (typeof nuevaGuia.activo_en_sesion !== 'boolean') {
              nuevaGuia.activo_en_sesion = activarAlSubir;
            }
            nuevaGuia.categoria = nuevaGuia.categoria || cat;
            nuevaGuia.rol_curricular = nuevaGuia.rol_curricular || rolCurricular;

            this._ctx.state.guias.unshift(nuevaGuia);
            this._normalizarGuiasActivas(this._ctx.state.guias);
            this._sincronizarEstadoGlobal();
            this.renderAcervoSidebar();

            const avisoExtra = activarAlSubir
              ? `Activo en sesión (${this.getGuiasActivas().length}/${MAX_PDFS_ACTIVOS}).`
              : `Guardado en acervo (ya tienes ${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS} activos).`;
            this._ctx.mostrarToast(`"${nuevaGuia.nombre}" agregado. ${avisoExtra}`, 'success');
          } catch (err) {
            this._ctx.mostrarToast(err.message, 'danger');
          } finally {
            inputGuia.value = '';
          }
        },
        true
      );
    },

    renderAcervoSidebar() {
      const guias = this._ctx?.state?.guias || [];
      const activos = this.getGuiasActivas().length;

      const badge = document.getElementById('acervoContadorBadge');
      if (badge) {
        badge.textContent = `${activos}/${MAX_PDFS_ACTIVOS}`;
        badge.classList.toggle('lleno', activos >= MAX_PDFS_ACTIVOS);
      }

      const contenedor = document.getElementById('listaGuias');
      if (!contenedor) return;

      if (guias.length === 0) {
        contenedor.innerHTML = sanitize(
          `<div class="text-muted small fst-italic px-1">Sube tus PDFs SEP o Programa Analítico (máx. 3/${MAX_PDFS_ACTIVOS} activos por sesión).</div>`
        );
        return;
      }

      const itemsHtml = guias
        .map((g) => {
          const activo = g.activo_en_sesion === true;
          const catInfo = CATEGORIAS_ACERVO[g.categoria] || CATEGORIAS_ACERVO.normativa_sep;
          const esCodiseno = g.rol_curricular === 'codiseno_escuela' || g.categoria === 'programa_analitico';
          const tagCls = esCodiseno ? 'codiseno' : 'nacional';
          const tagTxt = catInfo.label;

          return `
            <div class="acervo-item ${activo ? 'activo-sesion' : ''}" data-guia-id="${Number(g.id)}">
              <i class="bi bi-file-earmark-pdf-fill ico-pdf"></i>
              <div class="acervo-info" title="${escapeText(g.nombre)}">
                <span class="acervo-nombre">${escapeText(g.nombre)}</span>
                <div class="acervo-tags">
                  <span class="acervo-tag ${tagCls}">${escapeText(tagTxt)}</span>
                  ${g.ciclo_vigencia ? `<span class="acervo-tag">${escapeText(g.ciclo_vigencia)}</span>` : ''}
                </div>
              </div>
              <div class="form-check form-switch acervo-switch m-0" title="${activo ? 'Activo en el chat con Profe Vero' : 'Activar PDF en esta sesión'}">
                <input
                  class="form-check-input toggle-guia-activa"
                  type="checkbox"
                  role="switch"
                  data-guia-id="${Number(g.id)}"
                  aria-label="Activar ${escapeText(g.nombre)} en sesión"
                  ${activo ? 'checked' : ''}
                >
              </div>
            </div>
          `;
        })
        .join('');

      contenedor.innerHTML = sanitize(itemsHtml);

      contenedor.querySelectorAll('.toggle-guia-activa').forEach((chk) => {
        chk.addEventListener('change', async () => {
          const id = Number(chk.getAttribute('data-guia-id'));
          const guia = guias.find((item) => Number(item.id) === id);
          if (!guia) return;

          if (chk.checked) {
            const totalActivos = this.getGuiasActivas().length;
            if (totalActivos >= MAX_PDFS_ACTIVOS) {
              chk.checked = false;
              this._ctx.mostrarToast(
                `Tope alcanzado (${MAX_PDFS_ACTIVOS}/${MAX_PDFS_ACTIVOS} PDFs activos). Desactiva uno para activar "${guia.nombre}".`,
                'warning'
              );
              return;
            }
            guia.activo_en_sesion = true;
          } else {
            guia.activo_en_sesion = false;
          }

          this._sincronizarEstadoGlobal();
          this.renderAcervoSidebar();
          await this._persistirEstadoGuia(guia.id, guia.activo_en_sesion);
        });
      });
    },

    async _persistirEstadoGuia(guiaId, activoEnSesion) {
      try {
        const res = await this._ctx.apiFetch(`/guias/${guiaId}`, {
          method: 'PATCH',
          body: JSON.stringify({ activo_en_sesion: activoEnSesion })
        });
        if (res.status === 404) {
          await this._ctx.apiFetch(`/guias/${guiaId}/activo`, {
            method: 'PATCH',
            body: JSON.stringify({ activo_en_sesion: activoEnSesion })
          });
        }
      } catch {
        // Estado local se conserva para la sesión activa
      }
    },

    // ========================================================================
    // SELECTOR RÁPIDO DE GRUPOS EN BARRA SUPERIOR (ESCRITORIO Y MÓVIL)
    // ========================================================================
    async cargarGruposRemotos() {
      const cacheKey = `didactia_grupos_cache_${this._ctx?.state?.usuario?.id || 'anon'}`;
      try {
        const res = await this._ctx.apiFetch('/grupos');
        if (res.ok) {
          const data = await res.json();
          this.grupos = Array.isArray(data) ? data : data.grupos || [];
          localStorage.setItem(cacheKey, JSON.stringify(this.grupos));
          return;
        }
      } catch {
        // Fallback a caché local si endpoint aún no responde
      }
      try {
        this.grupos = JSON.parse(localStorage.getItem(cacheKey) || '[]');
      } catch {
        this.grupos = [];
      }
    },

    async cargarAlumnosGrupo(grupoId) {
      if (!grupoId) return [];
      const cacheKey = `didactia_alumnos_cache_${grupoId}`;
      try {
        let res = await this._ctx.apiFetch(`/grupos/${grupoId}/alumnos`);
        if (res.status === 404) {
          res = await this._ctx.apiFetch(`/alumnos?grupo_id=${grupoId}`);
        }
        if (res.ok) {
          const data = await res.json();
          const lista = Array.isArray(data) ? data : data.alumnos || [];
          this.alumnosPorGrupo[grupoId] = lista;
          localStorage.setItem(cacheKey, JSON.stringify(lista));
          return lista;
        }
      } catch {
        // Fallback caché local
      }
      try {
        this.alumnosPorGrupo[grupoId] = JSON.parse(localStorage.getItem(cacheKey) || '[]');
      } catch {
        this.alumnosPorGrupo[grupoId] = [];
      }
      return this.alumnosPorGrupo[grupoId];
    },

    renderSelectorTopBar() {
      const slotDesktop = document.getElementById('grupoTopBarDesktopSlot');
      const slotMovil = document.getElementById('grupoTopBarMovilSlot');

      const grupoActual = this.grupos.find((g) => Number(g.id) === Number(this.grupoActivoId)) || null;
      const totalAlumnos = this.grupoActivoId ? (this.alumnosPorGrupo[this.grupoActivoId] || []).length : 0;

      const dotColor =
        grupoActual?.nivel_educativo === 'Preescolar'
          ? '#E86A33'
          : grupoActual?.nivel_educativo === 'Secundaria'
            ? '#6EC1EC'
            : '#76B82A';

      const optionsHtml =
        this.grupos.length === 0
          ? `<option value="">+ Configura tu grupo</option>`
          : this.grupos
              .map((g) => {
                const asig = g.asignatura ? ` · ${g.asignatura}` : '';
                const label = `${g.nivel_educativo} ${g.grado} "${g.nombre_grupo}" (${g.fase_nem})${asig}`;
                const sel = Number(g.id) === Number(this.grupoActivoId) ? 'selected' : '';
                return `<option value="${Number(g.id)}" ${sel}>${escapeText(label)}</option>`;
              })
              .join('');

      if (slotDesktop) {
        const htmlDesktop = `
          <div class="grupo-selector-bar" id="selectorGrupoTopWrap">
            <span class="nivel-dot" style="background:${dotColor};"></span>
            <select id="selectGrupoRapidoDesktop" aria-label="Seleccionar grupo activo">
              ${optionsHtml}
            </select>
            <button type="button" class="btn-alumnos-top" id="btnAbrirPanelAlumnosDesktop" title="Gestionar grupos, alumnos reales y diagnóstico">
              <i class="bi bi-people-fill"></i>
              <span>${this.grupos.length === 0 ? 'Crear grupo' : `Alumnos (${totalAlumnos})`}</span>
            </button>
          </div>
        `;
        slotDesktop.innerHTML = sanitize(htmlDesktop);
        this._bindTopBarEvents(slotDesktop, 'Desktop');
      }

      if (slotMovil) {
        const htmlMovil = `
          <div class="d-flex align-items-center gap-1">
            <select id="selectGrupoRapidoMovil" class="form-select form-select-sm rounded-pill fw-bold border-0 shadow-sm py-1" style="font-size:0.78rem;max-width:175px;" aria-label="Grupo activo">
              ${optionsHtml}
            </select>
            <button type="button" class="btn-alumnos-top py-1 px-2" id="btnAbrirPanelAlumnosMovil" aria-label="Gestionar alumnos">
              <i class="bi bi-people-fill"></i><span>${totalAlumnos}</span>
            </button>
          </div>
        `;
        slotMovil.innerHTML = sanitize(htmlMovil);
        this._bindTopBarEvents(slotMovil, 'Movil');
      }
    },

    _bindTopBarEvents(container, suffix) {
      const sel = container.querySelector(`#selectGrupoRapido${suffix}`);
      const btn = container.querySelector(`#btnAbrirPanelAlumnos${suffix}`);

      if (sel) {
        sel.addEventListener('change', async () => {
          if (!sel.value) {
            this.abrirModal('grupos');
            return;
          }
          this.grupoActivoId = Number(sel.value);
          await this.cargarAlumnosGrupo(this.grupoActivoId);
          this._sincronizarEstadoGlobal();
          this.renderSelectorTopBar();
          const g = this._ctx?.state?.grupoActivo;
          if (g) {
            this._ctx.mostrarToast(`Grupo activo: ${g.nivel_educativo} ${g.grado} "${g.nombre_grupo}" (${g.fase_nem})`, 'dark');
          }
        });
      }

      if (btn) {
        btn.addEventListener('click', () => {
          this.abrirModal(this.grupos.length === 0 ? 'grupos' : 'alumnos');
        });
      }
    },

    // ========================================================================
    // MODAL DE GESTIÓN DE GRUPOS MULTINIVEL + ALUMNOS REALES Y DIAGNÓSTICO
    // ========================================================================
    _mountModal() {
      if (document.getElementById('modalGruposAlumnos')) return;
      const root = document.getElementById('didactiaModalsRoot') || document.body;
      const wrap = document.createElement('div');

      const html = `
        <div class="modal fade modal-vp" id="modalGruposAlumnos" tabindex="-1" aria-labelledby="tituloModalGrupos" aria-hidden="true">
          <div class="modal-dialog modal-xl modal-dialog-scrollable modal-dialog-centered">
            <div class="modal-content">
              <div class="modal-header">
                <div>
                  <span class="badge rounded-pill mb-1" style="background:#e8f4e0;color:#3e6d0f;">NEM · FASES 2 A 6</span>
                  <h2 class="modal-title" id="tituloModalGrupos">Mis Grupos y Lista de Alumnos</h2>
                  <p class="sub">Registra tus grupos multinivel y nombres reales con observaciones diagnósticas para personalizar actividades y fichas.</p>
                </div>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cerrar"></button>
              </div>
              <div class="modal-body">
                <div class="d-flex gap-2 mb-3 border-bottom pb-2" role="tablist">
                  <button type="button" class="btn-entregable-tab activo" id="tabModalAlumnos" data-ga-tab="alumnos">
                    <i class="bi bi-person-lines-fill"></i> Alumnos y Diagnóstico
                  </button>
                  <button type="button" class="btn-entregable-tab" id="tabModalGrupos" data-ga-tab="grupos">
                    <i class="bi bi-collection-fill"></i> Mis Grupos (Preescolar / Primaria / Secundaria)
                  </button>
                </div>

                <div id="vistaModalAlumnos"></div>
                <div id="vistaModalGrupos" class="d-none"></div>
              </div>
              <div class="modal-footer">
                <span class="small text-muted">
                  <i class="bi bi-shield-lock-fill text-success me-1"></i>
                  Datos protegidos y aislados exclusivamente para tu cuenta docente.
                </span>
                <button type="button" class="btn-pill btn-verde" data-bs-dismiss="modal">Listo</button>
              </div>
            </div>
          </div>
        </div>
      `;

      wrap.innerHTML = sanitize(html);
      this._modalEl = wrap.firstElementChild;
      root.appendChild(this._modalEl);

      this._modalEl.querySelectorAll('[data-ga-tab]').forEach((tabBtn) => {
        tabBtn.addEventListener('click', () => {
          this._cambiarTabModal(tabBtn.getAttribute('data-ga-tab'));
        });
      });
    },

    abrirModal(tab = 'alumnos') {
      this._mountModal();
      this._cambiarTabModal(this.grupos.length === 0 ? 'grupos' : tab);
      const modal = bootstrap.Modal.getOrCreateInstance(this._modalEl);
      modal.show();
    },

    _cambiarTabModal(tab) {
      const esAlumnos = tab === 'alumnos';
      document.getElementById('tabModalAlumnos')?.classList.toggle('activo', esAlumnos);
      document.getElementById('tabModalGrupos')?.classList.toggle('activo', !esAlumnos);
      document.getElementById('vistaModalAlumnos')?.classList.toggle('d-none', !esAlumnos);
      document.getElementById('vistaModalGrupos')?.classList.toggle('d-none', esAlumnos);

      if (esAlumnos) {
        this._renderVistaAlumnos();
      } else {
        this._renderVistaGrupos();
      }
    },

    _renderVistaGrupos(grupoEditar = null) {
      const cont = document.getElementById('vistaModalGrupos');
      if (!cont) return;

      const nivelInicial = grupoEditar?.nivel_educativo || 'Primaria';
      const gradoInicial = grupoEditar?.grado || '1°';
      const faseInicial = grupoEditar?.fase_nem || calcularFaseNEM(nivelInicial, gradoInicial);
      const opcionesGrado = gradosPorNivel(nivelInicial)
        .map((gr) => `<option value="${gr}" ${gr === gradoInicial ? 'selected' : ''}>${gr}</option>`)
        .join('');

      const listaGruposHtml =
        this.grupos.length === 0
          ? `<div class="p-4 text-center bg-white rounded-4 border">
               <i class="bi bi-mortarboard fs-2" style="color:var(--terracota);"></i>
               <p class="fw-bold mb-1 mt-2">Aún no tienes grupos registrados</p>
               <p class="small text-muted mb-0">Crea tu primer grupo de Preescolar, Primaria o Secundaria en el formulario.</p>
             </div>`
          : this.grupos
              .map((g) => {
                const activo = Number(g.id) === Number(this.grupoActivoId);
                const cant = (this.alumnosPorGrupo[g.id] || []).length;
                return `
                  <div class="p-3 bg-white rounded-4 border mb-2 d-flex align-items-center justify-content-between gap-2 flex-wrap ${activo ? 'border-success border-2' : ''}">
                    <div>
                      <div class="d-flex align-items-center gap-2 flex-wrap">
                        <span class="fw-bold">${escapeText(g.nivel_educativo)} ${escapeText(g.grado)} "${escapeText(g.nombre_grupo)}"</span>
                        <span class="badge rounded-pill" style="background:#efe8da;color:#37414a;">${escapeText(g.fase_nem)}</span>
                        ${g.asignatura ? `<span class="badge bg-info-subtle text-dark rounded-pill">${escapeText(g.asignatura)}</span>` : ''}
                        ${activo ? `<span class="badge bg-success rounded-pill">Activo</span>` : ''}
                      </div>
                      <div class="small text-muted mt-1">
                        ${cant} alumno(s) · ${g.notas_contexto ? escapeText(g.notas_contexto) : 'Sin notas de contexto'}
                      </div>
                    </div>
                    <div class="d-flex gap-1">
                      ${
                        !activo
                          ? `<button type="button" class="mini-btn" data-grupo-activar="${Number(g.id)}">Usar grupo</button>`
                          : `<button type="button" class="mini-btn" data-grupo-ver-alumnos="${Number(g.id)}">Ver alumnos</button>`
                      }
                      <button type="button" class="mini-btn" data-grupo-editar="${Number(g.id)}" title="Editar grupo"><i class="bi bi-pencil"></i></button>
                      <button type="button" class="mini-btn text-danger" data-grupo-eliminar="${Number(g.id)}" title="Eliminar grupo"><i class="bi bi-trash"></i></button>
                    </div>
                  </div>
                `;
              })
              .join('');

      const html = `
        <div class="row g-3">
          <div class="col-lg-5">
            <form id="formGuardarGrupo" class="p-3 bg-white rounded-4 border">
              <h3 class="h6 fw-bold mb-3">
                ${grupoEditar ? `Editar grupo "${escapeText(grupoEditar.nombre_grupo)}"` : 'Nuevo Grupo Docente'}
              </h3>
              <input type="hidden" id="grupoEditId" value="${grupoEditar ? Number(grupoEditar.id) : ''}">

              <div class="row g-2 mb-2">
                <div class="col-7">
                  <label class="form-label small fw-bold mb-1" for="inputNivelGrupo">Nivel Educativo</label>
                  <select id="inputNivelGrupo" class="form-select rounded-3" required>
                    <option value="Preescolar" ${nivelInicial === 'Preescolar' ? 'selected' : ''}>Preescolar</option>
                    <option value="Primaria" ${nivelInicial === 'Primaria' ? 'selected' : ''}>Primaria</option>
                    <option value="Secundaria" ${nivelInicial === 'Secundaria' ? 'selected' : ''}>Secundaria</option>
                  </select>
                </div>
                <div class="col-5">
                  <label class="form-label small fw-bold mb-1" for="inputGradoGrupo">Grado</label>
                  <select id="inputGradoGrupo" class="form-select rounded-3" required>
                    ${opcionesGrado}
                  </select>
                </div>
              </div>

              <div class="row g-2 mb-2">
                <div class="col-7">
                  <label class="form-label small fw-bold mb-1" for="inputNombreGrupo">Grupo / Identificador</label>
                  <input type="text" id="inputNombreGrupo" class="form-control rounded-3" placeholder="Ej. A, 2°B, Matutino" value="${escapeText(grupoEditar?.nombre_grupo || '')}" maxlength="60" required>
                </div>
                <div class="col-5">
                  <label class="form-label small fw-bold mb-1" for="inputFaseGrupo">Fase NEM</label>
                  <input type="text" id="inputFaseGrupo" class="form-control rounded-3 bg-light fw-bold" value="${escapeText(faseInicial)}" readonly>
                </div>
              </div>

              <div class="mb-2" id="wrapAsignaturaGrupo">
                <label class="form-label small fw-bold mb-1" for="inputAsignaturaGrupo">
                  Asignatura / Disciplina <span class="text-muted fw-normal">(clave en Secundaria)</span>
                </label>
                <input type="text" id="inputAsignaturaGrupo" class="form-control rounded-3" placeholder="Ej. Español, Matemáticas, Ciencias..." value="${escapeText(grupoEditar?.asignatura || '')}" maxlength="80">
              </div>

              <div class="mb-3">
                <label class="form-label small fw-bold mb-1" for="inputContextoGrupo">Contexto Escolar / Aula</label>
                <textarea id="inputContextoGrupo" class="form-control rounded-3" rows="2" placeholder="Ej. Aula multigrado, ritmo kinestésico, acceso limitado a internet..." maxlength="500">${escapeText(grupoEditar?.notas_contexto || '')}</textarea>
              </div>

              <div class="d-flex gap-2">
                <button type="submit" class="btn-pill btn-terracota py-2 px-3 flex-grow-1">
                  <i class="bi bi-check2-circle"></i>
                  <span>${grupoEditar ? 'Guardar cambios' : 'Crear y activar grupo'}</span>
                </button>
                ${
                  grupoEditar
                    ? `<button type="button" class="btn-pill btn-contorno py-2 px-3" id="btnCancelarEdicionGrupo">Cancelar</button>`
                    : ''
                }
              </div>
            </form>
          </div>

          <div class="col-lg-7">
            <h3 class="h6 fw-bold mb-2">Grupos registrados (${this.grupos.length})</h3>
            ${listaGruposHtml}
          </div>
        </div>
      `;

      cont.innerHTML = sanitize(html);

      const selNivel = document.getElementById('inputNivelGrupo');
      const selGrado = document.getElementById('inputGradoGrupo');
      const inpFase = document.getElementById('inputFaseGrupo');

      const actualizarFaseYGrados = (mantenerGrado = false) => {
        const niv = selNivel.value;
        const prevGrado = selGrado.value;
        const grados = gradosPorNivel(niv);
        if (!mantenerGrado || !grados.includes(prevGrado)) {
          selGrado.innerHTML = sanitize(grados.map((g) => `<option value="${g}">${g}</option>`).join(''));
          if (grados.includes(prevGrado)) selGrado.value = prevGrado;
        }
        inpFase.value = calcularFaseNEM(niv, selGrado.value);
      };

      selNivel?.addEventListener('change', () => actualizarFaseYGrados(false));
      selGrado?.addEventListener('change', () => {
        inpFase.value = calcularFaseNEM(selNivel.value, selGrado.value);
      });

      document.getElementById('btnCancelarEdicionGrupo')?.addEventListener('click', () => {
        this._renderVistaGrupos(null);
      });

      document.getElementById('formGuardarGrupo')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await this._guardarGrupoDesdeForm();
      });

      cont.querySelectorAll('[data-grupo-activar]').forEach((b) => {
        b.addEventListener('click', async () => {
          this.grupoActivoId = Number(b.getAttribute('data-grupo-activar'));
          await this.cargarAlumnosGrupo(this.grupoActivoId);
          this._sincronizarEstadoGlobal();
          this.renderSelectorTopBar();
          this._renderVistaGrupos();
        });
      });

      cont.querySelectorAll('[data-grupo-ver-alumnos]').forEach((b) => {
        b.addEventListener('click', async () => {
          this.grupoActivoId = Number(b.getAttribute('data-grupo-ver-alumnos'));
          await this.cargarAlumnosGrupo(this.grupoActivoId);
          this._sincronizarEstadoGlobal();
          this.renderSelectorTopBar();
          this._cambiarTabModal('alumnos');
        });
      });

      cont.querySelectorAll('[data-grupo-editar]').forEach((b) => {
        b.addEventListener('click', () => {
          const g = this.grupos.find((x) => Number(x.id) === Number(b.getAttribute('data-grupo-editar')));
          if (g) this._renderVistaGrupos(g);
        });
      });

      cont.querySelectorAll('[data-grupo-eliminar]').forEach((b) => {
        b.addEventListener('click', async () => {
          const id = Number(b.getAttribute('data-grupo-eliminar'));
          await this._eliminarGrupo(id);
        });
      });
    },

    async _guardarGrupoDesdeForm() {
      const editId = document.getElementById('grupoEditId')?.value;
      const payload = {
        nivel_educativo: document.getElementById('inputNivelGrupo').value,
        grado: document.getElementById('inputGradoGrupo').value,
        nombre_grupo: document.getElementById('inputNombreGrupo').value.trim(),
        fase_nem: document.getElementById('inputFaseGrupo').value,
        asignatura: document.getElementById('inputAsignaturaGrupo').value.trim() || null,
        notas_contexto: document.getElementById('inputContextoGrupo').value.trim() || null
      };

      if (!payload.nombre_grupo) return;

      const cacheKey = `didactia_grupos_cache_${this._ctx?.state?.usuario?.id || 'anon'}`;

      try {
        let res;
        if (editId) {
          res = await this._ctx.apiFetch(`/grupos/${Number(editId)}`, {
            method: 'PUT',
            body: JSON.stringify(payload)
          });
          if (res.status === 404 || res.status === 405) {
            res = await this._ctx.apiFetch(`/grupos/${Number(editId)}`, {
              method: 'PATCH',
              body: JSON.stringify(payload)
            });
          }
        } else {
          res = await this._ctx.apiFetch('/grupos', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
        }

        if (res.status === 403) {
          return; // Interceptado automáticamente por checkout-codi.js
        }

        let grupoGuardado;
        if (res.ok) {
          const data = await res.json();
          grupoGuardado = data.grupo || data;
        } else if (res.status === 404) {
          // Respaldo local si el backend de Agente 1 aún no monta /api/grupos
          grupoGuardado = {
            id: editId ? Number(editId) : Date.now(),
            ...payload,
            activo: true
          };
        } else {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.message || err.error || 'No se pudo guardar el grupo.');
        }

        if (editId) {
          this.grupos = this.grupos.map((g) => (Number(g.id) === Number(editId) ? { ...g, ...grupoGuardado } : g));
        } else {
          this.grupos.unshift(grupoGuardado);
          this.grupoActivoId = Number(grupoGuardado.id);
        }

        localStorage.setItem(cacheKey, JSON.stringify(this.grupos));
        this._sincronizarEstadoGlobal();
        this.renderSelectorTopBar();
        this._renderVistaGrupos(null);
        this._ctx.mostrarToast('¡Grupo guardado correctamente!', 'success');
      } catch (err) {
        this._ctx.mostrarToast(err.message, 'danger');
      }
    },

    async _eliminarGrupo(id) {
      try {
        const res = await this._ctx.apiFetch(`/grupos/${id}`, { method: 'DELETE' });
        if (!res.ok && res.status !== 404) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.message || err.error || 'No se pudo eliminar el grupo.');
        }
        this.grupos = this.grupos.filter((g) => Number(g.id) !== Number(id));
        delete this.alumnosPorGrupo[id];

        const cacheKey = `didactia_grupos_cache_${this._ctx?.state?.usuario?.id || 'anon'}`;
        localStorage.setItem(cacheKey, JSON.stringify(this.grupos));

        if (Number(this.grupoActivoId) === Number(id)) {
          this.grupoActivoId = this.grupos[0]?.id ? Number(this.grupos[0].id) : null;
          if (this.grupoActivoId) await this.cargarAlumnosGrupo(this.grupoActivoId);
        }
        this._sincronizarEstadoGlobal();
        this.renderSelectorTopBar();
        this._renderVistaGrupos();
        this._ctx.mostrarToast('Grupo eliminado.', 'dark');
      } catch (err) {
        this._ctx.mostrarToast(err.message, 'danger');
      }
    },

    // ========================================================================
    // VISTA DE ALUMNOS REALES + IMPORTACIÓN (.XLSX, .DOCX, .PDF) + DIAGNÓSTICO
    // ========================================================================
    _renderVistaAlumnos(alumnoEditar = null) {
      const cont = document.getElementById('vistaModalAlumnos');
      if (!cont) return;

      if (!this.grupoActivoId || this.grupos.length === 0) {
        cont.innerHTML = sanitize(`
          <div class="p-4 text-center bg-white rounded-4 border">
            <p class="fw-bold mb-2">Primero selecciona o crea un grupo docente</p>
            <button type="button" class="btn-pill btn-terracota py-2 px-4" id="btnIrCrearGrupoVacio">
              Crear mi primer grupo
            </button>
          </div>
        `);
        document.getElementById('btnIrCrearGrupoVacio')?.addEventListener('click', () => this._cambiarTabModal('grupos'));
        return;
      }

      const grupo = this.grupos.find((g) => Number(g.id) === Number(this.grupoActivoId));
      const alumnos = this.alumnosPorGrupo[this.grupoActivoId] || [];

      const filasHtml =
        alumnos.length === 0
          ? `<div class="p-4 text-center bg-white rounded-4 border">
               <i class="bi bi-people fs-2" style="color:var(--verde);"></i>
               <p class="fw-bold mb-1 mt-2">Sin alumnos cargados en ${escapeText(grupo?.nombre_grupo || 'este grupo')}</p>
               <p class="small text-muted mb-0">Agrega nombres reales manualmente, pega tu lista completa o importa un archivo .xlsx, .docx o .pdf.</p>
             </div>`
          : alumnos
              .map(
                (a, idx) => `
                  <div class="p-2 px-3 bg-white rounded-3 border mb-2 d-flex align-items-start justify-content-between gap-2">
                    <div class="min-w-0 flex-grow-1">
                      <div class="fw-bold small">
                        <span class="text-muted me-1">${idx + 1}.</span>${escapeText(a.nombre_completo)}
                      </div>
                      <div class="small ${a.observaciones_diagnostico ? 'text-dark' : 'text-muted fst-italic'} mt-1">
                        ${
                          a.observaciones_diagnostico
                            ? `<i class="bi bi-clipboard2-pulse text-danger me-1"></i>${escapeText(a.observaciones_diagnostico)}`
                            : 'Sin observaciones diagnósticas particulares'
                        }
                      </div>
                    </div>
                    <div class="d-flex gap-1 flex-shrink-0">
                      <button type="button" class="mini-btn" data-alumno-editar="${Number(a.id)}" title="Editar alumno"><i class="bi bi-pencil"></i></button>
                      <button type="button" class="mini-btn text-danger" data-alumno-eliminar="${Number(a.id)}" title="Eliminar alumno"><i class="bi bi-trash"></i></button>
                    </div>
                  </div>
                `
              )
              .join('');

      const html = `
        <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3 p-2 px-3 rounded-4" style="background:#fff;border:1px solid var(--linea);">
          <div>
            <span class="small text-muted">Grupo seleccionado:</span>
            <strong class="ms-1">${escapeText(grupo?.nivel_educativo)} ${escapeText(grupo?.grado)} "${escapeText(grupo?.nombre_grupo)}" (${escapeText(grupo?.fase_nem)})</strong>
          </div>
          <div class="d-flex gap-2 align-items-center">
            <input type="file" id="inputImportarAlumnosFile" accept=".xlsx,.docx,.pdf,.csv" hidden>
            <button type="button" class="mini-btn" id="btnSubirArchivoAlumnos">
              <i class="bi bi-file-earmark-arrow-up me-1"></i>Importar (.xlsx / .docx / .pdf)
            </button>
            <button type="button" class="mini-btn" id="btnTogglePegadoLote">
              <i class="bi bi-list-check me-1"></i>Pegar lista rápida
            </button>
          </div>
        </div>

        <div id="panelPegadoLote" class="p-3 bg-white rounded-4 border mb-3 d-none">
          <label class="form-label small fw-bold mb-1" for="textareaPegadoAlumnos">
            Pega un alumno por línea (Nombres y apellidos reales · opcionalmente separa observación con "|")
          </label>
          <textarea id="textareaPegadoAlumnos" class="form-control rounded-3 mb-2" rows="4" placeholder="Ejemplo:\nHernández López Sofía Valentina | Requiere apoyo en lectoescritura\nMartínez Ruiz Mateo Alejandro\nGómez Pérez Camila | Ritmo visual y participativa"></textarea>
          <div class="d-flex justify-content-end gap-2">
            <button type="button" class="mini-btn" id="btnCerrarLote">Cancelar</button>
            <button type="button" class="btn-pill btn-verde py-1 px-3 small" id="btnProcesarLoteAlumnos">Guardar lista en el grupo</button>
          </div>
        </div>

        <div class="row g-3">
          <div class="col-lg-5">
            <form id="formGuardarAlumno" class="p-3 bg-white rounded-4 border">
              <h3 class="h6 fw-bold mb-2">
                ${alumnoEditar ? 'Editar Alumno y Diagnóstico' : 'Agregar Alumno Real'}
              </h3>
              <input type="hidden" id="alumnoEditId" value="${alumnoEditar ? Number(alumnoEditar.id) : ''}">

              <div class="mb-2">
                <label class="form-label small fw-bold mb-1" for="inputNombreAlumno">Nombre completo real (sin alias)</label>
                <input type="text" id="inputNombreAlumno" class="form-control rounded-3" placeholder="Ej. García Morales Santiago" value="${escapeText(alumnoEditar?.nombre_completo || '')}" maxlength="140" required>
              </div>

              <div class="mb-2">
                <label class="form-label small fw-bold mb-1" for="inputObsAlumno">Observaciones diagnósticas / BAP</label>
                <textarea id="inputObsAlumno" class="form-control rounded-3" rows="3" placeholder="Ej. Requiere apoyo en conteo, TDAH con ajustes razonables, rezago lector..." maxlength="600">${escapeText(alumnoEditar?.observaciones_diagnostico || '')}</textarea>
              </div>

              <div class="d-flex flex-wrap gap-1 mb-3">
                <button type="button" class="mini-btn tag-obs-rapida" data-obs="Requiere apoyo en lectoescritura">+ Lectoescritura</button>
                <button type="button" class="mini-btn tag-obs-rapida" data-obs="Requiere apoyo en pensamiento matemático">+ Matemáticas</button>
                <button type="button" class="mini-btn tag-obs-rapida" data-obs="Ajustes razonables / BAP">+ BAP</button>
              </div>

              <div class="d-flex gap-2">
                <button type="submit" class="btn-pill btn-terracota py-2 px-3 flex-grow-1">
                  <i class="bi bi-person-plus-fill"></i>
                  <span>${alumnoEditar ? 'Actualizar alumno' : 'Agregar a la lista'}</span>
                </button>
                ${
                  alumnoEditar
                    ? `<button type="button" class="btn-pill btn-contorno py-2 px-3" id="btnCancelarEdicionAlumno">Cancelar</button>`
                    : ''
                }
              </div>
            </form>
          </div>

          <div class="col-lg-7">
            <div class="d-flex align-items-center justify-content-between mb-2">
              <h3 class="h6 fw-bold m-0">Lista nominal y diagnóstico (${alumnos.length})</h3>
            </div>
            <div style="max-height:380px;overflow-y:auto;padding-right:4px;">
              ${filasHtml}
            </div>
          </div>
        </div>
      `;

      cont.innerHTML = sanitize(html);

      // Etiquetas rápidas de observación diagnóstica
      cont.querySelectorAll('.tag-obs-rapida').forEach((b) => {
        b.addEventListener('click', () => {
          const ta = document.getElementById('inputObsAlumno');
          if (!ta) return;
          const txt = b.getAttribute('data-obs');
          ta.value = ta.value.trim() ? `${ta.value.trim()}. ${txt}` : txt;
          ta.focus();
        });
      });

      document.getElementById('btnCancelarEdicionAlumno')?.addEventListener('click', () => {
        this._renderVistaAlumnos(null);
      });

      document.getElementById('formGuardarAlumno')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await this._guardarAlumnoIndividual();
      });

      // Pegado en lote
      const panelLote = document.getElementById('panelPegadoLote');
      document.getElementById('btnTogglePegadoLote')?.addEventListener('click', () => {
        panelLote?.classList.toggle('d-none');
      });
      document.getElementById('btnCerrarLote')?.addEventListener('click', () => {
        panelLote?.classList.add('d-none');
      });
      document.getElementById('btnProcesarLoteAlumnos')?.addEventListener('click', async () => {
        await this._procesarLoteTexto();
      });

      // Importar archivo (.xlsx, .docx, .pdf, .csv)
      const inpFile = document.getElementById('inputImportarAlumnosFile');
      document.getElementById('btnSubirArchivoAlumnos')?.addEventListener('click', () => inpFile?.click());
      inpFile?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (file) await this._importarArchivoAlumnos(file);
        inpFile.value = '';
      });

      // Editar / eliminar alumno
      cont.querySelectorAll('[data-alumno-editar]').forEach((b) => {
        b.addEventListener('click', () => {
          const id = Number(b.getAttribute('data-alumno-editar'));
          const al = alumnos.find((x) => Number(x.id) === id);
          if (al) this._renderVistaAlumnos(al);
        });
      });

      cont.querySelectorAll('[data-alumno-eliminar]').forEach((b) => {
        b.addEventListener('click', async () => {
          const id = Number(b.getAttribute('data-alumno-eliminar'));
          await this._eliminarAlumno(id);
        });
      });
    },

    async _guardarAlumnoIndividual() {
      const editId = document.getElementById('alumnoEditId')?.value;
      const nombre_completo = document.getElementById('inputNombreAlumno')?.value.trim();
      const observaciones_diagnostico = document.getElementById('inputObsAlumno')?.value.trim() || '';
      if (!nombre_completo || !this.grupoActivoId) return;

      const grupoId = this.grupoActivoId;
      const cacheKey = `didactia_alumnos_cache_${grupoId}`;
      const lista = this.alumnosPorGrupo[grupoId] || [];

      try {
        let alumnoGuardado;
        if (editId) {
          let res = await this._ctx.apiFetch(`/alumnos/${Number(editId)}`, {
            method: 'PUT',
            body: JSON.stringify({ nombre_completo, observaciones_diagnostico })
          });
          if (res.status === 404 || res.status === 405) {
            res = await this._ctx.apiFetch(`/alumnos/${Number(editId)}`, {
              method: 'PATCH',
              body: JSON.stringify({ nombre_completo, observaciones_diagnostico })
            });
          }
          if (res.ok) {
            const data = await res.json();
            alumnoGuardado = data.alumno || data;
          } else if (res.status === 404) {
            alumnoGuardado = { id: Number(editId), grupo_id: grupoId, nombre_completo, observaciones_diagnostico };
          } else {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.message || err.error || 'Error actualizando alumno.');
          }
          this.alumnosPorGrupo[grupoId] = lista.map((a) =>
            Number(a.id) === Number(editId) ? { ...a, ...alumnoGuardado } : a
          );
        } else {
          let res = await this._ctx.apiFetch(`/grupos/${grupoId}/alumnos`, {
            method: 'POST',
            body: JSON.stringify({ nombre_completo, observaciones_diagnostico })
          });
          if (res.status === 404) {
            res = await this._ctx.apiFetch('/alumnos', {
              method: 'POST',
              body: JSON.stringify({ grupo_id: grupoId, nombre_completo, observaciones_diagnostico })
            });
          }
          if (res.ok) {
            const data = await res.json();
            alumnoGuardado = data.alumno || data;
          } else if (res.status === 404) {
            alumnoGuardado = { id: Date.now(), grupo_id: grupoId, nombre_completo, observaciones_diagnostico };
          } else {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.message || err.error || 'Error registrando alumno.');
          }
          this.alumnosPorGrupo[grupoId] = [...lista, alumnoGuardado];
        }

        localStorage.setItem(cacheKey, JSON.stringify(this.alumnosPorGrupo[grupoId]));
        this._sincronizarEstadoGlobal();
        this.renderSelectorTopBar();
        this._renderVistaAlumnos(null);
      } catch (err) {
        this._ctx.mostrarToast(err.message, 'danger');
      }
    },

    async _procesarLoteTexto() {
      const raw = document.getElementById('textareaPegadoAlumnos')?.value || '';
      const lineas = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      if (lineas.length === 0 || !this.grupoActivoId) return;

      const nuevos = lineas.map((linea, idx) => {
        const [nombrePart, ...obsParts] = linea.split('|');
        return {
          nombre_completo: nombrePart.replace(/^\d+[\.\)\-\s]+/, '').trim(),
          observaciones_diagnostico: obsParts.join('|').trim(),
          _tempId: Date.now() + idx
        };
      }).filter((a) => a.nombre_completo.length >= 2);

      if (nuevos.length === 0) return;

      const grupoId = this.grupoActivoId;
      const cacheKey = `didactia_alumnos_cache_${grupoId}`;

      try {
        const res = await this._ctx.apiFetch(`/grupos/${grupoId}/alumnos`, {
          method: 'POST',
          body: JSON.stringify({ alumnos: nuevos })
        });
        if (res.ok) {
          const data = await res.json();
          const insertados = Array.isArray(data.alumnos) ? data.alumnos : [];
          if (insertados.length > 0) {
            this.alumnosPorGrupo[grupoId] = [...(this.alumnosPorGrupo[grupoId] || []), ...insertados];
          } else {
            await this.cargarAlumnosGrupo(grupoId);
          }
        } else {
          // Respaldo local o individual
          const locales = nuevos.map((n) => ({
            id: n._tempId,
            grupo_id: grupoId,
            nombre_completo: n.nombre_completo,
            observaciones_diagnostico: n.observaciones_diagnostico
          }));
          this.alumnosPorGrupo[grupoId] = [...(this.alumnosPorGrupo[grupoId] || []), ...locales];
        }

        localStorage.setItem(cacheKey, JSON.stringify(this.alumnosPorGrupo[grupoId]));
        this._sincronizarEstadoGlobal();
        this.renderSelectorTopBar();
        this._renderVistaAlumnos(null);
        this._ctx.mostrarToast(`${nuevos.length} alumnos agregados al grupo.`, 'success');
      } catch (err) {
        this._ctx.mostrarToast(err.message, 'danger');
      }
    },

    async _importarArchivoAlumnos(file) {
      if (!this.grupoActivoId) return;
      const grupoId = this.grupoActivoId;
      const cacheKey = `didactia_alumnos_cache_${grupoId}`;

      this._ctx.mostrarToast(`Importando alumnos desde "${file.name}"...`, 'dark');

      try {
        const formData = new FormData();
        formData.append('archivo', file);
        formData.append('grupo_id', String(grupoId));

        let res = await this._ctx.apiFetch(`/grupos/${grupoId}/alumnos/importar`, {
          method: 'POST',
          body: formData
        });
        if (res.status === 404) {
          res = await this._ctx.apiFetch('/alumnos/importar', {
            method: 'POST',
            body: formData
          });
        }

        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.alumnos)) {
            this.alumnosPorGrupo[grupoId] = data.alumnos;
          } else {
            await this.cargarAlumnosGrupo(grupoId);
          }
          localStorage.setItem(cacheKey, JSON.stringify(this.alumnosPorGrupo[grupoId]));
          this._sincronizarEstadoGlobal();
          this.renderSelectorTopBar();
          this._renderVistaAlumnos(null);
          this._ctx.mostrarToast('¡Lista de alumnos importada con éxito!', 'success');
          return;
        }

        // Si es .csv y el endpoint aún no está disponible, parsear en cliente
        if (file.name.toLowerCase().endsWith('.csv')) {
          const text = await file.text();
          const filas = text
            .split(/\r?\n/)
            .slice(1)
            .map((r) => r.split(','))
            .filter((cols) => cols[0] && cols[0].trim());
          const importados = filas.map((cols, idx) => ({
            id: Date.now() + idx,
            grupo_id: grupoId,
            nombre_completo: cols[0].replace(/^"|"$/g, '').trim(),
            observaciones_diagnostico: (cols[1] || '').replace(/^"|"$/g, '').trim()
          }));
          this.alumnosPorGrupo[grupoId] = [...(this.alumnosPorGrupo[grupoId] || []), ...importados];
          localStorage.setItem(cacheKey, JSON.stringify(this.alumnosPorGrupo[grupoId]));
          this._sincronizarEstadoGlobal();
          this.renderSelectorTopBar();
          this._renderVistaAlumnos(null);
          this._ctx.mostrarToast(`${importados.length} alumnos importados desde CSV.`, 'success');
          return;
        }

        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || 'No se pudo procesar el archivo de alumnos.');
      } catch (err) {
        this._ctx.mostrarToast(err.message, 'danger');
      }
    },

    async _eliminarAlumno(alumnoId) {
      const grupoId = this.grupoActivoId;
      if (!grupoId) return;
      const cacheKey = `didactia_alumnos_cache_${grupoId}`;

      try {
        const res = await this._ctx.apiFetch(`/alumnos/${alumnoId}`, { method: 'DELETE' });
        if (!res.ok && res.status !== 404) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.message || err.error || 'No se pudo eliminar el alumno.');
        }

        this.alumnosPorGrupo[grupoId] = (this.alumnosPorGrupo[grupoId] || []).filter(
          (a) => Number(a.id) !== Number(alumnoId)
        );
        localStorage.setItem(cacheKey, JSON.stringify(this.alumnosPorGrupo[grupoId]));
        this._sincronizarEstadoGlobal();
        this.renderSelectorTopBar();
        this._renderVistaAlumnos(null);
      } catch (err) {
        this._ctx.mostrarToast(err.message, 'danger');
      }
    }
  };

  window.DidactIAModules.gruposAlumnos = gruposAlumnos;
})();
