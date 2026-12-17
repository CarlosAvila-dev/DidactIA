// ============================================================================
// MÓDULO 4: MEMBRESÍAS ($0, $149, $199) Y CHECKOUT CODI / SPEI (0% COMISIÓN)
// frontend/modules/checkout-codi.js
// ============================================================================
(function () {
  'use strict';

  window.DidactIAModules = window.DidactIAModules || {};

  function sanitize(dirty) {
    if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
      return window.DOMPurify.sanitize(String(dirty || ''), {
        USE_PROFILES: { html: true, svg: true },
        ADD_ATTR: ['target', 'rel', 'data-bs-dismiss', 'aria-label', 'viewBox']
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

  const CATALOGO_PLANES_SPEC = [
    {
      codigo: 'trial',
      precio_mxn: 0,
      nombre: 'Prueba Gratuita',
      etiqueta: 'Sin pedir tarjeta',
      destacado: false,
      beneficios: [
        '7 días o 2 planeaciones completas',
        '1 grupo docente registrado',
        '1 formato oficial guardado',
        '30 mensajes con Profe Vero'
      ]
    },
    {
      codigo: 'individual',
      precio_mxn: 149,
      nombre: 'Plan Docente Individual',
      etiqueta: 'Más elegido · Primaria y Preescolar',
      destacado: true,
      beneficios: [
        'Hasta 2 grupos o asignaturas',
        '12 planeaciones/mes (con rúbricas, anexos y fichas)',
        '3 formatos oficiales guardados',
        '250 mensajes al mes con Profe Vero'
      ]
    },
    {
      codigo: 'completa',
      precio_mxn: 199,
      nombre: 'Jornada Completa / Secundaria',
      etiqueta: 'Doble plaza y Secundaria',
      destacado: false,
      beneficios: [
        'Hasta 6 grupos o asignaturas (Planeación Base Compartida)',
        '25 planeaciones/mes + Informes para Dirección',
        'Formatos ilimitados + Conversor PDF a Word (.docx)',
        '500 mensajes al mes con Profe Vero'
      ]
    }
  ];

  const SELLOS_CONFIANZA = [
    {
      emoji: '🔒',
      titulo: 'Cero datos bancarios expuestos',
      texto: 'Sin números de tarjeta ni CVV; autorizas dentro de la app de tu propio banco.'
    },
    {
      emoji: '💸',
      titulo: '0% de comisión y sin cargos ocultos',
      texto: 'Pagas exactamente $149 o $199 MXN, ni un peso más.'
    },
    {
      emoji: '⚡',
      titulo: 'Activación en segundos (24/7)',
      texto: 'Tu cuenta y contadores se desbloquean solos en cuanto autorizas.'
    },
    {
      emoji: '🛑',
      titulo: 'Sin cobros automáticos forzosos',
      texto: 'Tú tienes el control total para decidir cuándo renovar cada mes.'
    }
  ];

  const PASOS_CODI = [
    'Abre la app de tu banco en tu celular y entra a <strong>CoDi / Pagar con QR</strong>.',
    'Escanea el código de la pantalla y verifica que diga <strong>DidactIA</strong> y el monto exacto de tu plan.',
    'Autoriza con tu huella o clave y ¡listo! <strong>Tu pantalla se actualizará sola</strong>.'
  ];

  function detectarDispositivoMovil() {
    const uaMovil = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent || ''
    );
    const pantallaChica = window.matchMedia && window.matchMedia('(max-width: 767.98px)').matches;
    return uaMovil || pantallaChica;
  }

  function generarQrHtmlSeguro(qrPayload) {
    const str = String(qrPayload || '').trim();
    if (!str) {
      return `<div class="small text-muted">Generando código CoDi...</div>`;
    }
    if (str.startsWith('data:image/')) {
      return `<img src="${escapeText(str)}" alt="Código QR CoDi DidactIA">`;
    }
    if (str.startsWith('<svg')) {
      return sanitize(str);
    }
    if (typeof window.qrcode === 'function') {
      try {
        const qr = window.qrcode(0, 'M');
        qr.addData(str);
        qr.make();
        return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      } catch {
        // Fallback visual abajo
      }
    }
    // Fallback SVG determinista sin red externa (100% compatible con CSP estricta)
    let hash = 2166136261;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const cells = [];
    const size = 21;
    const isFinder = (r, c) =>
      (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        let on = false;
        if (isFinder(r, c)) {
          const lr = r < 7 ? r : r >= size - 7 ? r - (size - 7) : r;
          const lc = c < 7 ? c : c >= size - 7 ? c - (size - 7) : c;
          on = lr === 0 || lr === 6 || lc === 0 || lc === 6 || (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
        } else {
          hash ^= (r * 31 + c * 17 + str.charCodeAt((r + c) % str.length));
          hash = Math.imul(hash, 16777619);
          on = (hash & 1) === 1;
        }
        if (on) {
          cells.push(`<rect x="${c + 2}" y="${r + 2}" width="1" height="1" fill="#262D34"/>`);
        }
      }
    }
    return `<svg viewBox="0 0 25 25" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="QR CoDi">${cells.join('')}</svg>`;
  }

  const checkoutCodi = {
    _initialized: false,
    _ctx: null,
    _modalEl: null,
    planesRemotos: [],
    modoVista: detectarDispositivoMovil() ? 'movil' : 'pc', // 'pc' | 'movil'
    motivoBloqueo: '',
    intentoActual: null,
    _pollingTimer: null,
    _countdownTimer: null,
    _segundosRestantes: 300,

    init(ctx) {
      if (this._initialized) return;
      this._initialized = true;
      this._ctx = ctx;

      this._mountModal();
      this._bindTopBarBadges();
    },

    onDashboardData(state) {
      this._actualizarBadgesConsumo(state);
    },

    _bindTopBarBadges() {
      const triggers = [
        document.getElementById('badgeEstadoMembresia'),
        document.getElementById('btnUsoPlanesTop'),
        document.getElementById('btnPlanesMovilTop'),
        document.getElementById('dropdownPlanInfo')
      ];

      triggers.forEach((el) => {
        if (!el) return;
        el.style.cursor = 'pointer';
        el.title = 'Clic para ver planes y membresía CoDi (0% comisión)';
        el.addEventListener('click', () => {
          this.open('');
        });
      });
    },

    _actualizarBadgesConsumo(state) {
      if (!state) return;
      const txtTop = document.getElementById('badgeUsoTopTexto');
      if (!txtTop) return;

      if (state.usuario?.rol === 'admin') {
        txtTop.textContent = 'Admin ∞';
        return;
      }

      const usados = state.usoMensual?.planeaciones_generadas ?? 0;
      const lim = state.plan?.limite_planeaciones ?? 2;
      const msgs = state.usoMensual?.mensajes_enviados ?? 0;
      const limMsgs = state.plan?.limite_mensajes_ia ?? 30;
      txtTop.textContent = `${usados}/${lim} plan. · ${msgs}/${limMsgs} msj`;
    },

    handleBlockedError(errData = {}) {
      const msg =
        errData.message ||
        'Alcanzaste el límite de tu plan actual. Activa tu membresía en segundos con CoDi (0% comisión).';
      this.open(msg);
    },

    _mountModal() {
      if (document.getElementById('modalCheckoutCodi')) return;
      const root = document.getElementById('didactiaModalsRoot') || document.body;
      const wrap = document.createElement('div');

      wrap.innerHTML = sanitize(`
        <div class="modal fade modal-vp" id="modalCheckoutCodi" tabindex="-1" aria-labelledby="tituloCheckoutCodi" aria-hidden="true">
          <div class="modal-dialog modal-xl modal-dialog-scrollable modal-dialog-centered">
            <div class="modal-content">
              <div class="modal-header">
                <div>
                  <span class="badge rounded-pill mb-1" style="background:#e8f4e0;color:#3e6d0f;">
                    PAGO DIRECTO CODI / SPEI · 0% COMISIÓN
                  </span>
                  <h2 class="modal-title" id="tituloCheckoutCodi">Elige el Plan Ideal para tu Aula</h2>
                  <p class="sub">Sin tarjetas de crédito ni cobros automáticos. Autorizas directo en la app de tu banco.</p>
                </div>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cerrar"></button>
              </div>
              <div class="modal-body" id="checkoutCodiBody"></div>
            </div>
          </div>
        </div>
      `);

      this._modalEl = wrap.firstElementChild;
      root.appendChild(this._modalEl);

      this._modalEl.addEventListener('hidden.bs.modal', () => {
        this._detenerTimers();
        this.motivoBloqueo = '';
      });
    },

    async open(motivoBloqueo = '') {
      this._mountModal();
      this._detenerTimers();
      this.intentoActual = null;
      this.motivoBloqueo = motivoBloqueo || '';
      this.modoVista = detectarDispositivoMovil() ? 'movil' : 'pc';

      const modal = bootstrap.Modal.getOrCreateInstance(this._modalEl);
      modal.show();

      await this._cargarPlanesRemotos();
      this._renderCatalogoPlanes();
    },

    async _cargarPlanesRemotos() {
      try {
        const res = await this._ctx.apiFetch('/planes');
        if (res.ok) {
          const data = await res.json();
          this.planesRemotos = Array.isArray(data) ? data : data.planes || [];
        }
      } catch {
        this.planesRemotos = [];
      }
    },

    _obtenerPlanesCombinados() {
      return CATALOGO_PLANES_SPEC.map((base) => {
        const match = this.planesRemotos.find(
          (r) =>
            Number(r.precio_mxn) === base.precio_mxn ||
            String(r.nombre || '').toLowerCase().includes(base.codigo === 'trial' ? 'prueba' : base.codigo === 'individual' ? 'individual' : 'completa')
        );
        return {
          ...base,
          id: match?.id || (base.precio_mxn === 0 ? 1 : base.precio_mxn === 149 ? 2 : 3)
        };
      });
    },

    _renderSellosYPasosHtml() {
      const sellosHtml = SELLOS_CONFIANZA.map(
        (s) => `
          <div class="codi-sello-item">
            <div class="fw-bold mb-1">${s.emoji} ${escapeText(s.titulo)}</div>
            <div class="text-muted">${escapeText(s.texto)}</div>
          </div>
        `
      ).join('');

      const pasosHtml = PASOS_CODI.map(
        (paso, idx) => `
          <div class="d-flex align-items-start gap-2 ${idx < 2 ? 'mb-2' : ''}">
            <span class="codi-paso-num">${idx + 1}</span>
            <div class="small" style="line-height:1.45;">${paso}</div>
          </div>
        `
      ).join('');

      return `
        <div class="mt-4">
          <h3 class="h6 fw-bold mb-2">¿Por qué pagar con CoDi es más seguro para ti?</h3>
          <div class="codi-sellos-grid mb-3">
            ${sellosHtml}
          </div>
          <div class="codi-pasos-box">
            <div class="fw-bold small mb-2" style="color:var(--terracota);">
              <i class="bi bi-phone-vibrate-fill me-1"></i>Guía rápida de 3 pasos (si nunca has usado CoDi):
            </div>
            ${pasosHtml}
          </div>
        </div>
      `;
    },

    _renderCatalogoPlanes() {
      const body = document.getElementById('checkoutCodiBody');
      if (!body) return;

      const planes = this._obtenerPlanesCombinados();
      const planActualPrecio = Number(this._ctx?.state?.plan?.precio_mxn ?? 0);
      const estadoSub = this._ctx?.state?.suscripcion?.estado || 'trial';

      const alertaBloqueoHtml = this.motivoBloqueo
        ? `
          <div class="p-3 mb-3 rounded-4 d-flex align-items-center gap-2" style="background:#fdece4;color:#9a3412;border:1px solid rgba(232,106,51,0.35);">
            <i class="bi bi-exclamation-circle-fill fs-5"></i>
            <div class="small fw-semibold">${escapeText(this.motivoBloqueo)}</div>
          </div>
        `
        : '';

      const cardsHtml = planes
        .map((p) => {
          const esGratis = p.precio_mxn === 0;
          const esActual =
            (esGratis && estadoSub === 'trial' && planActualPrecio === 0) ||
            (!esGratis && estadoSub === 'active' && planActualPrecio === p.precio_mxn);

          return `
            <div class="col-lg-4">
              <div class="plan-card-v2 ${p.destacado ? 'destacado' : ''} ${esActual ? 'seleccionado' : ''}">
                <div>
                  <div class="d-flex align-items-center justify-content-between gap-1 mb-2">
                    <span class="badge rounded-pill" style="background:${p.destacado ? '#fdece4' : '#efe8da'};color:${p.destacado ? '#9a3412' : '#37414a'};">
                      ${escapeText(p.etiqueta)}
                    </span>
                    ${esActual ? `<span class="badge bg-success rounded-pill">Plan actual</span>` : ''}
                  </div>
                  <h3 class="h5 fw-bold mb-1">${escapeText(p.nombre)}</h3>
                  <div class="mb-3">
                    <span class="plan-precio-num">$${p.precio_mxn}</span>
                    <span class="text-muted small fw-semibold">MXN ${esGratis ? '/ única vez' : '/ 30 días'}</span>
                  </div>
                  <ul class="list-unstyled small d-grid gap-2 mb-3">
                    ${p.beneficios
                      .map(
                        (b) => `
                          <li class="d-flex align-items-start gap-2">
                            <i class="bi bi-check-circle-fill flex-shrink-0 mt-1" style="color:var(--verde);"></i>
                            <span>${escapeText(b)}</span>
                          </li>
                        `
                      )
                      .join('')}
                  </ul>
                </div>

                <div>
                  ${
                    esGratis
                      ? `<button type="button" class="btn-pill btn-contorno w-100 py-2" disabled>
                           Incluido al crear tu cuenta
                         </button>`
                      : `<button
                           type="button"
                           class="btn-pill ${p.destacado ? 'btn-terracota' : 'btn-verde'} w-100 py-2"
                           data-elegir-plan-id="${Number(p.id)}"
                           data-elegir-plan-precio="${Number(p.precio_mxn)}"
                           data-elegir-plan-nombre="${escapeText(p.nombre)}"
                         >
                           <i class="bi bi-qr-code-scan"></i>
                           <span>Activar por $${p.precio_mxn} MXN</span>
                         </button>`
                  }
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      body.innerHTML = sanitize(`
        ${alertaBloqueoHtml}
        <div class="row g-3">
          ${cardsHtml}
        </div>
        ${this._renderSellosYPasosHtml()}
      `);

      body.querySelectorAll('[data-elegir-plan-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const planId = Number(btn.getAttribute('data-elegir-plan-id'));
          const precio = Number(btn.getAttribute('data-elegir-plan-precio'));
          const nombre = btn.getAttribute('data-elegir-plan-nombre');
          await this._iniciarIntentoPago({ id: planId, precio_mxn: precio, nombre });
        });
      });
    },

    async _iniciarIntentoPago(planSeleccionado) {
      const body = document.getElementById('checkoutCodiBody');
      if (!body) return;

      this._detenerTimers();

      body.innerHTML = sanitize(`
        <div class="text-center py-5">
          <div class="spinner-border text-secondary mb-3" role="status"></div>
          <p class="fw-bold mb-1">Generando referencia segura CoDi / SPEI...</p>
          <p class="small text-muted mb-0">${escapeText(planSeleccionado.nombre)} · $${planSeleccionado.precio_mxn}.00 MXN</p>
        </div>
      `);

      try {
        const res = await this._ctx.apiFetch('/pagos/crear-intento', {
          method: 'POST',
          body: JSON.stringify({
            plan_id: planSeleccionado.id,
            monto_mxn: planSeleccionado.precio_mxn,
            nombre_plan: planSeleccionado.nombre
          })
        });

        let data;
        if (res.ok) {
          data = await res.json();
        } else {
          const err = await res.json().catch(() => ({}));
          if (res.status !== 404) {
            throw new Error(err.message || err.error || 'No se pudo iniciar la orden CoDi.');
          }
          // Estructura preventiva si se prueba la interfaz antes de montar /api/pagos/crear-intento
          const refDemo = `DID-${planSeleccionado.precio_mxn}-${Date.now().toString().slice(-6)}`;
          data = {
            referencia_codi: refDemo,
            monto_mxn: planSeleccionado.precio_mxn,
            estado: 'pending',
            qr_payload: JSON.stringify({ comercio: 'DidactIA', ref: refDemo, monto: planSeleccionado.precio_mxn }),
            deep_link_movil: `https://www.codi.org.mx/`,
            clabe_spei_respaldo: '646180157000000004',
            vigencia_segundos: 300
          };
        }

        const intento = data.intento || data;
        this.intentoActual = {
          plan: planSeleccionado,
          referencia: intento.referencia_codi || intento.referencia || '',
          monto_mxn: Number(intento.monto_mxn ?? planSeleccionado.precio_mxn),
          estado: intento.estado || 'pending',
          qr_payload: intento.qr_payload || intento.qr_data || intento.qr_url || intento.referencia_codi,
          deep_link_movil: intento.deep_link_movil || intento.deep_link || '',
          clabe_spei_respaldo: intento.clabe_spei_respaldo || intento.clabe_spei || 'Pendiente de asignación'
        };

        this._segundosRestantes = Number(intento.vigencia_segundos) || 300;
        this._renderPantallaPagoActiva();
        this._iniciarCountdownYPolling();
      } catch (err) {
        this._ctx.mostrarToast(err.message, 'danger');
        this._renderCatalogoPlanes();
      }
    },

    _renderPantallaPagoActiva() {
      const body = document.getElementById('checkoutCodiBody');
      if (!body || !this.intentoActual) return;

      const it = this.intentoActual;
      const min = String(Math.floor(this._segundosRestantes / 60)).padStart(2, '0');
      const seg = String(this._segundosRestantes % 60).padStart(2, '0');

      const urlDeepLinkSegura =
        /^(https:\/\/|codi:\/\/)/i.test(it.deep_link_movil) ? it.deep_link_movil : '';

      const bloquePC = `
        <div class="codi-qr-stage">
          <span class="badge rounded-pill mb-2" style="background:#e8f4e0;color:#3e6d0f;">
            ESCANEA DESDE LA APP DE TU BANCO
          </span>
          <div class="h4 fw-extrabold mb-1" style="font-weight:800;">
            $${it.monto_mxn}.00 MXN · ${escapeText(it.plan.nombre)}
          </div>
          <div class="small text-muted mb-2">
            Referencia: <strong id="refCodiTexto">${escapeText(it.referencia)}</strong>
            · Vigencia: <strong id="codiTimerBadge" style="color:var(--terracota);">${min}:${seg}</strong>
          </div>

          <div class="codi-qr-box" id="codiQrRenderBox">
            ${generarQrHtmlSeguro(it.qr_payload)}
          </div>

          <div class="d-flex align-items-center justify-content-center gap-2 small text-muted mt-2">
            <span class="spinner-grow spinner-grow-sm text-success" role="status"></span>
            <span>Esperando confirmación de tu banco en tiempo real...</span>
          </div>

          <details class="mt-3 text-start">
            <summary class="small fw-bold" style="cursor:pointer;color:var(--grafito);">
              ¿Prefieres pagar por Transferencia SPEI? Ver CLABE de respaldo
            </summary>
            <div class="spei-respaldo-card mt-2 small">
              <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-1">
                <span>CLABE SPEI: <strong class="font-monospace">${escapeText(it.clabe_spei_respaldo)}</strong></span>
                <button type="button" class="mini-btn" data-copy-val="${escapeText(it.clabe_spei_respaldo)}">Copiar CLABE</button>
              </div>
              <div class="d-flex justify-content-between align-items-center flex-wrap gap-2">
                <span>Concepto / Referencia: <strong class="font-monospace">${escapeText(it.referencia)}</strong></span>
                <button type="button" class="mini-btn" data-copy-val="${escapeText(it.referencia)}">Copiar Ref.</button>
              </div>
            </div>
          </details>
        </div>
      `;

      const bloqueMovil = `
        <div class="codi-qr-stage text-start">
          <div class="text-center mb-3">
            <span class="badge rounded-pill mb-2" style="background:#e8f4e0;color:#3e6d0f;">
              PAGO RÁPIDO DESDE TU CELULAR
            </span>
            <div class="h4 fw-bold mb-1">$${it.monto_mxn}.00 MXN · ${escapeText(it.plan.nombre)}</div>
            <div class="small text-muted">
              Vigencia de orden: <strong id="codiTimerBadge" style="color:var(--terracota);">${min}:${seg}</strong>
            </div>
          </div>

          <button type="button" class="btn-pill btn-verde w-100 py-3 mb-3" id="btnPagarDeepLinkMovil" style="font-size:1.02rem;">
            <i class="bi bi-bank2"></i>
            <span>Pagar con mi app bancaria (CoDi)</span>
          </button>

          <div class="spei-respaldo-card">
            <div class="fw-bold small mb-2">
              <i class="bi bi-arrow-left-right me-1" style="color:var(--terracota);"></i>
              Respaldo directo por Transferencia SPEI (mismo monto exacto):
            </div>
            <div class="d-flex justify-content-between align-items-center gap-2 mb-2 p-2 rounded-3 bg-light">
              <div class="small">
                <span class="text-muted d-block" style="font-size:0.72rem;">CLABE Interbancaria</span>
                <strong class="font-monospace">${escapeText(it.clabe_spei_respaldo)}</strong>
              </div>
              <button type="button" class="mini-btn" data-copy-val="${escapeText(it.clabe_spei_respaldo)}">
                <i class="bi bi-copy"></i> Copiar
              </button>
            </div>
            <div class="d-flex justify-content-between align-items-center gap-2 p-2 rounded-3 bg-light">
              <div class="small">
                <span class="text-muted d-block" style="font-size:0.72rem;">Concepto / Referencia única</span>
                <strong class="font-monospace">${escapeText(it.referencia)}</strong>
              </div>
              <button type="button" class="mini-btn" data-copy-val="${escapeText(it.referencia)}">
                <i class="bi bi-copy"></i> Copiar
              </button>
            </div>
          </div>

          <div class="d-flex align-items-center justify-content-center gap-2 small text-muted mt-3">
            <span class="spinner-grow spinner-grow-sm text-success" role="status"></span>
            <span>Verificando pago automáticamente cada 3 segundos...</span>
          </div>
        </div>
      `;

      body.innerHTML = sanitize(`
        <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
          <button type="button" class="mini-btn" id="btnVolverPlanesCodi">
            <i class="bi bi-arrow-left"></i> Cambiar de plan
          </button>
          <div class="d-flex gap-1" role="group" aria-label="Cambiar modo de pago">
            <button type="button" class="mini-btn ${this.modoVista === 'pc' ? 'bg-dark text-white' : ''}" data-modo-codi="pc">
              <i class="bi bi-laptop me-1"></i>QR en PC
            </button>
            <button type="button" class="mini-btn ${this.modoVista === 'movil' ? 'bg-dark text-white' : ''}" data-modo-codi="movil">
              <i class="bi bi-phone me-1"></i>App Móvil / SPEI
            </button>
          </div>
        </div>

        ${this.modoVista === 'movil' ? bloqueMovil : bloquePC}
        ${this._renderSellosYPasosHtml()}
      `);

      document.getElementById('btnVolverPlanesCodi')?.addEventListener('click', () => {
        this._detenerTimers();
        this.intentoActual = null;
        this._renderCatalogoPlanes();
      });

      body.querySelectorAll('[data-modo-codi]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.modoVista = btn.getAttribute('data-modo-codi');
          this._renderPantallaPagoActiva();
        });
      });

      document.getElementById('btnPagarDeepLinkMovil')?.addEventListener('click', () => {
        if (urlDeepLinkSegura && /^(https:\/\/|codi:\/\/)[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/i.test(urlDeepLinkSegura)) {
          window.location.assign(urlDeepLinkSegura);
        } else {
          this._ctx.mostrarToast(
            'Abre la app de tu banco en la sección CoDi o usa la CLABE SPEI de respaldo aquí abajo.',
            'dark'
          );
        }
      });

      body.querySelectorAll('[data-copy-val]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const val = btn.getAttribute('data-copy-val') || '';
          try {
            await navigator.clipboard.writeText(val);
            this._ctx.mostrarToast('Copiado al portapapeles.', 'success');
          } catch {
            this._ctx.mostrarToast(`Valor: ${val}`, 'dark');
          }
        });
      });
    },

    _iniciarCountdownYPolling() {
      this._detenerTimers();
      if (!this.intentoActual?.referencia) return;

      // Cronómetro visual de 5 minutos
      this._countdownTimer = setInterval(() => {
        this._segundosRestantes = Math.max(0, this._segundosRestantes - 1);
        const badge = document.getElementById('codiTimerBadge');
        if (badge) {
          const m = String(Math.floor(this._segundosRestantes / 60)).padStart(2, '0');
          const s = String(this._segundosRestantes % 60).padStart(2, '0');
          badge.textContent = `${m}:${s}`;
        }
        if (this._segundosRestantes <= 0) {
          this._mostrarEstadoExpirado();
        }
      }, 1000);

      // Polling cada 3s a GET /api/pagos/estado/:referencia
      this._pollingTimer = setInterval(async () => {
        await this._consultarEstadoPago();
      }, 3000);
    },

    async _consultarEstadoPago() {
      if (!this.intentoActual?.referencia) return;
      try {
        const refEnc = encodeURIComponent(this.intentoActual.referencia);
        const res = await this._ctx.apiFetch(`/pagos/estado/${refEnc}`);
        if (!res.ok) return;

        const data = await res.json();
        const estado = String(data.estado || data.status || '').toLowerCase();

        if (estado === 'paid' || estado === 'pagado' || estado === 'active') {
          this._detenerTimers();
          await this._mostrarPagoExitoso();
        } else if (estado === 'expired' || estado === 'failed') {
          this._mostrarEstadoExpirado();
        }
      } catch {
        // Reintenta silenciosamente en el siguiente pulso de 3s
      }
    },

    _mostrarEstadoExpirado() {
      this._detenerTimers();
      const body = document.getElementById('checkoutCodiBody');
      if (!body || !this.intentoActual) return;

      const plan = this.intentoActual.plan;
      body.innerHTML = sanitize(`
        <div class="codi-qr-stage py-4">
          <i class="bi bi-clock-history fs-1" style="color:var(--terracota);"></i>
          <h3 class="h5 fw-bold mt-2">El código CoDi de 5 minutos expiró</h3>
          <p class="small text-muted mb-3">Por seguridad bancaria cada código QR tiene vigencia de 5 minutos. Genera uno nuevo sin costo.</p>
          <div class="d-flex justify-content-center gap-2">
            <button type="button" class="btn-pill btn-contorno py-2 px-3" id="btnExpiradoVolver">Ver planes</button>
            <button type="button" class="btn-pill btn-terracota py-2 px-4" id="btnRegenerarQrCodi">
              <i class="bi bi-arrow-clockwise"></i> Generar nuevo código
            </button>
          </div>
        </div>
      `);

      document.getElementById('btnExpiradoVolver')?.addEventListener('click', () => this._renderCatalogoPlanes());
      document.getElementById('btnRegenerarQrCodi')?.addEventListener('click', () => this._iniciarIntentoPago(plan));
    },

    async _mostrarPagoExitoso() {
      const body = document.getElementById('checkoutCodiBody');
      const nombrePlan = this.intentoActual?.plan?.nombre || 'Membresía DidactIA';

      if (body) {
        body.innerHTML = sanitize(`
          <div class="codi-qr-stage py-5">
            <div class="rounded-circle d-inline-grid mb-3" style="width:72px;height:72px;place-items:center;background:#e8f4e0;color:var(--verde);font-size:2.2rem;">
              <i class="bi bi-check-lg"></i>
            </div>
            <h3 class="h4 fw-bold mb-2">¡Pago confirmado! Tu ${escapeText(nombrePlan)} ya está activo</h3>
            <p class="text-muted mb-4">Tus contadores de planeaciones, grupos y mensajes con Profe Vero ya se actualizaron.</p>
            <button type="button" class="btn-pill btn-verde py-2 px-4" data-bs-dismiss="modal">
              Continuar planeando
            </button>
          </div>
        `);
      }

      this._ctx.mostrarToast(`¡Membresía "${nombrePlan}" activada en segundos!`, 'success');
      await this._ctx.cargarDatosIniciales?.();
    },

    _detenerTimers() {
      if (this._pollingTimer) {
        clearInterval(this._pollingTimer);
        this._pollingTimer = null;
      }
      if (this._countdownTimer) {
        clearInterval(this._countdownTimer);
        this._countdownTimer = null;
      }
    }
  };

  window.DidactIAModules.checkoutCodi = checkoutCodi;
})();
