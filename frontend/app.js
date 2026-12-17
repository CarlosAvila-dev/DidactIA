// ============================================================================
// CONFIGURACIÓN DE CONEXIÓN REAL (USE_MOCK = false)
// ============================================================================
const USE_MOCK = false;
// [MODIFICADO: Líneas 5-7] Detección automática entre desarrollo local y producción en Render
const API_BASE = '/api';

// Estado global de la sesión
const state = {
  token: localStorage.getItem('didactia_token') || null,
  sessionToken: localStorage.getItem('didactia_session_token') || null,
  usuario: null,
  suscripcion: null,
  plan: null,
  usoMensual: null,
  plantillas: [],
  guias: [],
  sesiones: [],
  planeaciones: [],
  plantillaActivaId: null,
  sesionActivaId: null,
  datosPreviewActuales: null
};

// ============================================================================
// HELPER CENTRALIZADO PARA PETICIONES FETCH AUTENTICADAS
// ============================================================================
async function apiFetch(endpoint, options = {}) {
  const headers = {
    ...(options.headers || {})
  };

  if (state.token) {
    headers['Authorization'] = `Bearer ${state.token}`;
  }
  if (state.sessionToken) {
    headers['X-Session-Token'] = state.sessionToken;
  }
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers
  });

  if (response.status === 401) {
    const errData = await response.json().catch(() => ({}));
    cerrarSesionLocal(
      errData.error === 'SESSION_DUPLICATED'
        ? 'Tu cuenta se abrió en otro dispositivo. Inicia sesión nuevamente.'
        : 'Tu sesión expiró.'
    );
    throw new Error(errData.message || 'No autorizado');
  }

  return response;
}

function cerrarSesionLocal(motivo = '') {
  localStorage.removeItem('didactia_token');
  localStorage.removeItem('didactia_session_token');
  if (motivo) localStorage.setItem('didactia_login_msg', motivo);
  window.location.href = 'login.html';
}

function mostrarToast(mensaje, tipo = 'dark') {
  const toastEl = document.getElementById('appToast');
  const toastBody = document.getElementById('appToastBody');
  if (!toastEl || !toastBody) return;

  toastEl.className = `toast align-items-center text-bg-${tipo} border-0 rounded-4`;
  toastBody.textContent = mensaje;
  const toast = bootstrap.Toast.getOrCreateInstance(toastEl, { delay: 4000 });
  toast.show();
}

// ============================================================================
// INICIALIZACIÓN SEGÚN PÁGINA (login.html vs index.html)
// ============================================================================
document.addEventListener('DOMContentLoaded', () => {
  const isLoginPage = Boolean(document.getElementById('authForm'));

  if (isLoginPage) {
    initLoginPage();
  } else {
    if (!state.token || !state.sessionToken) {
      window.location.href = 'login.html';
      return;
    }
    initDashboardPage();
  }
});

// ============================================================================
// FONDO ANIMADO (login.html)
// ============================================================================
const COL = { ter: '#E86A33', terc: '#F08C57', cie: '#6EC1EC', ver: '#76B82A' };
const estrellaPts = (cx, cy, R, r) => Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + i * Math.PI / 5; const rad = i % 2 ? r : R;
  return `${(cx + rad * Math.cos(a)).toFixed(1)},${(cy + rad * Math.sin(a)).toFixed(1)}`;
}).join(' ');

// Piezas del isotipo (viewBox 0 -14 220 204). modo 'color' usa la paleta; 'mono' usa currentColor.
function piezasCasa(modo) {
  const c = (k) => (modo === 'color' ? COL[k] : 'currentColor');
  const op = (v) => (modo === 'color' ? '' : ` opacity="${v}"`);
  const trazo = (k) => `fill="${c(k)}" stroke="${c(k)}" stroke-width="5" stroke-linejoin="round"`;
  return {
    base: `<path d="M12 108H138a12 12 0 0 1 12 12V157a12 12 0 0 1-12 12H107A32 32 0 0 0 43 169H12A12 12 0 0 1 0 157V120A12 12 0 0 1 12 108Z" fill="${c('ter')}"/>`,
    cuarto: `<path d="M2 101A39 39 0 0 1 41 62V101Z" fill="${c('terc')}"${op(.7)}/>`,
    azul: `<rect x="49" y="47" width="54" height="54" rx="10" fill="${c('cie')}"${op(.8)}/>`,
    tri: `<path d="M112 49H161L112 97Z" ${trazo('ver')}${op(.85)}/>`,
    verde: `<rect x="158" y="108" width="60" height="61" rx="12" fill="${c('ver')}"/>`,
    estrella: `<polygon points="${estrellaPts(188, 76, 24, 11)}" ${trazo('ver')}${op(.9)}/>`,
    techo: `<path d="M103 -4 148 38H58Z" ${trazo('ter')}/><g transform="translate(95 15) scale(.7)"><path class="brillo" d="M12 0C13 8 16 11 24 12C16 13 13 16 12 24C11 16 8 13 0 12C8 11 11 8 12 0Z" style="fill:var(--crema)"/></g>`,
  };
}

function construirFondo() {
  const cont = document.querySelector('#fondoVivo'); if (!cont) return;
  const col = piezasCasa('color'); const mono = piezasCasa('mono');
  const casa = (p) => Object.values(p).join('');
  const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
    <symbol id="s-casa" viewBox="0 -14 220 204">${casa(col)}</symbol>
    <symbol id="s-mono" viewBox="0 -14 220 204">${casa(mono)}</symbol>
    <symbol id="s-sp" viewBox="0 0 24 24"><path d="M12 0C13 8 16 11 24 12C16 13 13 16 12 24C11 16 8 13 0 12C8 11 11 8 12 0Z" fill="currentColor"/></symbol>
    <symbol id="s-st" viewBox="0 0 24 24"><polygon points="${estrellaPts(12, 12.5, 11, 5)}" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></symbol>
    <symbol id="s-lp" viewBox="0 0 20 72"><rect x="3" y="9" width="14" height="46" fill="currentColor"/><path d="M3 55h14l-7 15z" fill="currentColor" opacity=".7"/><path d="M8 66h4l-2 4z" fill="#37414A"/><rect x="3" y="1" width="14" height="9" rx="3" fill="currentColor" opacity=".55"/><path d="M7 12v42M13 12v42" stroke="#fff" stroke-opacity=".35" stroke-width="1.4"/></symbol>
    <symbol id="s-lb" viewBox="0 0 64 48"><path d="M32 10C24 4 12 4 3 7v33c9-3 21-3 29 3 8-6 20-6 29-3V7c-9-3-21-3-29 3z" fill="currentColor"/><path d="M32 10v33M10 16c6-1 12 0 17 3M10 24c6-1 12 0 17 3M54 16c-6-1-12 0-17 3M54 24c-6-1-12 0-17 3" stroke="#F6F2EA" stroke-width="2" stroke-linecap="round" fill="none"/></symbol>
  </defs></svg>`;

  // [símbolo, x, y, ancho, color, opacidad, profundidad(parallax), duración, retraso, clase, rotación inicial, final]
  const piezas = [
    ['s-casa', '-3%', '12%', 230, null, .34, 10, 17, .3, '', -3, 4],
    ['s-casa', '73%', '-4%', 250, null, .32, 12, 19, .6, '', 2, -4],
    ['s-casa', '85%', '34%', 140, null, .26, 8, 15, 1, '', -4, 3],
    ['s-casa', '2%', '70%', 210, null, .3, 10, 18, .8, '', 3, -3],
    ['s-casa', '40%', '84%', 160, null, .22, 7, 16, 1.2, '', -2, 4],
    ['s-mono', '87%', '60%', 120, '#37414A', .85, 9, 14, 1.1, '', -3, 5],
    ['s-sp', '14%', '16%', 30, COL.cie, .95, 18, 3.4, .5, 'titila'],
    ['s-sp', '23%', '58%', 34, COL.ter, .95, 16, 4.2, 1.3, 'titila'],
    ['s-sp', '78%', '14%', 46, COL.ter, .95, 18, 3.8, .9, 'titila'],
    ['s-sp', '70%', '70%', 38, COL.cie, .9, 14, 3.2, .2, 'titila'],
    ['s-sp', '6%', '48%', 20, COL.cie, .9, 14, 4.6, 1.6, 'titila'],
    ['s-sp', '92%', '86%', 22, COL.ter, .8, 14, 3.9, .7, 'titila'],
    ['s-st', '29%', '8%', 34, COL.ver, .5, 12, 11, .4, '', -8, 12],
    ['s-st', '66%', '44%', 26, COL.ver, .4, 10, 12, 1.2, '', 6, -14],
    ['s-lp', '8%', '30%', 26, COL.cie, .95, 14, 9, .6, '', 34, 42],
    ['s-lp', '14%', '78%', 24, COL.ter, .95, 13, 11, 1, '', 28, 36],
    ['s-lp', '80%', '24%', 26, COL.cie, .95, 15, 10, .4, '', 38, 30],
    ['s-lp', '95%', '47%', 26, '#37414A', .9, 12, 12, 1.4, '', 36, 44],
    ['s-lp', '20%', '44%', 22, COL.ver, .95, 14, 8, .9, '', 30, 22],
    ['s-lb', '17%', '82%', 64, COL.cie, .95, 14, 13, .8, '', -10, -2],
    ['s-lb', '62%', '86%', 62, COL.ver, .95, 14, 12, 1.1, '', 8, 14],
  ];
  const nodos = piezas.map(([sim, x, y, w, color, o, z, d, dl, cls, r0, r1]) => {
    const vb = { 's-casa': '0 -14 220 204', 's-mono': '0 -14 220 204', 's-lp': '0 0 20 72', 's-lb': '0 0 64 48' }[sim] || '0 0 24 24';
    return `<div class="p ${cls || ''}" style="--x:${x};--y:${y};--s:${w}px;${color ? `--c:${color};` : ''}--o:${o};--z:${z};--d:${d}s;--dl:${dl}s;${r0 !== undefined ? `--r0:${r0}deg;--r1:${r1}deg;` : ''}"><svg viewBox="${vb}"><use href="#${sim}"/></svg></div>`;
  }).join('');

  // La casa grande: cada bloque cae y se acomoda; al pasar el mouse brincan
  const grupos = [['base', 0, '-6deg'], ['cuarto', 1, '14deg'], ['azul', 2, '-12deg'], ['tri', 3, '18deg'], ['verde', 4, '8deg'], ['estrella', 5, '-30deg'], ['techo', 6, '10deg']];
  const heroe = `<div class="casa-heroe" aria-hidden="true"><svg viewBox="0 -14 220 204">${grupos.map(([k, i, rc]) => `<g class="pz ${k === 'estrella' ? 'estrella-g' : ''}" style="--i:${i};--rc:${rc}"><g class="hop">${col[k]}</g></g>`).join('')}</svg></div>`;

  cont.innerHTML = sprite + nodos;
  document.body.insertAdjacentHTML('beforeend', heroe);

  // Parallax suave con el puntero
  let raf = 0;
  window.addEventListener('pointermove', (e) => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      cont.style.setProperty('--mx', ((e.clientX / innerWidth - .5) * 2).toFixed(3));
      cont.style.setProperty('--my', ((e.clientY / innerHeight - .5) * 2).toFixed(3));
      raf = 0;
    });
  }, { passive: true });
}

// ============================================================================
// LÓGICA DE LOGIN Y REGISTRO (login.html)
// ============================================================================
function initLoginPage() {
  if (state.token && state.sessionToken) {
    window.location.href = 'index.html';
    return;
  }

  construirFondo();

  let modoRegistro = false;
  const authForm = document.getElementById('authForm');
  const toggleBtn = document.getElementById('toggleAuthMode');
  const registerFields = document.getElementById('registerFields');
  const authHeading = document.getElementById('authHeading');
  const authSubmitBtn = document.getElementById('authSubmitBtn');
  const authAlert = document.getElementById('authAlert');

  const msgPrevio = localStorage.getItem('didactia_login_msg');
  if (msgPrevio) {
    authAlert.textContent = msgPrevio;
    authAlert.classList.remove('d-none');
    localStorage.removeItem('didactia_login_msg');
  }

  toggleBtn.addEventListener('click', (e) => {
    e.preventDefault();
    modoRegistro = !modoRegistro;
    authAlert.classList.add('d-none');

    if (modoRegistro) {
      registerFields.classList.remove('d-none');
      authHeading.innerHTML = '¡Bienvenida a DidactIA!<br />Crea tu cuenta docente';
      authSubmitBtn.textContent = 'Registrarme gratis (7 días)';
      toggleBtn.textContent = 'Ya tengo una cuenta, ingresar';
    } else {
      registerFields.classList.add('d-none');
      authHeading.innerHTML = '¡Hola, Maestra!<br />Inicia sesión para planear';
      authSubmitBtn.textContent = 'Ingresar';
      toggleBtn.textContent = 'Crear una cuenta';
    }
  });

  document.getElementById('forgotPassLink').addEventListener('click', (e) => {
    e.preventDefault();
    authAlert.className = 'alert alert-warning py-2 px-3 rounded-4 small';
    authAlert.textContent = 'Contáctanos por soporte para restablecer tu contraseña de forma segura.';
    authAlert.classList.remove('d-none');
  });

  authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    authAlert.classList.add('d-none');

    const email = document.getElementById('authEmail').value.trim();
    const password = document.getElementById('authPassword').value;
    const nombre = document.getElementById('regNombre').value.trim();
    const grado_escolar = document.getElementById('regGrado').value;

    if (!email || !password || (modoRegistro && !nombre)) {
      authAlert.className = 'alert alert-danger py-2 px-3 rounded-4 small';
      authAlert.textContent = 'Por favor completa todos los campos requeridos.';
      authAlert.classList.remove('d-none');
      return;
    }

    authSubmitBtn.disabled = true;
    const textoOriginal = authSubmitBtn.textContent;
    authSubmitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Conectando...';

    try {
      const endpoint = modoRegistro ? '/auth/register' : '/auth/login';
      const payload = modoRegistro
        ? { nombre, email, password, grado_escolar }
        : { email, password };

      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Error de autenticación');
      }

      localStorage.setItem('didactia_token', data.token);
      localStorage.setItem('didactia_session_token', data.session_token);
      window.location.href = 'index.html';
    } catch (err) {
      authAlert.className = 'alert alert-danger py-2 px-3 rounded-4 small';
      authAlert.textContent = err.message;
      authAlert.classList.remove('d-none');
      authSubmitBtn.disabled = false;
      authSubmitBtn.textContent = textoOriginal;
    }
  });
}

// ============================================================================
// LÓGICA DEL DASHBOARD, CHAT Y VISTA PREVIA (index.html)
// ============================================================================
async function initDashboardPage() {
  bindDashboardEvents();
  await cargarDatosIniciales();
}

async function cargarDatosIniciales() {
  try {
    const res = await apiFetch('/dashboard/init');
    if (!res.ok) throw new Error('Error cargando panel');

    const data = await res.json();
    state.usuario = data.usuario;
    state.suscripcion = data.suscripcion;
    state.plan = data.plan;
    state.usoMensual = data.uso_mensual;
    state.plantillas = data.plantillas || [];
    state.guias = data.documentos_guia || [];
    state.sesiones = data.sesiones_chat || [];
    state.planeaciones = data.planeaciones || [];

    if (state.plantillas.length > 0 && !state.plantillaActivaId) {
      state.plantillaActivaId = state.plantillas[0].id;
    }

    renderizarPerfilYMembresia();
    renderizarPlantillas();
    renderizarGuias();
    renderizarHistorial();
    actualizarBotonGenerar();
  } catch (err) {
    console.error(err);
    mostrarToast('No se pudo sincronizar con el servidor.', 'danger');
  }
}

function renderizarPerfilYMembresia() {
  if (!state.usuario) return;

  document.getElementById('sidebarUserName').textContent = state.usuario.nombre;
  document.getElementById('sidebarUserGrade').textContent = state.usuario.grado_escolar || 'Docente';

  const badge = document.getElementById('badgeEstadoMembresia');
  const planInfo = document.getElementById('dropdownPlanInfo');

  if (state.usuario.rol === 'admin') {
    badge.textContent = 'Acceso Admin Ilimitado';
    planInfo.textContent = 'Plan Administrador';
  } else if (state.suscripcion) {
    const etiquetasEstado = {
      trial: 'Prueba Gratuita Activa',
      active: 'Membresía Activa',
      past_due: 'Pago Pendiente',
      canceled: 'Membresía Cancelada'
    };
    badge.textContent = etiquetasEstado[state.suscripcion.estado] || 'Membresía Activa';
    const nombrePlan = state.plan?.nombre || 'Plan Docente';
    const planesUsados = state.usoMensual?.planeaciones_generadas ?? 0;
    const limitePlanes = state.plan?.limite_planeaciones ?? '∞';
    planInfo.textContent = `${nombrePlan} (${planesUsados}/${limitePlanes} planeaciones)`;
  }
}

function renderizarPlantillas() {
  const contenedor = document.getElementById('listaPlantillas');
  if (state.plantillas.length === 0) {
    contenedor.innerHTML = `<div class="text-muted small">Sube tu primer formato (.docx, .xlsx o .pdf) arriba.</div>`;
    return;
  }

  contenedor.innerHTML = state.plantillas
    .map((p) => {
      const activa = p.id === state.plantillaActivaId ? 'active' : '';
      const icono =
        p.tipo_archivo === 'xlsx'
          ? '<i class="bi bi-file-earmark-excel text-success me-2"></i>'
          : '<i class="bi bi-file-earmark-word text-primary me-2"></i>';
      const badgePdf = p.origen_pdf ? '<span class="badge-pdf-word">PDF→Word</span>' : '';

      return `
        <div class="sidebar-item ${activa}" data-plantilla-id="${p.id}">
          <div class="text-truncate d-flex align-items-center">
            ${icono}
            <span class="text-truncate">${escapeHtml(p.nombre)}</span>
          </div>
          ${badgePdf}
        </div>
      `;
    })
    .join('');

  contenedor.querySelectorAll('.sidebar-item').forEach((el) => {
    el.addEventListener('click', () => {
      state.plantillaActivaId = Number(el.dataset.plantillaId);
      renderizarPlantillas();
      actualizarBotonGenerar();
    });
  });
}

function actualizarBotonGenerar() {
  const plantilla = state.plantillas.find((p) => p.id === state.plantillaActivaId);
  const nombreLabel = document.getElementById('nombrePlantillaActiva');
  const btnTexto = document.getElementById('textoBtnGenerar');

  if (!plantilla) {
    nombreLabel.textContent = 'Ninguna seleccionada';
    btnTexto.textContent = 'Vista Previa y Generar Word (.docx)';
    return;
  }

  nombreLabel.textContent = plantilla.nombre;
  if (plantilla.tipo_archivo === 'xlsx') {
    btnTexto.textContent = 'Vista Previa y Generar Excel (.xlsx)';
  } else {
    btnTexto.textContent = 'Vista Previa y Generar Word (.docx)';
  }
}

function renderizarGuias() {
  const contenedor = document.getElementById('listaGuias');
  if (state.guias.length === 0) {
    contenedor.innerHTML = `<div class="text-muted small fst-italic">Sin guías PDF cargadas</div>`;
    return;
  }

  contenedor.innerHTML = state.guias
    .map(
      (g) => `
      <div class="sidebar-item py-1">
        <div class="text-truncate small">
          <i class="bi bi-file-earmark-pdf text-danger me-2"></i>${escapeHtml(g.nombre)}
        </div>
      </div>
    `
    )
    .join('');
}

function renderizarHistorial() {
  const contChats = document.getElementById('listaHistorialChats');
  const contPlanes = document.getElementById('listaHistorialPlaneaciones');

  if (state.sesiones.length === 0) {
    contChats.innerHTML = `<div class="text-muted small fst-italic">Aún no hay conversaciones</div>`;
  } else {
    contChats.innerHTML = state.sesiones
      .map(
        (s) => `
        <div class="sidebar-item ${s.id === state.sesionActivaId ? 'active' : ''}" data-sesion-id="${s.id}">
          <span class="text-truncate small">${escapeHtml(s.titulo)}</span>
        </div>
      `
      )
      .join('');

    contChats.querySelectorAll('.sidebar-item').forEach((el) => {
      el.addEventListener('click', () => cargarMensajesSesion(Number(el.dataset.sesionId)));
    });
  }

  if (state.planeaciones.length === 0) {
    contPlanes.innerHTML = `<div class="text-muted small fst-italic">Sin documentos generados</div>`;
  } else {
    contPlanes.innerHTML = state.planeaciones
      .map(
        (pl) => `
        <div class="sidebar-item" data-download-plan-id="${pl.id}" title="Clic para volver a descargar">
          <span class="text-truncate small">
            <i class="bi bi-download text-success me-1"></i> ${escapeHtml(pl.titulo)}
          </span>
          <span class="badge bg-secondary-subtle text-dark" style="font-size:0.65rem;">.${pl.tipo_archivo}</span>
        </div>
      `
      )
      .join('');

    contPlanes.querySelectorAll('.sidebar-item').forEach((el) => {
      el.addEventListener('click', () => descargarPlaneacionHistorial(Number(el.dataset.downloadPlanId)));
    });
  }
}

async function cargarMensajesSesion(sesionId) {
  try {
    const res = await apiFetch(`/sesiones/${sesionId}/mensajes`);
    if (!res.ok) throw new Error();
    const data = await res.json();

    state.sesionActivaId = sesionId;
    if (data.sesion?.plantilla_id) {
      state.plantillaActivaId = data.sesion.plantilla_id;
      renderizarPlantillas();
      actualizarBotonGenerar();
    }
    renderizarHistorial();

    const container = document.getElementById('chatMessagesContainer');
    container.innerHTML = '';
    data.mensajes.forEach((m) => agregarBurbujaChat(m.rol, m.contenido));
  } catch {
    mostrarToast('No se pudieron cargar los mensajes de esa sesión.', 'danger');
  }
}

function agregarBurbujaChat(rol, texto) {
  const container = document.getElementById('chatMessagesContainer');
  const row = document.createElement('div');
  row.className = `msg-row ${rol === 'user' ? 'user' : 'model'}`;

  if (rol === 'user') {
    const iniciales = (state.usuario?.nombre || 'M')
      .split(' ')
      .map((n) => n[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();

    row.innerHTML = `
      <div class="bubble-user">${escapeHtml(texto).replace(/\n/g, '<br>')}</div>
      <div class="avatar-user-initials">${iniciales}</div>
    `;
  } else {
    row.innerHTML = `
      <img src="assets/img/avatar-vero.png" alt="Profe Vero" class="avatar-chat" />
      <div class="bubble-model">${formatearTextoProfeVero(texto)}</div>
    `;
  }

  container.appendChild(row);
  container.scrollTop = container.scrollHeight;
}

function mostrarIndicadorEscribiendo() {
  const container = document.getElementById('chatMessagesContainer');
  const div = document.createElement('div');
  div.id = 'typingIndicatorRow';
  div.className = 'msg-row';
  div.innerHTML = `
    <img src="assets/img/avatar-vero.png" alt="Profe Vero" class="avatar-chat" />
    <div class="bubble-model py-2 px-3">
      <div class="typing-dots"><span></span><span></span><span></span></div>
    </div>
  `;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function quitarIndicadorEscribiendo() {
  const el = document.getElementById('typingIndicatorRow');
  if (el) el.remove();
}

// ============================================================================
// EVENTOS DE INTERFAZ (CHAT, SUBIDAS, VISTA PREVIA Y DESCARGA)
// ============================================================================
function bindDashboardEvents() {
  // Logout
  document.getElementById('btnLogout').addEventListener('click', () => cerrarSesionLocal());

  // Nuevo chat
  document.getElementById('btnNuevaSesion').addEventListener('click', () => {
    state.sesionActivaId = null;
    renderizarHistorial();
    const container = document.getElementById('chatMessagesContainer');
    container.innerHTML = `
      <div class="msg-row">
        <img src="assets/img/avatar-vero.png" alt="Profe Vero" class="avatar-chat" />
        <div class="bubble-model">
          ¡Empecemos una planeación nueva! ¿Qué tema, campo formativo o proyecto quieres trabajar hoy?
        </div>
      </div>
    `;
  });

  // Tabs de Historial
  const tabChats = document.getElementById('tabHistChats');
  const tabPlanes = document.getElementById('tabHistPlanes');
  tabChats.addEventListener('click', () => {
    tabChats.className = 'btn btn-dark py-0 px-2';
    tabPlanes.className = 'btn btn-outline-dark py-0 px-2';
    document.getElementById('listaHistorialChats').classList.remove('d-none');
    document.getElementById('listaHistorialPlaneaciones').classList.add('d-none');
  });
  tabPlanes.addEventListener('click', () => {
    tabPlanes.className = 'btn btn-dark py-0 px-2';
    tabChats.className = 'btn btn-outline-dark py-0 px-2';
    document.getElementById('listaHistorialPlaneaciones').classList.remove('d-none');
    document.getElementById('listaHistorialChats').classList.add('d-none');
  });

  // Subir Plantilla (.docx, .xlsx, .pdf)
  const inputPlantilla = document.getElementById('inputPlantillaFile');
  document.getElementById('btnSubirFormato').addEventListener('click', () => inputPlantilla.click());
  inputPlantilla.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const btn = document.getElementById('btnSubirFormato');
    const htmlOriginal = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Analizando formato...';

    try {
      const formData = new FormData();
      formData.append('archivo', file);

      const res = await apiFetch('/plantillas/subir', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Error subiendo plantilla');

      state.plantillas.unshift(data.plantilla);
      state.plantillaActivaId = data.plantilla.id;
      renderizarPlantillas();
      actualizarBotonGenerar();
      mostrarToast(`¡Formato "${data.plantilla.nombre}" listo para usarse!`, 'success');
    } catch (err) {
      mostrarToast(err.message, 'danger');
    } finally {
      btn.disabled = false;
      btn.innerHTML = htmlOriginal;
      inputPlantilla.value = '';
    }
  });

  // Subir Guía SEP (.pdf)
  const inputGuia = document.getElementById('inputGuiaFile');
  document.getElementById('btnSubirGuia').addEventListener('click', () => inputGuia.click());
  inputGuia.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    mostrarToast('Subiendo documento guía SEP a Profe Vero...', 'dark');
    try {
      const formData = new FormData();
      formData.append('archivo', file);

      const res = await apiFetch('/guias/subir', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error subiendo guía');

      state.guias.unshift(data.guia);
      renderizarGuias();
      mostrarToast(`Guía "${data.guia.nombre}" conectada al contexto de Profe Vero.`, 'success');
    } catch (err) {
      mostrarToast(err.message, 'danger');
    } finally {
      inputGuia.value = '';
    }
  });

  // Chips Rápidos
  document.querySelectorAll('.chip-btn').forEach((chip) => {
    chip.addEventListener('click', () => {
      const input = document.getElementById('chatInput');
      input.value = chip.dataset.prompt;
      document.getElementById('chatForm').dispatchEvent(new Event('submit'));
    });
  });

  // [MODIFICADO: Líneas 393-489] Envío de Mensaje de Chat con Streaming (ReadableStream + AbortController)
  document.getElementById('chatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('chatInput');
    const texto = input.value.trim();
    if (!texto) return;

    input.value = '';
    agregarBurbujaChat('user', texto);
    mostrarIndicadorEscribiendo();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 45000);

    let burbujaTextoEl = null;
    let textoAcumulado = '';

    try {
      const res = await apiFetch('/chat', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          sesion_id: state.sesionActivaId,
          plantilla_id: state.plantillaActivaId,
          mensaje: texto
        })
      });

      if (!res.ok) {
        quitarIndicadorEscribiendo();
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || 'Error en el chat');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lineas = buffer.split('\n\n');
        buffer = lineas.pop() || '';

        for (const linea of lineas) {
          if (!linea.startsWith('data: ')) continue;
          const evento = JSON.parse(linea.slice(6));

          if (evento.type === 'meta' && !state.sesionActivaId && evento.sesion) {
            state.sesionActivaId = evento.sesion.id;
            state.sesiones.unshift(evento.sesion);
            renderizarHistorial();
          }

          if (evento.type === 'chunk') {
            if (!burbujaTextoEl) {
              quitarIndicadorEscribiendo();
              const container = document.getElementById('chatMessagesContainer');
              const row = document.createElement('div');
              row.className = 'msg-row model';
              row.innerHTML = `
                <img src="assets/img/avatar-vero.png" alt="Profe Vero" class="avatar-chat" />
                <div class="bubble-model"></div>
              `;
              container.appendChild(row);
              burbujaTextoEl = row.querySelector('.bubble-model');
            }
            textoAcumulado += evento.text;
            burbujaTextoEl.innerHTML = formatearTextoProfeVero(textoAcumulado);
            const container = document.getElementById('chatMessagesContainer');
            container.scrollTop = container.scrollHeight;
          }

          if (evento.type === 'done' && evento.uso_mensual) {
            state.usoMensual = evento.uso_mensual;
          }

          if (evento.type === 'error') {
            throw new Error(evento.message);
          }
        }
      }
    } catch (err) {
      quitarIndicadorEscribiendo();
      const msg = err.name === 'AbortError'
        ? 'La respuesta tardó demasiado. Intenta de nuevo.'
        : err.message;
      mostrarToast(msg, 'danger');
    } finally {
      clearTimeout(timeoutId);
    }
  });

  // Abrir Modal de Vista Previa Antes de Descargar
  const abrirVistaPrevia = async () => {
    if (!state.plantillaActivaId) {
      mostrarToast('Primero sube o selecciona una plantilla en el menú izquierdo.', 'warning');
      return;
    }
    if (!state.sesionActivaId) {
      mostrarToast('Platica primero con Profe Vero sobre tu planeación antes de generar el archivo.', 'warning');
      return;
    }

    const modalEl = document.getElementById('modalVistaPrevia');
    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    const loader = document.getElementById('previewLoader');
    const sheetContainer = document.getElementById('previewSheetContainer');

    loader.classList.remove('d-none');
    sheetContainer.classList.add('d-none');
    modal.show();

    try {
      const res = await apiFetch('/previsualizar-documento', {
        method: 'POST',
        body: JSON.stringify({
          sesion_id: state.sesionActivaId,
          plantilla_id: state.plantillaActivaId
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Error al previsualizar');

      state.datosPreviewActuales = data.datos_estructurados;
      const plantilla = data.plantilla;

      document.getElementById('previewFormatoBadge').textContent = `FORMATO .${plantilla.tipo_archivo.toUpperCase()}`;
      document.getElementById('previewPlantillaTitulo').textContent = plantilla.nombre;
      document.getElementById('textoBtnConfirmarDescarga').textContent = `Confirmar y Descargar (.${plantilla.tipo_archivo})`;

      const formCampos = document.getElementById('formCamposPreview');
      formCampos.innerHTML = Object.entries(data.datos_estructurados)
        .map(([llave, valor]) => {
          const meta = plantilla.esquema_campos[llave];
          const etiqueta = typeof meta === 'string' ? meta : meta?.etiqueta || llave;
          const coordInfo = typeof meta === 'object' && meta.coordenada ? `<span>Celda ${meta.coordenada}</span>` : '';

          return `
            <div class="preview-field-card">
              <label class="preview-field-label" for="prev_${llave}">
                <span>${escapeHtml(etiqueta)}</span>
                ${coordInfo}
              </label>
              <textarea
                id="prev_${llave}"
                name="${llave}"
                class="preview-field-textarea"
                rows="3"
              >${escapeHtml(valor || '')}</textarea>
            </div>
          `;
        })
        .join('');

      loader.classList.add('d-none');
      sheetContainer.classList.remove('d-none');
    } catch (err) {
      modal.hide();
      mostrarToast(err.message, 'danger');
    }
  };

  document.getElementById('btnAbrirVistaPrevia').addEventListener('click', abrirVistaPrevia);
  document.getElementById('btnAbrirVistaPreviaMobile').addEventListener('click', abrirVistaPrevia);

  // Confirmar y Descargar Documento Final desde el Modal
  document.getElementById('btnConfirmarDescargar').addEventListener('click', async () => {
    const btn = document.getElementById('btnConfirmarDescargar');
    const htmlOriginal = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Generando archivo...';

    try {
      const formCampos = document.getElementById('formCamposPreview');
      const datosConfirmados = {};
      formCampos.querySelectorAll('textarea').forEach((ta) => {
        datosConfirmados[ta.name] = ta.value;
      });

      const res = await apiFetch('/generar-documento', {
        method: 'POST',
        body: JSON.stringify({
          sesion_id: state.sesionActivaId,
          plantilla_id: state.plantillaActivaId,
          datos_confirmados: datosConfirmados
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || 'No se pudo generar el documento');
      }

      // Extraer nombre de archivo desde Content-Disposition
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="(.+?)"/);
      const filename = match ? match[1] : 'Planeacion_DidactIA.docx';

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);

      bootstrap.Modal.getInstance(document.getElementById('modalVistaPrevia')).hide();
      mostrarToast('¡Planeación generada y descargada con éxito!', 'success');
      await cargarDatosIniciales();
    } catch (err) {
      mostrarToast(err.message, 'danger');
    } finally {
      btn.disabled = false;
      btn.innerHTML = htmlOriginal;
    }
  });
}

async function descargarPlaneacionHistorial(planId) {
  try {
    mostrarToast('Descargando planeación guardada...', 'dark');
    const res = await apiFetch(`/planeaciones/${planId}/descargar`);
    if (!res.ok) throw new Error('No se pudo descargar');

    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="(.+?)"/);
    const filename = match ? match[1] : 'Planeacion_Historial.docx';

    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  } catch (err) {
    mostrarToast(err.message, 'danger');
  }
}

// ============================================================================
// UTILIDADES DE FORMATO Y SEGURIDAD XSS
// ============================================================================
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatearTextoProfeVero(texto) {
  let html = escapeHtml(texto);
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\n/g, '<br>');
  return html;
}


// ============================================================================
// ENLACE MÍNIMO DIDACTIA v2.0 (MÓDULOS ADITIVOS + RECUPERACIÓN DE CONTRASEÑA)
// ============================================================================
(function initDidactIAv2Bridge() {
  const sanitizeV2 = (dirty) =>
    window.DOMPurify && typeof window.DOMPurify.sanitize === 'function'
      ? window.DOMPurify.sanitize(String(dirty || ''))
      : String(dirty || '');

  // 1. Sanitizar con DOMPurify el formateador de texto del chat
  const _baseFormatearTexto = formatearTextoProfeVero;
  formatearTextoProfeVero = function (texto) {
    return sanitizeV2(_baseFormatearTexto(texto));
  };

  // 2. Evitar redirección automática en login.html si viene ?reset_token=
  const urlParams = new URLSearchParams(window.location.search);
  const resetTokenParam = (urlParams.get('reset_token') || '').trim();
  if (resetTokenParam && document.getElementById('authForm')) {
    state.token = null;
    state.sessionToken = null;
  }

  // 3. Interceptor 403 SUBSCRIPTION_OR_LIMIT_BLOCKED -> Modal Checkout CoDi
  const _baseApiFetch = apiFetch;
  apiFetch = async function (endpoint, options = {}) {
    const response = await _baseApiFetch(endpoint, options);
    if (response.status === 403) {
      const errData = await response.clone().json().catch(() => ({}));
      if (
        errData.error === 'SUBSCRIPTION_OR_LIMIT_BLOCKED' ||
        errData.error === 'PLAN_UPGRADE_REQUIRED'
      ) {
        window.DidactIAModules?.checkoutCodi?.handleBlockedError(errData);
      }
    }
    return response;
  };

  // 4. Sincronizar hooks del dashboard con los módulos v2.0
  const _baseRenderizarGuias = renderizarGuias;
  renderizarGuias = function () {
    if (window.DidactIAModules?.gruposAlumnos?._initialized) {
      window.DidactIAModules.gruposAlumnos.renderAcervoSidebar();
      return;
    }
    _baseRenderizarGuias();
  };

  const _baseActualizarBotonGenerar = actualizarBotonGenerar;
  actualizarBotonGenerar = function () {
    _baseActualizarBotonGenerar();
    window.DidactIAModules?.hojaGuiadaSSE?.onPlantillaCambiada?.();
  };

  const _baseRenderizarPerfil = renderizarPerfilYMembresia;
  renderizarPerfilYMembresia = function () {
    _baseRenderizarPerfil();
    window.DidactIAModules?.checkoutCodi?.onDashboardData?.(state);
  };

  const _baseCargarMensajesSesion = cargarMensajesSesion;
  cargarMensajesSesion = async function (sesionId) {
    await _baseCargarMensajesSesion(sesionId);
    const container = document.getElementById('chatMessagesContainer');
    const textos = Array.from(container?.querySelectorAll('.bubble-model') || []).map((el) => ({
      rol: 'model',
      contenido: el.innerText || el.textContent || ''
    }));
    window.DidactIAModules?.hojaGuiadaSSE?.onSesionCargada?.(textos);
  };

  const _baseCargarDatosIniciales = cargarDatosIniciales;
  cargarDatosIniciales = async function () {
    await _baseCargarDatosIniciales();
    const mods = window.DidactIAModules || {};
    await mods.gruposAlumnos?.onDashboardData?.(state);
    mods.hojaGuiadaSSE?.onDashboardData?.(state);
    mods.checkoutCodi?.onDashboardData?.(state);
    mods.onboardingTour?.onDashboardData?.(state);
  };

  // 5. Flujo Forgot / Reset Password en login.html
  function wireLoginPasswordRecovery() {
    const authForm = document.getElementById('authForm');
    const forgotForm = document.getElementById('forgotPasswordForm');
    const resetForm = document.getElementById('resetPasswordForm');
    const forgotLink = document.getElementById('forgotPassLink');
    if (!authForm || !forgotLink) return;

    const mostrarVistaLogin = (vista) => {
      authForm.classList.toggle('d-none', vista !== 'login');
      forgotForm?.classList.toggle('d-none', vista !== 'forgot');
      resetForm?.classList.toggle('d-none', vista !== 'reset');
    };

    document.addEventListener(
      'click',
      (e) => {
        const hit = e.target?.closest?.('#forgotPassLink');
        if (!hit) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (!forgotForm) return;
        const currentEmail = document.getElementById('authEmail')?.value.trim() || '';
        const forgotEmailInput = document.getElementById('forgotPassEmail');
        if (forgotEmailInput && currentEmail) forgotEmailInput.value = currentEmail;
        document.getElementById('forgotPassAlert')?.classList.add('d-none');
        mostrarVistaLogin('forgot');
        forgotEmailInput?.focus();
      },
      true
    );

    document.getElementById('btnVolverLoginForgot')?.addEventListener('click', () => {
      mostrarVistaLogin('login');
    });

    document.getElementById('btnVolverLoginReset')?.addEventListener('click', () => {
      window.history.replaceState({}, document.title, window.location.pathname);
      mostrarVistaLogin('login');
    });

    const btnVerReset = document.getElementById('verResetPass');
    const inpResetNew = document.getElementById('resetNewPassword');
    btnVerReset?.addEventListener('click', () => {
      if (!inpResetNew) return;
      const esPass = inpResetNew.type === 'password';
      inpResetNew.type = esPass ? 'text' : 'password';
      btnVerReset.innerHTML = sanitizeV2(
        esPass ? '<i class="bi bi-eye-slash"></i>' : '<i class="bi bi-eye"></i>'
      );
    });

    forgotForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('forgotPassEmail')?.value.trim();
      const alertEl = document.getElementById('forgotPassAlert');
      const submitBtn = document.getElementById('forgotPassSubmitBtn');
      if (!alertEl || !submitBtn) return;

      if (!email) {
        alertEl.className = 'alert alert-danger py-2 px-3 rounded-4 small';
        alertEl.textContent = 'Ingresa tu correo electrónico.';
        alertEl.classList.remove('d-none');
        return;
      }

      submitBtn.disabled = true;
      const originalTxt = submitBtn.textContent;
      submitBtn.innerHTML = sanitizeV2(
        '<span class="spinner-border spinner-border-sm me-2"></span>Enviando enlace...'
      );

      try {
        const res = await fetch(`${API_BASE}/auth/forgot-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || data.error || 'No se pudo procesar la solicitud.');
        }

        alertEl.className = 'alert alert-success py-2 px-3 rounded-4 small';
        alertEl.textContent =
          data.message ||
          'Si el correo está registrado, recibirás un enlace para restablecer tu contraseña (vigente por 30 minutos).';
        alertEl.classList.remove('d-none');
      } catch (err) {
        alertEl.className = 'alert alert-danger py-2 px-3 rounded-4 small';
        alertEl.textContent = err.message;
        alertEl.classList.remove('d-none');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalTxt;
      }
    });

    resetForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nueva_password = document.getElementById('resetNewPassword')?.value || '';
      const confirmar = document.getElementById('resetConfirmPassword')?.value || '';
      const alertEl = document.getElementById('resetPassAlert');
      const submitBtn = document.getElementById('resetPassSubmitBtn');
      if (!alertEl || !submitBtn) return;

      if (nueva_password.length < 8) {
        alertEl.className = 'alert alert-danger py-2 px-3 rounded-4 small';
        alertEl.textContent = 'La nueva contraseña debe tener al menos 8 caracteres.';
        alertEl.classList.remove('d-none');
        return;
      }
      if (nueva_password !== confirmar) {
        alertEl.className = 'alert alert-danger py-2 px-3 rounded-4 small';
        alertEl.textContent = 'Las contraseñas no coinciden. Verifícalas.';
        alertEl.classList.remove('d-none');
        return;
      }

      submitBtn.disabled = true;
      const originalTxt = submitBtn.textContent;
      submitBtn.innerHTML = sanitizeV2(
        '<span class="spinner-border spinner-border-sm me-2"></span>Actualizando...'
      );

      try {
        const res = await fetch(`${API_BASE}/auth/reset-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: resetTokenParam, nueva_password })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || data.error || 'El enlace expiró o no es válido.');
        }

        localStorage.removeItem('didactia_token');
        localStorage.removeItem('didactia_session_token');
        window.history.replaceState({}, document.title, window.location.pathname);

        mostrarVistaLogin('login');
        const authAlert = document.getElementById('authAlert');
        if (authAlert) {
          authAlert.className = 'alert alert-success py-2 px-3 rounded-4 small';
          authAlert.textContent =
            data.message || '¡Contraseña actualizada! Ya puedes iniciar sesión con tu nueva clave.';
          authAlert.classList.remove('d-none');
        }
      } catch (err) {
        alertEl.className = 'alert alert-danger py-2 px-3 rounded-4 small';
        alertEl.textContent = err.message;
        alertEl.classList.remove('d-none');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalTxt;
      }
    });

    if (resetTokenParam && resetForm) {
      mostrarVistaLogin('reset');
      inpResetNew?.focus();
    }
  }

  // 6. Inicialización de módulos al montar DOM
  document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('authForm')) {
      wireLoginPasswordRecovery();
      return;
    }

    const ctx = {
      state,
      API_BASE,
      get apiFetch() {
        return apiFetch;
      },
      mostrarToast,
      get cargarDatosIniciales() {
        return cargarDatosIniciales;
      },
      get renderizarPlantillas() {
        return renderizarPlantillas;
      },
      get renderizarGuias() {
        return renderizarGuias;
      },
      get renderizarHistorial() {
        return renderizarHistorial;
      },
      get renderizarPerfilYMembresia() {
        return renderizarPerfilYMembresia;
      },
      get actualizarBotonGenerar() {
        return actualizarBotonGenerar;
      },
      agregarBurbujaChat,
      mostrarIndicadorEscribiendo,
      quitarIndicadorEscribiendo
    };

    window.DidactIAApp = ctx;
    const mods = window.DidactIAModules || {};
    mods.gruposAlumnos?.init?.(ctx);
    mods.hojaGuiadaSSE?.init?.(ctx);
    mods.checkoutCodi?.init?.(ctx);
    mods.onboardingTour?.init?.(ctx);
  });
})();
