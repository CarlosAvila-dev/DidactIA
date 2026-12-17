const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Resend } = require('resend');
const {
  forgotPasswordRateLimiter,
  registrarErrorSeguro
} = require('../security');

const EXPIRACION_RESET_MS = 30 * 60 * 1000; // 30 minutos (SPEC Sección 7)

const MENSAJE_GENERICO_FORGOT =
  'Si el correo está registrado en DidactIA, recibirás un enlace para restablecer tu contraseña en unos minutos.';

function escaparHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function construirCorreoRecuperacion({ nombreDocente, resetUrl }) {
  const nombreSeguro = escaparHtml(nombreDocente || 'Colega Docente');
  const urlSegura = escaparHtml(resetUrl);

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Recupera tu contraseña — DidactIA</title>
</head>
<body style="margin:0;padding:24px;background-color:#F6F2EA;font-family:'Plus Jakarta Sans',Arial,sans-serif;color:#37414A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:16px;padding:32px;border:1px solid #E5DFD3;">
    <tr>
      <td>
        <div style="font-size:22px;font-weight:700;color:#37414A;margin-bottom:8px;">
          Didact<span style="color:#E86A33;">IA</span> · Profe Vero
        </div>
        <h1 style="font-size:20px;color:#37414A;margin:16px 0 12px;">
          Hola, ${nombreSeguro}
        </h1>
        <p style="font-size:15px;line-height:1.6;margin:0 0 20px;color:#4B5563;">
          Recibimos una solicitud para restablecer la contraseña de tu cuenta en DidactIA. Haz clic en el siguiente botón para crear una contraseña nueva:
        </p>
        <div style="text-align:center;margin:28px 0;">
          <a href="${urlSegura}" style="display:inline-block;background-color:#E86A33;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:15px;padding:14px 28px;border-radius:10px;">
            Crear nueva contraseña
          </a>
        </div>
        <p style="font-size:13px;line-height:1.5;color:#6B7280;margin:0 0 12px;">
          Por tu seguridad, este enlace es de <strong>un solo uso</strong> y expira en <strong>30 minutos</strong>. Si tú no solicitaste este cambio, puedes ignorar este mensaje con tranquilidad.
        </p>
        <hr style="border:none;border-top:1px solid #EFECE6;margin:20px 0;" />
        <p style="font-size:12px;color:#9CA3AF;word-break:break-all;margin:0;">
          Si el botón no abre, copia y pega este enlace en tu navegador:<br />
          ${urlSegura}
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function obtenerClienteResend() {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return null;
  return new Resend(apiKey);
}

function crearRouterAuthRecovery({ supabase }) {
  const router = express.Router();

  // POST /api/auth/forgot-password (máx. 5 req / 15 min por IP)
  router.post('/forgot-password', forgotPasswordRateLimiter, async (req, res) => {
    try {
      const emailRaw = req.body?.email;
      if (!emailRaw || typeof emailRaw !== 'string') {
        return res.status(400).json({
          error: 'INVALID_EMAIL',
          message: 'Ingresa un correo electrónico válido.'
        });
      }

      const emailNorm = emailRaw.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNorm) || emailNorm.length > 254) {
        return res.status(400).json({
          error: 'INVALID_EMAIL',
          message: 'Ingresa un correo electrónico válido.'
        });
      }

      const resend = obtenerClienteResend();
      const emailFrom = process.env.EMAIL_FROM;
      if (!resend || !emailFrom) {
        registrarErrorSeguro(
          'POST /api/auth/forgot-password',
          new Error('RESEND_API_KEY o EMAIL_FROM no configurados')
        );
        return res.status(503).json({
          error: 'EMAIL_SERVICE_UNAVAILABLE',
          message: 'El servicio de correo de recuperación no está disponible temporalmente.'
        });
      }

      const { data: usuario, error: userErr } = await supabase
        .from('usuarios')
        .select('id, nombre, email')
        .eq('email', emailNorm)
        .maybeSingle();

      if (userErr) throw userErr;

      // Prevención de enumeración de cuentas: misma respuesta 200 OK si no existe
      if (!usuario) {
        return res.status(200).json({
          ok: true,
          message: MENSAJE_GENERICO_FORGOT
        });
      }

      // Invalidar tokens anteriores no usados de este usuario (INT)
      await supabase
        .from('password_resets')
        .update({ usado: true })
        .eq('usuario_id', usuario.id)
        .eq('usado', false);

      // Generar token criptográfico de 256 bits y guardar solo su hash SHA-256
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
      const expiraAt = new Date(Date.now() + EXPIRACION_RESET_MS).toISOString();

      const { data: resetCreado, error: insErr } = await supabase
        .from('password_resets')
        .insert({
          usuario_id: usuario.id,
          token_hash: tokenHash,
          expira_at: expiraAt,
          usado: false
        })
        .select('id')
        .single();

      if (insErr) throw insErr;

      const frontendBase = (process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/+$/, '');
      const resetUrl = `${frontendBase}/login.html?reset_token=${encodeURIComponent(rawToken)}`;

      const { error: sendErr } = await resend.emails.send({
        from: emailFrom,
        to: usuario.email,
        subject: 'Recupera tu contraseña en DidactIA — Profe Vero',
        html: construirCorreoRecuperacion({
          nombreDocente: usuario.nombre,
          resetUrl
        })
      });

      if (sendErr) {
        // Invalidar token si el envío por Resend falló
        await supabase
          .from('password_resets')
          .update({ usado: true })
          .eq('id', resetCreado.id);
        throw new Error(sendErr.message || 'Fallo al enviar correo con Resend');
      }

      return res.status(200).json({
        ok: true,
        message: MENSAJE_GENERICO_FORGOT
      });
    } catch (err) {
      registrarErrorSeguro('POST /api/auth/forgot-password', err);
      return res.status(500).json({
        error: 'PASSWORD_RECOVERY_ERROR',
        message: 'No se pudo procesar la solicitud de recuperación en este momento.'
      });
    }
  });

  // POST /api/auth/reset-password
  router.post('/reset-password', async (req, res) => {
    try {
      const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      const nuevaPassword =
        typeof req.body?.nueva_password === 'string' ? req.body.nueva_password : '';

      if (!rawToken || !/^[a-fA-F0-9]{64}$/.test(rawToken)) {
        return res.status(400).json({
          error: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'El enlace de recuperación no es válido o ya expiró.'
        });
      }

      if (nuevaPassword.length < 8) {
        return res.status(400).json({
          error: 'WEAK_PASSWORD',
          message: 'La nueva contraseña debe tener al menos 8 caracteres.'
        });
      }

      if (nuevaPassword.length > 128) {
        return res.status(400).json({
          error: 'PASSWORD_TOO_LONG',
          message: 'La contraseña no puede exceder 128 caracteres.'
        });
      }

      const tokenHash = crypto
        .createHash('sha256')
        .update(rawToken.toLowerCase(), 'utf8')
        .digest('hex');

      const ahoraIso = new Date().toISOString();

      // Reclamo atómico de 1 solo uso: usado = FALSE y expira_at > NOW()
      const { data: resetRow, error: claimErr } = await supabase
        .from('password_resets')
        .update({ usado: true })
        .eq('token_hash', tokenHash)
        .eq('usado', false)
        .gt('expira_at', ahoraIso)
        .select('id, usuario_id')
        .maybeSingle();

      if (claimErr) throw claimErr;

      if (!resetRow) {
        return res.status(400).json({
          error: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'El enlace de recuperación es inválido, ya fue usado o expiró (30 min).'
        });
      }

      const nuevoPasswordHash = await bcrypt.hash(nuevaPassword, 10);

      // Actualizar password_hash y limpiar session_token = NULL (cierra sesiones previas)
      const { error: updUserErr } = await supabase
        .from('usuarios')
        .update({
          password_hash: nuevoPasswordHash,
          session_token: null
        })
        .eq('id', resetRow.usuario_id);

      if (updUserErr) throw updUserErr;

      // Invalidar cualquier otro token remanente del mismo usuario
      await supabase
        .from('password_resets')
        .update({ usado: true })
        .eq('usuario_id', resetRow.usuario_id)
        .eq('usado', false);

      return res.status(200).json({
        ok: true,
        message: 'Tu contraseña ha sido actualizada. Inicia sesión con tu nueva clave.'
      });
    } catch (err) {
      registrarErrorSeguro('POST /api/auth/reset-password', err);
      return res.status(500).json({
        error: 'PASSWORD_RESET_ERROR',
        message: 'No se pudo restablecer la contraseña. Intenta nuevamente.'
      });
    }
  });

  return router;
}

module.exports = { crearRouterAuthRecovery };
