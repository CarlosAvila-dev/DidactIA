-- ============================================================================
-- DidactIA v2.0 — Seed Oficial de Planes, RPC Atómico, Storage y RLS
-- Nota: Ejecuta primero backend/migrations/001_didactia_v2_schema_security_pagos.sql
--       para crear/actualizar todas las tablas con llaves SERIAL / INT.
-- ============================================================================

-- 1) Catálogo oficial de planes (SPEC.md Sección 5.1 — Cero imágenes IA)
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

-- 2) Contador atómico de uso mensual (evita condiciones de carrera)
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

-- 3) Bucket privado para plantillas, guías, planeaciones, anexos y fichas
INSERT INTO storage.buckets (id, name, public)
VALUES ('didactia-files', 'didactia-files', FALSE)
ON CONFLICT (id) DO UPDATE SET public = FALSE;

-- 4) Seguridad RLS habilitada en todas las tablas (llaves INT, nunca UUID)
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

-- 5) Cuentas de prueba interna sin límites (después de que se registren):
-- UPDATE usuarios SET rol = 'admin' WHERE email = 'tu-correo@ejemplo.com';
