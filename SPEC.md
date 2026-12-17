# SPEC.md — DidactIA v2.0 (Plataforma SaaS Educativa Multi-Agente)

## 1. Visión General y Reglas de Ejecución para Agentes
* **Producto:** **DidactIA** (con el personaje asistente **Profe Vero**), SaaS educativo dirigido a docentes de educación básica en México (**Preescolar, Primaria y Secundaria — Fases 2 a 6 de la Nueva Escuela Mexicana**).
* **Stack Base:** Node.js + Express (procesamiento 100% en `Buffer` en memoria para Railway/Render), Supabase (PostgreSQL + Storage privado `didactia-files`), Google GenAI SDK (`@google/genai`) y Frontend en HTML + Bootstrap 5 + JS vanilla.
* **Motor de IA Principal:** `gemini-3.5-flash-lite` (`GEMINI_MODEL=gemini-3.5-flash-lite`) como modelo principal para chat ultrarrápido y bajo costo (con `thinkingBudget: 0` en conversación, streaming SSE y respaldo automático entre modelos ante picos de demanda).
* **Reglas Estrictas de Ejecución:**
  1. **Reporte obligatorio de infraestructura:** Al finalizar la implementación, el agente backend debe entregar un resumen explícito listando: (a) las migraciones SQL ejecutadas o pendientes en Supabase y (b) cualquier variable de entorno nueva que deba agregarse al `.env` (ej. `CODI_WEBHOOK_SECRET`, `CRON_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`).
  2. **Integridad de Esquema:** Las tablas base usan `SERIAL PRIMARY KEY` (`INT`). Toda nueva tabla debe referenciar `usuarios(id)` como `INT` (nunca `UUID`).
  3. **Preservación de Frontend:** No reemplazar ni reescribir desde cero `frontend/app.js`, `frontend/index.html`, `frontend/login.html` ni `frontend/styles.css`. Realizar **únicamente inyecciones aditivas y quirúrgicas** (módulos JS independientes en `frontend/modules/` con enlace mínimo al final de `app.js`) conservando intacta la paleta (Crema `#F6F2EA`, Grafito `#37414A`, Terracota `#E86A33`, Verde `#76B82A`), tipografía `Plus Jakarta Sans`, activos locales (`logo-didactia.png`, `avatar-vero.png`, `profe-vero-login.png`) y las animaciones/fondos actuales de `app.js`.
  4. **Cero generación de imágenes con IA:** No implementar endpoints ni llamadas de generación de imágenes (`limite_imagenes` e `imagenes_generadas` se mantienen en 0). En su lugar, Profe Vero sugiere términos exactos de búsqueda audiovisual en YouTube y gráfica en Pinterest/Google.
  5. **Cuentas de Prueba Interna:** Las cuentas con `rol = 'admin'` (como la del fundador y la de su tía Vero durante su semana de prueba en fuego real) operan sin límites de cuota ni bloqueos de suscripción.

---

## 2. Arquitectura Multi-Agente y Estrategia en Deska
Se evoluciona el backend de un solo endpoint monolítico hacia **4 agentes especializados** bajo un orquestador, ejecutados en Deska con **3 agentes en paralelo + 1 sesión de integración**:
* **Agente 1 (Datos, Seguridad y Pagos):** Migraciones SQL (`INT`/`SERIAL`), políticas RLS, los 7 candados de seguridad, recuperación de contraseña y módulo de pagos CoDi / SPEI.
* **Agente 2 (Orquestador Multi-Agente y Documentos):**
  * **Agente Copiloto (`gemini-3.5-flash-lite` + SSE):** Charla libre y natural en tiempo real con `thinkingBudget: 0` y emisión de eventos `chunk` (texto en vivo) y `tool_event` (actualiza un campo de la Hoja Guiada, sugiere un recurso de YouTube o marca listo un bloque).
  * **Agente Bibliotecario (RAG / Files API):** Gestiona y vigila las vigencias de los PDFs normativos cargados por cada docente (**tope de 3 PDFs activos simultáneamente** por sesión con indicador `X/3` en el sidebar).
  * **Agente Anatomista Documental / Reciclador:** Mapea tanto plantillas oficiales vacías (`.docx`, `.xlsx`, `.pdf` → Word) como planeaciones previas ya llenas para reciclarlas y adaptarlas, matrices de rúbricas, formatos de fichas descriptivas e informes para dirección (`informe_direccion`).
  * **Agente Evaluador y Ensamblador:** Cruza las actividades de los 15 días con la matriz de evaluación, construye el Cuadernillo de Anexos `.docx` determinista y rellena las Fichas Descriptivas e Informes para la Directora.
* **Agente 3 (Frontend Modular):** Módulos JS independientes en `frontend/modules/` (incluyendo `onboarding-tour.js`) con inyección mínima al final de `app.js` para preservar la UI y animaciones de fondo existentes.

---

## 3. Esquema de Base de Datos (Supabase PostgreSQL) y Storage

### 3.1 Tablas Existentes (Respetar estructura y datos)
* `usuarios`: `id` (SERIAL), `nombre`, `email`, `password_hash`, `rol` (`'maestra' | 'admin'`), `grado_escolar`, `session_token`, `onboarding_completado` (`BOOLEAN DEFAULT FALSE`), `created_at`
* `planes`: `id` (SERIAL), `nombre`, `precio_mxn`, `limite_planeaciones`, `limite_mensajes_ia`, `limite_grupos` (default 1), `limite_plantillas` (default 3), `permite_pdf_a_word`, `mp_plan_id`
* `suscripciones`: `id`, `usuario_id`, `plan_id`, `estado` (`'trial' | 'active' | 'past_due' | 'canceled'`), `proveedor_sub_id`, `fecha_inicio`, `fecha_vencimiento`, `updated_at`
* `uso_mensual`: `id`, `usuario_id`, `mes_anio` (`'YYYY-MM'`), `planeaciones_generadas`, `mensajes_enviados`, `imagenes_generadas` (`UNIQUE(usuario_id, mes_anio)`)
* *(Tablas base adicionales: `plantillas`, `documentos_guia`, `sesiones_chat`, `mensajes_chat`, `planeaciones`)*

### 3.2 Migraciones Nuevas / Extensiones Requeridas
* **`grupos_docente` (Multinivel):** `id`, `usuario_id`, `nombre_grupo`, `nivel_educativo` (`'Preescolar' | 'Primaria' | 'Secundaria'`), `fase_nem` (`'Fase 2'` a `'Fase 6'`), `grado`, `asignatura` (opcional), `notas_contexto`, `activo`, `created_at`.
* **`alumnos`:** `id`, `grupo_id`, `usuario_id`, `nombre_completo` (nombres y apellidos reales, sin alias), `observaciones_diagnostico`, `created_at`.
* **`documentos_guia` (Mi Acervo Didáctico / Base Curricular Actualizable):** Agregar `categoria` (`'normativa_sep' | 'programa_analitico' | 'lista_alumnos' | 'formato_ficha'`), `rol_curricular` (`'marco_nacional' | 'codiseno_escuela'`), `ciclo_vigencia`, `activo_en_sesion` (`BOOLEAN`), `hash_sha256` (`VARCHAR(64)`).
* **`plantillas`:** Agregar `tipo_plantilla` (`'planeacion' | 'rubrica' | 'ficha_descriptiva' | 'informe_direccion'`) y `es_planeacion_base` (`BOOLEAN`).
* **`planeaciones`:** Agregar `grupo_id`, `planeacion_padre_id` (para ligar rúbricas, anexos, fichas e informes a su quincena), `tipo_entregable` (`'planeacion' | 'rubrica' | 'anexos' | 'ficha_descriptiva' | 'informe_direccion'`), `es_planeacion_base_compartida` (`BOOLEAN`), `hash_contenido` (`VARCHAR(64)` SHA-256 para evitar cobros/duplicados).
* **`fichas_descriptivas`:** `id`, `usuario_id`, `grupo_id`, `alumno_id` (`NULL` si es grupal), `plantilla_id`, `periodo`, `contenido_json` (`JSONB`), `ruta_storage`, `created_at`.
* **`intentos_pago_codi`:** `id`, `usuario_id`, `plan_id`, `referencia_codi` (`UNIQUE`), `monto_mxn`, `estado` (`'pending' | 'paid' | 'expired' | 'failed'`), `qr_payload`, `deep_link_movil`, `clabe_spei_respaldo`, `webhook_raw` (`JSONB`), `created_at`, `paid_at`.
* **`password_resets`:** `id`, `usuario_id`, `token_hash` (`VARCHAR(64) UNIQUE`), `expira_at`, `usado` (`BOOLEAN DEFAULT FALSE`), `created_at`.

### 3.3 Storage, Retención y Keep-Alive
* **Bucket privado `didactia-files`:** Estructura `documentos/{usuario_id}/{plantillas|guias|planeaciones|anexos|fichas}/`.
* **Política de retención:** Purgar `mensajes_chat` de sesiones cerradas con más de 90 días cuya planeación ya esté respaldada en `planeaciones.contenido_json`.
* **Keep-Alive Supabase:** Endpoint `GET /api/health/keep-alive` protegido por header `X-Cron-Secret` que ejecuta `SELECT id FROM planes LIMIT 1` para evitar la pausa por 7 días de inactividad en Supabase Free Tier.

---

## 4. Funcionalidades y Flujo de Trabajo Completo

1. **Gestión de Cuentas, Sesión Única y Tour Visual de Accesibilidad:**
   * Login/registro con `bcrypt`, JWT y candado de sesión única (`session_token`).
   * **Onboarding Tour Visual (`frontend/modules/onboarding-tour.js`):** Se dispara automáticamente en cuentas nuevas (`onboarding_completado = false`) y se puede reabrir desde el botón `?`. Recorrido guiado de 4 pasos (Selector de Grupo, Subir Formato / Acervo `X/3`, Chat + Hoja Guiada Dividida, Vista Previa y Descargas) con botones grandes, navegación por teclado y toggle de tamaño de fuente (`A / A+`).
   * Selector rápido en la barra superior para alternar entre grupos (`grupos_docente`) y lista de alumnos importada (`.xlsx`, `.docx`, `.pdf`) o capturada manualmente con nombres reales y observaciones diagnósticas.
2. **Mi Acervo Didáctico (Base Curricular Actualizable):**
   * Clasificación en *Marco Nacional (SEP / Plan Sintético)* vs. *Contexto Escolar / Codiseño (Programa Analítico)*, listas de alumnos y formatos de fichas descriptivas.
   * Límite de **máximo 3 PDFs activos simultáneamente** por sesión de chat (indicador `X/3` en sidebar) para garantizar baja latencia y bajo costo.
3. **Anatomía y Reciclaje de Formatos:**
   * Carga de plantillas oficiales vacías (`.docx`, `.xlsx`, `.pdf` → `.docx` editable) respetando tablas, márgenes y logotipos.
   * **Modo "Reciclar / Adaptar Planeación":** Subida de una planeación previa/comprada para extraer su estructura y adaptarla a otro grado, tema o calendario (contemplando días inhábiles y Consejo Técnico Escolar).
   * **Informes para Dirección (`informe_direccion`):** Reutiliza el motor de plantillas para rellenar automáticamente el informe oficial de la directora cruzando rúbricas, planeaciones y observaciones de alumnos.
4. **Experiencia Híbrida (Chat Libre + Asistente Proactivo + Pantalla Dividida Viva):**
   * Arranque dual en chat nuevo (*Empezar desde cero* vs. *Adaptar planeación existente*).
   * **Chat Híbrido:** La maestra puede conversar libremente con Profe Vero (lluvia de ideas, cuentos, canciones, consejos) mientras el Agente Copiloto (`gemini-3.5-flash-lite` + SSE) mantiene el contexto de los PDFs activos y va iluminando en verde los bloques de la **Hoja Guiada** a la derecha (pestaña flotante con contador en móvil). Al exportar, el sistema extrae **únicamente** lo que corresponde a las celdas del formato oficial.
   * Continuidad entre quincenas (retomando alumnos en *"Requiere apoyo"* de la rúbrica anterior) y **Planeación Base Compartida** para Secundaria (ajustes por grupo A, B, C sin descontar múltiples planeaciones).
5. **Modal de Vista Previa Editable + 4 Entregables Vinculados (+ Informes):**
   * Antes de exportar y descontar cuota, se abre el **Modal de Vista Previa** para corregir textos a mano (`POST /api/previsualizar-documento` sin consumir cuota).
   * Entregables independientes vinculados por `planeacion_padre_id`:
     1. **Planeación Semanal o Quincenal** (`.docx` / `.xlsx`).
     2. **Rúbrica o Lista de Cotejo** alineada a los PDA y actividades acordadas.
     3. **Cuadernillo de Anexos Imprimibles (`Anexos_Quincena.docx`):** Ensamblado 100% determinista en memoria con `docx` (**sin rasterización SVG/PNG en servidor**), compuesto por bloques `ficha_trabajo`, `recortable_tarjetas` (bordes punteados `BorderStyle.DASHED` y símbolos Unicode seguros `★, ●, ▲, ♥`) y `marco_visual_externo` (con término exacto de búsqueda gráfica y referencia de YouTube).
     4. **Fichas Descriptivas (Individuales y Grupales):** Rellenadas sobre el formato oficial del docente cruzando lista de alumnos, observaciones diagnósticas y rúbricas previas.
     5. **Informe para Dirección (`informe_direccion`):** Consolidación de avances y pendientes sobre la plantilla de la escuela.

---

## 5. Membresías y Checkout CoDi (0% Comisión)

### 5.1 Catálogo de Planes
* **Prueba Gratuita ($0 MXN):** 7 días o 2 planeaciones, 1 grupo, 1 formato guardado y 30 mensajes (sin pedir tarjeta).
* **Plan Docente Individual ($149 MXN/mes):** Hasta 2 grupos/asignaturas, 12 planeaciones/mes (con rúbricas, anexos y fichas), 3 formatos guardados y 250 mensajes.
* **Plan Jornada Completa / Secundaria ($199 MXN/mes):** Hasta 6 grupos/asignaturas, 25 planeaciones/mes, formatos ilimitados, conversor PDF a Word y 500 mensajes.

### 5.2 Flujo de Checkout CoDi (Diferenciado PC vs. Móvil)
* **Activación:** Al dar clic en los badges de membresía/consumo de la barra superior o automáticamente ante `403 SUBSCRIPTION_OR_LIMIT_BLOCKED`.
* **Experiencia PC vs. Móvil:**
  * **PC / Laptop:** Despliega un **QR dinámico de CoDi** con el monto exacto y vigencia de 5 minutos para escanear desde la app bancaria.
  * **Móvil:** Botón directo **"Pagar con mi app bancaria (CoDi)"** (notificación push / deep-link) más respaldo por **Transferencia SPEI** con CLABE única por referencia.
* **4 Sellos de Confianza junto al Checkout:**
  1. 🔒 **Cero datos bancarios expuestos:** Sin números de tarjeta ni CVV; se autoriza dentro de la app del propio banco.
  2. 💸 **0% de comisión y sin cargos ocultos:** Se paga exactamente `$149` o `$199 MXN`.
  3. ⚡ **Activación en segundos (24/7):** Desbloqueo automático al autorizar.
  4. 🛑 **Sin cobros automáticos forzosos:** Control total del docente para renovar cada mes.
* **Micro-instrucción Visual de 3 Pasos (Para quienes nunca han usado CoDi):**
  * **Paso 1:** Abre la app de tu banco en tu celular y entra a **CoDi / Pagar con QR**.
  * **Paso 2:** Escanea el código de la pantalla y verifica que diga **DidactIA** y el monto de tu plan.
  * **Paso 3:** Autoriza con tu huella o clave y ¡listo! Tu pantalla se actualizará sola.
* **Endpoints:** `GET /api/planes`, `POST /api/pagos/crear-intento`, `GET /api/pagos/estado/:referencia` (polling cada 3s para actualizar contadores en vivo) y `POST /api/webhooks/pagos`.

---

## 6. Los 7 Candados de Seguridad Obligatorios
1. **Prevención de IDOR:** Filtro obligatorio `.eq('usuario_id', req.usuario.id)` en todas las consultas SQL/Supabase, respaldado por **RLS (Row Level Security)** en todas las tablas.
2. **Mitigación de XSS y Cabeceras HTTP:** Activar `helmet` + CSP en Express y sanitizar cualquier HTML dinámico en frontend con **DOMPurify**.
3. **Rate Limiting y Atomicidad de Cuotas:** `express-rate-limit` (máx. 10 req/15 min en `/api/auth/*` y máx. 25 req/min por usuario en `/api/chat`) + incremento atómico de `uso_mensual` en PostgreSQL mediante la función RPC `incrementar_uso`.
4. **Validación de Archivos y Anti-Zip Bomb / XXE:** Verificar *magic bytes* reales (`PK\x03\x04` para `.docx`/`.xlsx`, `%PDF` para `.pdf`), límite `fileSize: 15 MB` en `multer` y validación de tamaño descomprimido acumulado en `PizZip` (< 50 MB) antes de parsear XML.
5. **Seguridad en Webhooks CoDi:** Validación estricta de firma **HMAC-SHA256** (`crypto.timingSafeEqual`), verificación de monto contra `planes.precio_mxn` e idempotencia por `referencia_codi`.
6. **Aislamiento contra Prompt Injection:** Encapsular todo texto de PDFs, plantillas o listas de alumnos en etiquetas `<datos_externos_docente>...</datos_externos_docente>` tratándolos estrictamente como datos pasivos.
7. **CORS Restringido y Errores Seguros:** `cors({ origin: process.env.FRONTEND_URL })` sin comodines abiertos en producción y limpieza de logs para no exponer `err.stack` ni llaves internas.

---

## 7. Módulo de Recuperación de Contraseña (`Forgot / Reset Password`)
* **Dependencia:** `resend` (API transaccional) + variables de entorno `RESEND_API_KEY` y `EMAIL_FROM`.
* **Tabla en Supabase:** `password_resets` (`id`, `usuario_id`, `token_hash` SHA-256, `expira_at`, `usado`, `created_at`).
* **`POST /api/auth/forgot-password`** (protegido con `express-rate-limit` máx. 5 req/15 min por IP):
  1. Busca `email` normalizado en `usuarios`. Si no existe, responde `200 OK` con mensaje genérico (prevención de enumeración de cuentas).
  2. Genera `rawToken = crypto.randomBytes(32).toString('hex')` y guarda `sha256(rawToken)` en `password_resets` con expiración de 30 minutos.
  3. Envía correo HTML con identidad DidactIA y enlace `${process.env.FRONTEND_URL}/login.html?reset_token=${rawToken}`.
* **`POST /api/auth/reset-password`:**
  1. Recibe `{ token, nueva_password }`. Valida longitud mínima (8 caracteres).
  2. Busca `token_hash = sha256(token)` donde `usado = FALSE` y `expira_at > NOW()`.
  3. Actualiza `usuarios.password_hash` con `bcrypt.hash(nueva_password, 10)`, limpia `session_token = NULL` (cierra sesiones previas) y marca `password_resets.usado = TRUE`.
* **Frontend (`login.html` + `app.js`):** Conectar `#forgotPassLink` para solicitar correo y, al detectar `?reset_token=` en `window.location.search`, mostrar la vista de nueva contraseña.