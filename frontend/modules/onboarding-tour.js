// ============================================================================
// MÓDULO 1: ONBOARDING TOUR VISUAL INTERACTIVO (4 PASOS + ACCESIBILIDAD A/A+)
// frontend/modules/onboarding-tour.js
// ============================================================================
(function () {
  'use strict';

  window.DidactIAModules = window.DidactIAModules || {};

  function sanitize(dirty) {
    if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
      return window.DOMPurify.sanitize(String(dirty || ''), {
        USE_PROFILES: { html: true, svg: true },
        ADD_ATTR: ['target', 'aria-pressed', 'aria-current', 'aria-live', 'role', 'tabindex']
      });
    }
    const tpl = document.createElement('template');
    tpl.innerHTML = String(dirty || '');
    tpl.content.querySelectorAll('script,iframe,object,embed').forEach((n) => n.remove());
    return tpl.innerHTML;
  }

  const TOUR_STEPS = [
    {
      numero: 1,
      badge: 'Paso 1 de 4 · Contexto Real',
      icono: 'bi-people-fill',
      colorIcono: '#76B82A',
      titulo: 'Selector Rápido de Grupo y Alumnos',
      descripcion:
        'Alterna en un clic entre tus grupos de <strong>Preescolar, Primaria o Secundaria</strong> (Fases 2 a 6 NEM). Registra o importa los nombres reales de tus alumnos y sus observaciones diagnósticas para personalizar tus planeaciones y fichas.',
      consejo: 'Puedes importar tu lista desde Excel, Word, PDF o pegarla en segundos.',
      targets: ['#grupoTopBarDesktopSlot', '#grupoTopBarMovilSlot']
    },
    {
      numero: 2,
      badge: 'Paso 2 de 4 · Formatos y Base SEP',
      icono: 'bi-journal-bookmark-fill',
      colorIcono: '#E86A33',
      titulo: 'Sube tu Formato y Activa tu Acervo (X/3)',
      descripcion:
        'Carga el formato oficial de tu escuela (<strong>.docx, .xlsx o .pdf</strong>) y elige hasta <strong>3/3 PDFs activos</strong> en <em>Mi Acervo SEP</em> (Plan Sintético, Programa Analítico o acuerdos de codiseño) para respuestas rápidas y precisas.',
      consejo: 'El indicador X/3 te muestra cuántos PDFs están guiando a Profe Vero en esta sesión.',
      targets: ['#seccionAcervoSidebar', '#btnSubirFormato']
    },
    {
      numero: 3,
      badge: 'Paso 3 de 4 · Copiloto en Vivo',
      icono: 'bi-layout-split',
      colorIcono: '#6EC1EC',
      titulo: 'Chat Libre + Hoja Guiada Dividida',
      descripcion:
        'Elige <strong>Empezar desde cero</strong> o <strong>Adaptar una planeación previa</strong>. Conversa con naturalidad con Profe Vero a la izquierda mientras los bloques curriculares de tu <strong>Hoja Guiada</strong> a la derecha se iluminan en <strong style="color:#62a01e;">verde</strong> en tiempo real.',
      consejo: 'En celular verás una pestaña flotante con el contador vivo de bloques listos.',
      targets: ['#hojaGuiadaPanel', '#splitWorkspace', '.chat-card']
    },
    {
      numero: 4,
      badge: 'Paso 4 de 4 · Revisión y Entregables',
      icono: 'bi-file-earmark-check-fill',
      colorIcono: '#76B82A',
      titulo: 'Vista Previa Editable y 5 Descargas',
      descripcion:
        'Antes de descargar o descontar cuota, abre la <strong>Vista Previa</strong> para revisar y editar cualquier texto a mano. Desde ahí genera tus <strong>4 entregables vinculados</strong> (Planeación, Rúbrica, Cuadernillo de Anexos, Fichas Descriptivas) más el <strong>Informe para Dirección</strong>.',
      consejo: 'Puedes volver a abrir esta guía cuando quieras tocando el botón ? arriba.',
      targets: ['#btnAbrirVistaPrevia', '#btnAbrirVistaPreviaMobile']
    }
  ];

  const onboardingTour = {
    _initialized: false,
    _autoTriggeredOnce: false,
    _isOpen: false,
    _stepIndex: 0,
    _fontScale: localStorage.getItem('didactia_font_scale') || 'normal',
    _highlightedEl: null,
    _overlayEl: null,
    _ctx: null,
    _boundKeyHandler: null,

    init(ctx) {
      if (this._initialized) return;
      this._initialized = true;
      this._ctx = ctx;

      this._applyFontScale(this._fontScale);

      const btnDesktop = document.getElementById('btnAbrirTourAyuda');
      const btnMovil = document.getElementById('btnAbrirTourMovil');
      if (btnDesktop) {
        btnDesktop.addEventListener('click', () => this.open(0));
      }
      if (btnMovil) {
        btnMovil.addEventListener('click', () => this.open(0));
      }

      this._boundKeyHandler = (e) => this._handleKeydown(e);
      document.addEventListener('keydown', this._boundKeyHandler);
    },

    onDashboardData(state) {
      if (!state || !state.usuario) return;
      if (state.usuario.onboarding_completado === false && !this._autoTriggeredOnce) {
        this._autoTriggeredOnce = true;
        setTimeout(() => {
          if (!this._isOpen) this.open(0);
        }, 420);
      }
    },

    _applyFontScale(mode) {
      this._fontScale = mode === 'lg' ? 'lg' : 'normal';
      localStorage.setItem('didactia_font_scale', this._fontScale);
      document.documentElement.classList.toggle('didactia-font-lg', this._fontScale === 'lg');

      if (this._overlayEl) {
        const card = this._overlayEl.querySelector('.didactia-tour-card');
        if (card) {
          card.classList.toggle('tour-escala-grande', this._fontScale === 'lg');
        }
        const btnNormal = this._overlayEl.querySelector('[data-font-scale="normal"]');
        const btnLg = this._overlayEl.querySelector('[data-font-scale="lg"]');
        if (btnNormal) btnNormal.setAttribute('aria-pressed', String(this._fontScale === 'normal'));
        if (btnLg) btnLg.setAttribute('aria-pressed', String(this._fontScale === 'lg'));
      }
    },

    open(startStep = 0) {
      this._stepIndex = Math.max(0, Math.min(TOUR_STEPS.length - 1, Number(startStep) || 0));
      this._isOpen = true;
      this._render();
    },

    close(markCompleted = true) {
      this._clearHighlight();
      if (this._overlayEl) {
        this._overlayEl.remove();
        this._overlayEl = null;
      }
      this._isOpen = false;

      if (markCompleted) {
        this._marcarOnboardingCompletado();
      }
    },

    next() {
      if (this._stepIndex < TOUR_STEPS.length - 1) {
        this._stepIndex += 1;
        this._render();
      } else {
        this.close(true);
      }
    },

    prev() {
      if (this._stepIndex > 0) {
        this._stepIndex -= 1;
        this._render();
      }
    },

    goTo(idx) {
      if (idx >= 0 && idx < TOUR_STEPS.length) {
        this._stepIndex = idx;
        this._render();
      }
    },

    _handleKeydown(e) {
      if (!this._isOpen) {
        const tag = (e.target && e.target.tagName) || '';
        const isEditable =
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          (e.target && e.target.isContentEditable);
        if (!isEditable && e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          this.open(0);
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        this.close(true);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.prev();
      } else if (e.key === 'Enter' && (!e.target || e.target.tagName !== 'BUTTON')) {
        e.preventDefault();
        this.next();
      }
    },

    _clearHighlight() {
      if (this._highlightedEl) {
        this._highlightedEl.classList.remove('didactia-tour-highlight');
        this._highlightedEl = null;
      }
    },

    _highlightCurrentTarget(step) {
      this._clearHighlight();
      if (!step || !Array.isArray(step.targets)) return;

      for (const selector of step.targets) {
        const el = document.querySelector(selector);
        if (el) {
          const rect = el.getBoundingClientRect();
          const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';
          if (isVisible) {
            this._highlightedEl = el;
            el.classList.add('didactia-tour-highlight');
            el.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
            break;
          }
        }
      }
    },

    _render() {
      const step = TOUR_STEPS[this._stepIndex];
      const esPrimero = this._stepIndex === 0;
      const esUltimo = this._stepIndex === TOUR_STEPS.length - 1;
      const root = document.getElementById('didactiaModalsRoot') || document.body;

      if (!this._overlayEl) {
        this._overlayEl = document.createElement('div');
        this._overlayEl.className = 'didactia-tour-overlay';
        this._overlayEl.setAttribute('role', 'dialog');
        this._overlayEl.setAttribute('aria-modal', 'true');
        this._overlayEl.setAttribute('aria-label', 'Tour guiado de DidactIA');
        root.appendChild(this._overlayEl);
      }

      const dotsHtml = TOUR_STEPS.map((s, idx) => {
        const cls =
          idx === this._stepIndex
            ? 'tour-step-dot activo'
            : idx < this._stepIndex
              ? 'tour-step-dot completado'
              : 'tour-step-dot';
        return `<button type="button" class="${cls} border-0 p-0" data-tour-goto="${idx}" aria-label="Ir al paso ${s.numero}"></button>`;
      }).join('');

      const cardScaleClass = this._fontScale === 'lg' ? 'tour-escala-grande' : '';

      const html = `
        <div class="didactia-tour-card ${cardScaleClass}">
          <div class="d-flex align-items-center justify-content-between gap-2 mb-3 flex-wrap">
            <div class="d-flex align-items-center gap-2">
              <img src="assets/img/avatar-vero.png" alt="Profe Vero" width="42" height="42" class="rounded-circle shadow-sm">
              <span class="badge rounded-pill px-3 py-2 fw-bold" style="background:#efe8da;color:#37414a;">
                ${step.badge}
              </span>
            </div>
            <div class="d-flex align-items-center gap-1" role="group" aria-label="Tamaño de letra">
              <button type="button" class="btn-font-toggle" data-font-scale="normal" aria-pressed="${this._fontScale === 'normal'}" title="Tamaño de letra normal">
                A
              </button>
              <button type="button" class="btn-font-toggle" data-font-scale="lg" aria-pressed="${this._fontScale === 'lg'}" title="Tamaño de letra grande (accesibilidad)">
                A+
              </button>
              <button type="button" class="btn-close ms-2" data-tour-action="close" aria-label="Cerrar guía"></button>
            </div>
          </div>

          <div class="p-3 rounded-4 mb-3" style="background:#fff;border:1px solid rgba(55,65,74,0.1);">
            <div class="d-flex align-items-start gap-3">
              <div class="rounded-4 d-grid flex-shrink-0" style="width:52px;height:52px;place-items:center;background:${step.colorIcono}1f;color:${step.colorIcono};font-size:1.55rem;">
                <i class="bi ${step.icono}"></i>
              </div>
              <div>
                <h3 class="fw-extrabold mb-2" style="font-weight:800;color:#37414A;font-size:1.25rem;">
                  ${step.titulo}
                </h3>
                <p class="mb-2" style="line-height:1.55;color:#37414A;">
                  ${step.descripcion}
                </p>
                <div class="small px-3 py-2 rounded-3" style="background:#f6f2ea;color:#525e68;">
                  <i class="bi bi-lightbulb-fill me-1" style="color:#E86A33;"></i>
                  ${step.consejo}
                </div>
              </div>
            </div>
          </div>

          <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
            <div class="tour-step-dots" aria-label="Progreso del tour">
              ${dotsHtml}
            </div>
            <span class="small text-muted d-none d-sm-inline">
              Teclado: <kbd class="bg-white text-dark border">←</kbd> <kbd class="bg-white text-dark border">→</kbd> · <kbd class="bg-white text-dark border">Esc</kbd>
            </span>
          </div>

          <div class="d-flex align-items-center justify-content-between gap-2 flex-wrap">
            <button type="button" class="btn-pill btn-contorno tour-btn-lg" data-tour-action="skip">
              Saltar guía
            </button>
            <div class="d-flex gap-2 ms-auto">
              ${
                !esPrimero
                  ? `<button type="button" class="btn-pill btn-contorno tour-btn-lg" data-tour-action="prev">
                       <i class="bi bi-arrow-left"></i> Anterior
                     </button>`
                  : ''
              }
              <button type="button" class="btn-pill ${esUltimo ? 'btn-verde' : 'btn-terracota'} tour-btn-lg" data-tour-action="next" id="btnTourPrimaryAction">
                ${
                  esUltimo
                    ? '<i class="bi bi-check2-circle"></i> ¡Empezar a planear!'
                    : 'Siguiente <i class="bi bi-arrow-right"></i>'
                }
              </button>
            </div>
          </div>
        </div>
      `;

      this._overlayEl.innerHTML = sanitize(html);
      this._highlightCurrentTarget(step);

      this._overlayEl.querySelectorAll('[data-font-scale]').forEach((btn) => {
        btn.addEventListener('click', () => this._applyFontScale(btn.getAttribute('data-font-scale')));
      });

      this._overlayEl.querySelectorAll('[data-tour-goto]').forEach((dot) => {
        dot.addEventListener('click', () => this.goTo(Number(dot.getAttribute('data-tour-goto'))));
      });

      this._overlayEl.querySelector('[data-tour-action="close"]')?.addEventListener('click', () => this.close(true));
      this._overlayEl.querySelector('[data-tour-action="skip"]')?.addEventListener('click', () => this.close(true));
      this._overlayEl.querySelector('[data-tour-action="prev"]')?.addEventListener('click', () => this.prev());
      this._overlayEl.querySelector('[data-tour-action="next"]')?.addEventListener('click', () => this.next());

      this._overlayEl.onclick = (ev) => {
        if (ev.target === this._overlayEl) {
          this.close(true);
        }
      };

      const primaryBtn = document.getElementById('btnTourPrimaryAction');
      primaryBtn?.focus();
    },

    async _marcarOnboardingCompletado() {
      const state = this._ctx?.state;
      if (!state || !state.usuario) return;
      if (state.usuario.onboarding_completado === true) return;

      state.usuario.onboarding_completado = true;

      if (!this._ctx?.apiFetch) return;
      try {
        const res = await this._ctx.apiFetch('/usuarios/onboarding', {
          method: 'PATCH',
          body: JSON.stringify({ onboarding_completado: true })
        });
        if (res.status === 404) {
          await this._ctx.apiFetch('/auth/onboarding', {
            method: 'POST',
            body: JSON.stringify({ onboarding_completado: true })
          });
        }
      } catch {
        // Silencioso: el estado en memoria ya evita re-disparo automático en la sesión
      }
    }
  };

  window.DidactIAModules.onboardingTour = onboardingTour;
})();
