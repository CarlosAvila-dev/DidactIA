-- ============================================================================
-- DidactIA v2.0 — Migración Integral de Esquema, Seguridad (RLS), CoDi y Auth
-- Regla Estricta: TODAS las llaves primarias y foráneas usan SERIAL / INT
--                 (NUNCA UUID).
-- Ejecutar en el SQL Editor de Supabase (idempotente / re-ejecutable).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. TABLAS BASE Y EXTENSIONES DE ESQUEMA (SERIAL / INT)
-- ----------------------------------------------------------------------------

-- 1.1 usuarios
CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(150) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  rol VARCHAR(30) NOT NULL DEFAULT 'maestra' CHECK (rol IN ('maestra', 'admin')),
  grado_escolar VARCHAR(100),
  session_token VARCHAR(128),
  onboarding_completado BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE usuarios
  ADD COLUMN IF NOT EXISTS grado_escolar VARCHAR(100),
  ADD COLUMN IF NOT EXISTS session_token VARCHAR(128),
  ADD COLUMN IF NOT EXISTS onboarding_completado BOOLEAN NOT NULL DEFAULT FALSE;

-- 1.2 planes (Cero generación de imágenes: limite_imagenes siempre 0)
CREATE TABLE IF NOT EXISTS planes (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(120) NOT NULL,
  precio_mxn NUMERIC(10, 2) NOT NULL DEFAULT 0,
  limite_planeaciones INT NOT NULL DEFAULT 2,
  limite_mensajes_ia INT NOT NULL DEFAULT 30,
  limite_imagenes INT NOT NULL DEFAULT 0,
  limite_grupos INT NOT NULL DEFAULT 1,
  limite_plantillas INT NOT NULL DEFAULT 3,
  permite_pdf_a_word BOOLEAN NOT NULL DEFAULT FALSE,
  mp_plan_id VARCHAR(120)
);

ALTER TABLE planes
  ADD COLUMN IF NOT EXISTS limite_imagenes INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS limite_grupos INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS limite_plantillas INT NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS permite_pdf_a_word BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mp_plan_id VARCHAR(120);

UPDATE planes SET limite_imagenes = 0 WHERE limite_imagenes <> 0;

-- 1.3 suscripciones
CREATE TABLE IF NOT EXISTS suscripciones (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  plan_id INT NOT NULL REFERENCES planes(id) ON DELETE RESTRICT,
  estado VARCHAR(30) NOT NULL DEFAULT 'trial' CHECK (estado IN ('trial', 'active', 'past_due', 'canceled')),
  proveedor_sub_id VARCHAR(150),
  fecha_inicio TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fecha_vencimiento TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE suscripciones
  ADD COLUMN IF NOT EXISTS proveedor_sub_id VARCHAR(150),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_suscripciones_usuario_estado
  ON suscripciones(usuario_id, estado, fecha_vencimiento DESC);

-- 1.4 uso_mensual (imagenes_generadas se mantiene en 0)
CREATE TABLE IF NOT EXISTS uso_mensual (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  mes_anio VARCHAR(7) NOT NULL,
  planeaciones_generadas INT NOT NULL DEFAULT 0,
  mensajes_enviados INT NOT NULL DEFAULT 0,
  imagenes_generadas INT NOT NULL DEFAULT 0,
  UNIQUE (usuario_id, mes_anio)
);

-- 1.5 grupos_docente (Multinivel NEM Fases 2 a 6)
CREATE TABLE IF NOT EXISTS grupos_docente (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre_grupo VARCHAR(120) NOT NULL,
  nivel_educativo VARCHAR(30) NOT NULL CHECK (nivel_educativo IN ('Preescolar', 'Primaria', 'Secundaria')),
  fase_nem VARCHAR(20) NOT NULL CHECK (fase_nem IN ('Fase 2', 'Fase 3', 'Fase 4', 'Fase 5', 'Fase 6')),
  grado VARCHAR(40) NOT NULL,
  asignatura VARCHAR(120),
  notas_contexto TEXT,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_grupos_docente_usuario
  ON grupos_docente(usuario_id, activo);

-- 1.6 alumnos
CREATE TABLE IF NOT EXISTS alumnos (
  id SERIAL PRIMARY KEY,
  grupo_id INT NOT NULL REFERENCES grupos_docente(id) ON DELETE CASCADE,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre_completo VARCHAR(200) NOT NULL,
  observaciones_diagnostico TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_alumnos_usuario_grupo
  ON alumnos(usuario_id, grupo_id);

-- 1.7 documentos_guia (Mi Acervo Didáctico / Base Curricular Actualizable)
CREATE TABLE IF NOT EXISTS documentos_guia (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre VARCHAR(255) NOT NULL,
  ruta_storage TEXT NOT NULL,
  gemini_file_uri TEXT,
  gemini_file_expira TIMESTAMPTZ,
  categoria VARCHAR(40) NOT NULL DEFAULT 'normativa_sep',
  rol_curricular VARCHAR(40) NOT NULL DEFAULT 'marco_nacional',
  ciclo_vigencia VARCHAR(30),
  activo_en_sesion BOOLEAN NOT NULL DEFAULT TRUE,
  hash_sha256 VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE documentos_guia
  ADD COLUMN IF NOT EXISTS categoria VARCHAR(40) NOT NULL DEFAULT 'normativa_sep',
  ADD COLUMN IF NOT EXISTS rol_curricular VARCHAR(40) NOT NULL DEFAULT 'marco_nacional',
  ADD COLUMN IF NOT EXISTS ciclo_vigencia VARCHAR(30),
  ADD COLUMN IF NOT EXISTS activo_en_sesion BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS hash_sha256 VARCHAR(64);

ALTER TABLE documentos_guia DROP CONSTRAINT IF EXISTS documentos_guia_categoria_check;
ALTER TABLE documentos_guia
  ADD CONSTRAINT documentos_guia_categoria_check
  CHECK (categoria IN ('normativa_sep', 'programa_analitico', 'lista_alumnos', 'formato_ficha'));

ALTER TABLE documentos_guia DROP CONSTRAINT IF EXISTS documentos_guia_rol_curricular_check;
ALTER TABLE documentos_guia
  ADD CONSTRAINT documentos_guia_rol_curricular_check
  CHECK (rol_curricular IN ('marco_nacional', 'codiseno_escuela'));

CREATE INDEX IF NOT EXISTS idx_documentos_guia_usuario_activo
  ON documentos_guia(usuario_id, activo_en_sesion);

-- 1.8 plantillas (incluye tipo_plantilla = 'informe_direccion')
CREATE TABLE IF NOT EXISTS plantillas (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre VARCHAR(255) NOT NULL,
  tipo_archivo VARCHAR(20) NOT NULL,
  origen_pdf BOOLEAN NOT NULL DEFAULT FALSE,
  ruta_storage TEXT NOT NULL,
  esquema_campos JSONB NOT NULL DEFAULT '{}'::jsonb,
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  tipo_plantilla VARCHAR(40) NOT NULL DEFAULT 'planeacion',
  es_planeacion_base BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE plantillas
  ADD COLUMN IF NOT EXISTS tipo_plantilla VARCHAR(40) NOT NULL DEFAULT 'planeacion',
  ADD COLUMN IF NOT EXISTS es_planeacion_base BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE plantillas DROP CONSTRAINT IF EXISTS plantillas_tipo_plantilla_check;
ALTER TABLE plantillas
  ADD CONSTRAINT plantillas_tipo_plantilla_check
  CHECK (tipo_plantilla IN ('planeacion', 'rubrica', 'ficha_descriptiva', 'informe_direccion'));

CREATE INDEX IF NOT EXISTS idx_plantillas_usuario_activa
  ON plantillas(usuario_id, activa);

-- 1.9 sesiones_chat y mensajes_chat
CREATE TABLE IF NOT EXISTS sesiones_chat (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  plantilla_id INT REFERENCES plantillas(id) ON DELETE SET NULL,
  grupo_id INT REFERENCES grupos_docente(id) ON DELETE SET NULL,
  titulo VARCHAR(255),
  cerrada BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE sesiones_chat
  ADD COLUMN IF NOT EXISTS grupo_id INT REFERENCES grupos_docente(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cerrada BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_sesiones_chat_usuario
  ON sesiones_chat(usuario_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS mensajes_chat (
  id SERIAL PRIMARY KEY,
  sesion_id INT NOT NULL REFERENCES sesiones_chat(id) ON DELETE CASCADE,
  rol VARCHAR(20) NOT NULL,
  contenido TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mensajes_chat_sesion
  ON mensajes_chat(sesion_id, created_at ASC);

-- 1.10 planeaciones (incluye planeacion_padre_id INT y hash_contenido SHA-256)
CREATE TABLE IF NOT EXISTS planeaciones (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  plantilla_id INT REFERENCES plantillas(id) ON DELETE SET NULL,
  sesion_id INT REFERENCES sesiones_chat(id) ON DELETE SET NULL,
  grupo_id INT REFERENCES grupos_docente(id) ON DELETE SET NULL,
  planeacion_padre_id INT REFERENCES planeaciones(id) ON DELETE SET NULL,
  titulo VARCHAR(255) NOT NULL,
  tipo_archivo VARCHAR(20) NOT NULL,
  tipo_entregable VARCHAR(40) NOT NULL DEFAULT 'planeacion',
  es_planeacion_base_compartida BOOLEAN NOT NULL DEFAULT FALSE,
  hash_contenido VARCHAR(64),
  ruta_storage TEXT NOT NULL,
  contenido_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE planeaciones
  ADD COLUMN IF NOT EXISTS grupo_id INT REFERENCES grupos_docente(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS planeacion_padre_id INT REFERENCES planeaciones(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS tipo_entregable VARCHAR(40) NOT NULL DEFAULT 'planeacion',
  ADD COLUMN IF NOT EXISTS es_planeacion_base_compartida BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS hash_contenido VARCHAR(64);

ALTER TABLE planeaciones DROP CONSTRAINT IF EXISTS planeaciones_tipo_entregable_check;
ALTER TABLE planeaciones
  ADD CONSTRAINT planeaciones_tipo_entregable_check
  CHECK (tipo_entregable IN ('planeacion', 'rubrica', 'anexos', 'ficha_descriptiva', 'informe_direccion'));

CREATE INDEX IF NOT EXISTS idx_planeaciones_usuario_padre
  ON planeaciones(usuario_id, planeacion_padre_id);

CREATE INDEX IF NOT EXISTS idx_planeaciones_usuario_hash
  ON planeaciones(usuario_id, hash_contenido);

-- 1.11 fichas_descriptivas
CREATE TABLE IF NOT EXISTS fichas_descriptivas (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  grupo_id INT NOT NULL REFERENCES grupos_docente(id) ON DELETE CASCADE,
  alumno_id INT REFERENCES alumnos(id) ON DELETE SET NULL,
  plantilla_id INT REFERENCES plantillas(id) ON DELETE SET NULL,
  periodo VARCHAR(80) NOT NULL,
  contenido_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ruta_storage TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fichas_descriptivas_usuario_grupo
  ON fichas_descriptivas(usuario_id, grupo_id);

-- 1.12 intentos_pago_codi (Checkout CoDi + respaldo SPEI, 0% comisión)
CREATE TABLE IF NOT EXISTS intentos_pago_codi (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  plan_id INT NOT NULL REFERENCES planes(id) ON DELETE RESTRICT,
  referencia_codi VARCHAR(64) UNIQUE NOT NULL,
  monto_mxn NUMERIC(10, 2) NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (estado IN ('pending', 'paid', 'expired', 'failed')),
  qr_payload TEXT,
  deep_link_movil TEXT,
  clabe_spei_respaldo VARCHAR(18),
  webhook_raw JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_intentos_pago_codi_usuario
  ON intentos_pago_codi(usuario_id, created_at DESC);

-- 1.13 password_resets (Tokens SHA-256 de 1 solo uso, expiración 30 min)
CREATE TABLE IF NOT EXISTS password_resets (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) UNIQUE NOT NULL,
  expira_at TIMESTAMPTZ NOT NULL,
  usado BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_resets_usuario
  ON password_resets(usuario_id, usado, expira_at);

-- ----------------------------------------------------------------------------
-- 2. FUNCIONES RPC ATÓMICAS Y POLÍTICA DE RETENCIÓN
-- ----------------------------------------------------------------------------

-- 2.1 Contador atómico de uso mensual (Candado #3 — evita condiciones de carrera)
CREATE OR REPLACE FUNCTION incrementar_uso(p_usuario INT, p_mes TEXT, p_campo TEXT)
RETURNS uso_mensual
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r uso_mensual;
BEGIN
  IF p_campo NOT IN ('planeaciones_generadas', 'mensajes_enviados') THEN
    RAISE EXCEPTION 'Campo de cuota inválido o deshabilitado: %', p_campo;
  END IF;

  INSERT INTO uso_mensual (usuario_id, mes_anio, planeaciones_generadas, mensajes_enviados, imagenes_generadas)
  VALUES (p_usuario, p_mes, 0, 0, 0)
  ON CONFLICT (usuario_id, mes_anio) DO NOTHING;

  EXECUTE format(
    'UPDATE uso_mensual SET %I = %I + 1 WHERE usuario_id = $1 AND mes_anio = $2 RETURNING *',
    p_campo,
    p_campo
  )
  INTO r
  USING p_usuario, p_mes;

  RETURN r;
END;
$$;

-- 2.2 Política de retención (> 90 días en sesiones cerradas respaldadas en planeaciones)
CREATE OR REPLACE FUNCTION purgar_mensajes_chat_antiguos()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  eliminados INT;
BEGIN
  DELETE FROM mensajes_chat mc
  USING sesiones_chat sc
  WHERE mc.sesion_id = sc.id
    AND sc.cerrada = TRUE
    AND sc.updated_at < (NOW() - INTERVAL '90 days')
    AND EXISTS (
      SELECT 1
      FROM planeaciones p
      WHERE p.sesion_id = sc.id
        AND p.usuario_id = sc.usuario_id
        AND p.contenido_json IS NOT NULL
    );

  GET DIAGNOSTICS eliminados = ROW_COUNT;
  RETURN eliminados;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. CATÁLOGO OFICIAL DE PLANES (SPEC Sección 5.1) Y STORAGE PRIVADO
-- ----------------------------------------------------------------------------

-- Actualizar o insertar 'Prueba Gratuita' ($0 MXN)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM planes WHERE nombre ILIKE 'Prueba Gratuita') THEN
    UPDATE planes
    SET precio_mxn = 0,
        limite_planeaciones = 2,
        limite_mensajes_ia = 30,
        limite_grupos = 1,
        limite_plantillas = 1,
        limite_imagenes = 0,
        permite_pdf_a_word = FALSE
    WHERE nombre ILIKE 'Prueba Gratuita';
  ELSE
    INSERT INTO planes (nombre, precio_mxn, limite_planeaciones, limite_mensajes_ia, limite_grupos, limite_plantillas, limite_imagenes, permite_pdf_a_word)
    VALUES ('Prueba Gratuita', 0, 2, 30, 1, 1, 0, FALSE);
  END IF;

  IF EXISTS (SELECT 1 FROM planes WHERE nombre ILIKE 'Plan Docente Individual') THEN
    UPDATE planes
    SET precio_mxn = 149,
        limite_planeaciones = 12,
        limite_mensajes_ia = 250,
        limite_grupos = 2,
        limite_plantillas = 3,
        limite_imagenes = 0,
        permite_pdf_a_word = FALSE
    WHERE nombre ILIKE 'Plan Docente Individual';
  ELSE
    INSERT INTO planes (nombre, precio_mxn, limite_planeaciones, limite_mensajes_ia, limite_grupos, limite_plantillas, limite_imagenes, permite_pdf_a_word)
    VALUES ('Plan Docente Individual', 149, 12, 250, 2, 3, 0, FALSE);
  END IF;

  IF EXISTS (SELECT 1 FROM planes WHERE nombre ILIKE 'Plan Jornada Completa%') THEN
    UPDATE planes
    SET precio_mxn = 199,
        limite_planeaciones = 25,
        limite_mensajes_ia = 500,
        limite_grupos = 6,
        limite_plantillas = 999999,
        limite_imagenes = 0,
        permite_pdf_a_word = TRUE
    WHERE nombre ILIKE 'Plan Jornada Completa%';
  ELSE
    INSERT INTO planes (nombre, precio_mxn, limite_planeaciones, limite_mensajes_ia, limite_grupos, limite_plantillas, limite_imagenes, permite_pdf_a_word)
    VALUES ('Plan Jornada Completa / Secundaria', 199, 25, 500, 6, 999999, 0, TRUE);
  END IF;
END $$;

-- Bucket privado didactia-files
INSERT INTO storage.buckets (id, name, public)
VALUES ('didactia-files', 'didactia-files', FALSE)
ON CONFLICT (id) DO UPDATE SET public = FALSE;

-- ----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS) EN TODAS LAS TABLAS (Candado #1 — INT, nunca UUID)
-- ----------------------------------------------------------------------------
-- Nota: El backend opera con SUPABASE_SERVICE_KEY (service_role) aplicando
-- filtro estricto .eq('usuario_id', req.usuario.id). Con RLS habilitado y
-- políticas basadas en INT (app.current_user_id), cualquier acceso directo con
-- anon/authenticated key queda bloqueado por defecto y aislado por usuario INT.

ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE planes ENABLE ROW LEVEL SECURITY;
ALTER TABLE suscripciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE uso_mensual ENABLE ROW LEVEL SECURITY;
ALTER TABLE grupos_docente ENABLE ROW LEVEL SECURITY;
ALTER TABLE alumnos ENABLE ROW LEVEL SECURITY;
ALTER TABLE documentos_guia ENABLE ROW LEVEL SECURITY;
ALTER TABLE plantillas ENABLE ROW LEVEL SECURITY;
ALTER TABLE sesiones_chat ENABLE ROW LEVEL SECURITY;
ALTER TABLE mensajes_chat ENABLE ROW LEVEL SECURITY;
ALTER TABLE planeaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE fichas_descriptivas ENABLE ROW LEVEL SECURITY;
ALTER TABLE intentos_pago_codi ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_resets ENABLE ROW LEVEL SECURITY;

-- Políticas de aislamiento por INT (current_setting('app.current_user_id', true)::INT)
DROP POLICY IF EXISTS rls_usuarios_self ON usuarios;
CREATE POLICY rls_usuarios_self ON usuarios
  FOR ALL
  USING (id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_planes_read ON planes;
CREATE POLICY rls_planes_read ON planes
  FOR SELECT
  USING (TRUE);

DROP POLICY IF EXISTS rls_suscripciones_owner ON suscripciones;
CREATE POLICY rls_suscripciones_owner ON suscripciones
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_uso_mensual_owner ON uso_mensual;
CREATE POLICY rls_uso_mensual_owner ON uso_mensual
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_grupos_docente_owner ON grupos_docente;
CREATE POLICY rls_grupos_docente_owner ON grupos_docente
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_alumnos_owner ON alumnos;
CREATE POLICY rls_alumnos_owner ON alumnos
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_documentos_guia_owner ON documentos_guia;
CREATE POLICY rls_documentos_guia_owner ON documentos_guia
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_plantillas_owner ON plantillas;
CREATE POLICY rls_plantillas_owner ON plantillas
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_sesiones_chat_owner ON sesiones_chat;
CREATE POLICY rls_sesiones_chat_owner ON sesiones_chat
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_mensajes_chat_owner ON mensajes_chat;
CREATE POLICY rls_mensajes_chat_owner ON mensajes_chat
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM sesiones_chat s
      WHERE s.id = mensajes_chat.sesion_id
        AND s.usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM sesiones_chat s
      WHERE s.id = mensajes_chat.sesion_id
        AND s.usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT
    )
  );

DROP POLICY IF EXISTS rls_planeaciones_owner ON planeaciones;
CREATE POLICY rls_planeaciones_owner ON planeaciones
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_fichas_descriptivas_owner ON fichas_descriptivas;
CREATE POLICY rls_fichas_descriptivas_owner ON fichas_descriptivas
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

DROP POLICY IF EXISTS rls_intentos_pago_codi_owner ON intentos_pago_codi;
CREATE POLICY rls_intentos_pago_codi_owner ON intentos_pago_codi
  FOR ALL
  USING (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT)
  WITH CHECK (usuario_id = NULLIF(current_setting('app.current_user_id', true), '')::INT);

-- password_resets: acceso exclusivo desde service_role (cero acceso directo de cliente)
DROP POLICY IF EXISTS rls_password_resets_deny_client ON password_resets;
CREATE POLICY rls_password_resets_deny_client ON password_resets
  FOR ALL
  USING (FALSE)
  WITH CHECK (FALSE);

COMMIT;
