-- ============================================================================
-- DidactIA v2.0 — Migración Consolidada e Idempotente (Arquitectura Multi-Agente)
-- Regla estricta: Todas las tablas usan SERIAL PRIMARY KEY (INT) y referencian
-- usuarios(id) como INT (nunca UUID). Cero generación de imágenes con IA.
-- ============================================================================

-- 1) Extensiones a tablas existentes
ALTER TABLE usuarios
  ADD COLUMN IF NOT EXISTS onboarding_completado BOOLEAN DEFAULT FALSE;

ALTER TABLE planes
  ADD COLUMN IF NOT EXISTS limite_grupos INT DEFAULT 1,
  ADD COLUMN IF NOT EXISTS limite_plantillas INT DEFAULT 3;

-- Forzar política de CERO generación de imágenes con IA
UPDATE planes SET limite_imagenes = 0 WHERE limite_imagenes IS DISTINCT FROM 0;
ALTER TABLE planes ALTER COLUMN limite_imagenes SET DEFAULT 0;

-- 2) Tabla: grupos_docente (Multinivel: Preescolar, Primaria, Secundaria — Fases 2 a 6 NEM)
CREATE TABLE IF NOT EXISTS grupos_docente (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre_grupo VARCHAR(120) NOT NULL,
  nivel_educativo VARCHAR(30) NOT NULL CHECK (nivel_educativo IN ('Preescolar', 'Primaria', 'Secundaria')),
  fase_nem VARCHAR(20) NOT NULL CHECK (fase_nem IN ('Fase 2', 'Fase 3', 'Fase 4', 'Fase 5', 'Fase 6')),
  grado VARCHAR(40) NOT NULL,
  asignatura VARCHAR(120),
  notas_contexto TEXT,
  activo BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_grupos_docente_usuario ON grupos_docente(usuario_id);

-- 3) Tabla: alumnos (Nombres reales completos y observaciones diagnósticas)
CREATE TABLE IF NOT EXISTS alumnos (
  id SERIAL PRIMARY KEY,
  grupo_id INT NOT NULL REFERENCES grupos_docente(id) ON DELETE CASCADE,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre_completo VARCHAR(180) NOT NULL,
  observaciones_diagnostico TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_alumnos_grupo_usuario ON alumnos(grupo_id, usuario_id);

-- 4) Extensiones a documentos_guia (Agente Bibliotecario — Mi Acervo Didáctico)
ALTER TABLE documentos_guia
  ADD COLUMN IF NOT EXISTS categoria VARCHAR(40) DEFAULT 'normativa_sep',
  ADD COLUMN IF NOT EXISTS rol_curricular VARCHAR(40) DEFAULT 'marco_nacional',
  ADD COLUMN IF NOT EXISTS ciclo_vigencia VARCHAR(30) DEFAULT '2026-2027',
  ADD COLUMN IF NOT EXISTS activo_en_sesion BOOLEAN DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS hash_sha256 VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_documentos_guia_usuario_activo
  ON documentos_guia(usuario_id, activo_en_sesion);
CREATE INDEX IF NOT EXISTS idx_documentos_guia_hash
  ON documentos_guia(usuario_id, hash_sha256);

-- 5) Extensiones a plantillas (Agente Anatomista Documental / Reciclador)
ALTER TABLE plantillas
  ADD COLUMN IF NOT EXISTS tipo_plantilla VARCHAR(40) DEFAULT 'planeacion',
  ADD COLUMN IF NOT EXISTS es_planeacion_base BOOLEAN DEFAULT FALSE;

-- 6) Extensiones opcionales a sesiones_chat (Persistencia de grupo y Hoja Guiada en BD)
ALTER TABLE sesiones_chat
  ADD COLUMN IF NOT EXISTS grupo_id INT REFERENCES grupos_docente(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hoja_guiada_json JSONB DEFAULT '{}'::jsonb;

-- 7) Extensiones a planeaciones (Agente Evaluador y Ensamblador — 5 entregables vinculados)
ALTER TABLE planeaciones
  ADD COLUMN IF NOT EXISTS grupo_id INT REFERENCES grupos_docente(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS planeacion_padre_id INT REFERENCES planeaciones(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS tipo_entregable VARCHAR(40) DEFAULT 'planeacion',
  ADD COLUMN IF NOT EXISTS es_planeacion_base_compartida BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS hash_contenido VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_planeaciones_usuario_hash
  ON planeaciones(usuario_id, hash_contenido);
CREATE INDEX IF NOT EXISTS idx_planeaciones_padre
  ON planeaciones(planeacion_padre_id);
CREATE INDEX IF NOT EXISTS idx_planeaciones_grupo
  ON planeaciones(usuario_id, grupo_id, created_at DESC);

-- 8) Tabla: fichas_descriptivas (Individuales y Grupales)
CREATE TABLE IF NOT EXISTS fichas_descriptivas (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  grupo_id INT REFERENCES grupos_docente(id) ON DELETE SET NULL,
  alumno_id INT REFERENCES alumnos(id) ON DELETE SET NULL,
  plantilla_id INT REFERENCES plantillas(id) ON DELETE SET NULL,
  periodo VARCHAR(80) NOT NULL DEFAULT 'Ciclo Escolar 2026-2027',
  contenido_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ruta_storage TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fichas_usuario_grupo ON fichas_descriptivas(usuario_id, grupo_id);

-- 9) RPC Atómica incrementar_uso (bloquea imagenes_generadas para garantizar 0 imágenes IA)
CREATE OR REPLACE FUNCTION incrementar_uso(p_usuario INT, p_mes TEXT, p_campo TEXT)
RETURNS uso_mensual LANGUAGE plpgsql AS $$
DECLARE r uso_mensual;
BEGIN
  IF p_campo NOT IN ('planeaciones_generadas', 'mensajes_enviados') THEN
    RAISE EXCEPTION 'campo invalido o deshabilitado por politica cero imagenes IA: %', p_campo;
  END IF;
  INSERT INTO uso_mensual (usuario_id, mes_anio, planeaciones_generadas, mensajes_enviados, imagenes_generadas)
    VALUES (p_usuario, p_mes, 0, 0, 0)
    ON CONFLICT (usuario_id, mes_anio) DO NOTHING;
  EXECUTE format(
    'UPDATE uso_mensual SET %I = %I + 1, imagenes_generadas = 0 WHERE usuario_id = $1 AND mes_anio = $2 RETURNING *',
    p_campo, p_campo
  ) INTO r USING p_usuario, p_mes;
  RETURN r;
END $$;

-- 10) Función de retención: purga mensajes_chat > 90 días cuya planeación ya esté respaldada
CREATE OR REPLACE FUNCTION purgar_mensajes_chat_respaldados()
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE eliminados INT;
BEGIN
  WITH sesiones_purgables AS (
    SELECT s.id
    FROM sesiones_chat s
    WHERE s.updated_at < (NOW() - INTERVAL '90 days')
      AND EXISTS (
        SELECT 1 FROM planeaciones p
        WHERE p.sesion_id = s.id
          AND p.contenido_json IS NOT NULL
      )
  ),
  borrados AS (
    DELETE FROM mensajes_chat m
    USING sesiones_purgables sp
    WHERE m.sesion_id = sp.id
    RETURNING m.id
  )
  SELECT COUNT(*) INTO eliminados FROM borrados;
  RETURN eliminados;
END $$;

-- 11) Row Level Security (RLS) activado en todas las tablas nuevas y existentes
ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE planes ENABLE ROW LEVEL SECURITY;
ALTER TABLE suscripciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE uso_mensual ENABLE ROW LEVEL SECURITY;
ALTER TABLE plantillas ENABLE ROW LEVEL SECURITY;
ALTER TABLE documentos_guia ENABLE ROW LEVEL SECURITY;
ALTER TABLE sesiones_chat ENABLE ROW LEVEL SECURITY;
ALTER TABLE mensajes_chat ENABLE ROW LEVEL SECURITY;
ALTER TABLE planeaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE grupos_docente ENABLE ROW LEVEL SECURITY;
ALTER TABLE alumnos ENABLE ROW LEVEL SECURITY;
ALTER TABLE fichas_descriptivas ENABLE ROW LEVEL SECURITY;
