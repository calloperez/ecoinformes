// api/forgot-password.js — EcoInforme (r109)
// Botón "¿Olvidaste tu clave?": genera una clave nueva al azar, la guarda (como
// hash SHA-256) en Supabase (app_settings, id=1, columna auth_hash) y la manda
// por email con Resend al correo del médico. Si el email no sale, se vuelve a
// dejar la clave anterior, para que nunca quedes sin poder entrar.
//
// Variables de entorno en Vercel (Settings → Environment Variables):
//   SUPABASE_SERVICE_ROLE_KEY  clave service_role de Supabase (la misma de change-password)
//   RESEND_API_KEY             clave de Resend (resend.com → API Keys)
//   RECOVERY_EMAIL             tu email: ahí llega la clave nueva
//   RESEND_FROM  (opcional)    remitente; si no se pone, usa onboarding@resend.dev
//                              (con ese remitente, Resend solo entrega al email
//                              con el que creaste la cuenta de Resend)
import crypto from 'crypto';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bnjoonrrwgbmegsbbwwi.supabase.co';
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  process.env.SUPABASE_SERVICE_ROLE ||
  process.env.SERVICE_ROLE_KEY;
const RESEND_KEY = process.env.RESEND_API_KEY || process.env.RESEND_KEY;
const TO = process.env.RECOVERY_EMAIL || process.env.ADMIN_EMAIL || process.env.EMAIL_TO || process.env.TO_EMAIL;
const FROM = process.env.RESEND_FROM || 'EcoInforme <onboarding@resend.dev>';

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

// Clave legible: sin letras/números que se confunden (0/O, 1/l/I)
function newPassword(len = 10) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const missing = [!SERVICE_KEY && 'SUPABASE_SERVICE_ROLE_KEY', !RESEND_KEY && 'RESEND_API_KEY', !TO && 'RECOVERY_EMAIL'].filter(Boolean);
  if (missing.length) return res.status(500).json({ error: 'Falta configurar en Vercel: ' + missing.join(', ') + '.' });

  const sb = { apikey: SERVICE_KEY, Authorization: 'Bearer ' + SERVICE_KEY, 'Content-Type': 'application/json' };
  const setHash = (hash) => fetch(SUPABASE_URL + '/rest/v1/app_settings?id=eq.1', {
    method: 'PATCH', headers: { ...sb, Prefer: 'return=minimal' }, body: JSON.stringify({ auth_hash: hash })
  });

  let oldHash = null, changed = false;
  try {
    // 1) clave vigente (para poder volver atrás si el email falla)
    const r = await fetch(SUPABASE_URL + '/rest/v1/app_settings?id=eq.1&select=auth_hash', { headers: sb });
    if (!r.ok) return res.status(500).json({ error: 'No se pudo leer la clave vigente.' });
    const rows = await r.json();
    oldHash = rows && rows[0] && rows[0].auth_hash;

    // 2) clave nueva
    const pass = newPassword();
    const u = await setHash(sha256(pass));
    if (!u.ok) return res.status(500).json({ error: 'No se pudo guardar la clave nueva.' });
    changed = true;

    // 3) email
    const fecha = new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
    const mail = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: FROM,
        to: [TO],
        subject: 'EcoInforme — tu clave nueva',
        text: `Pediste una clave nueva para EcoInforme (${fecha}).\n\nClave nueva: ${pass}\n\nIngresala en la app. Después podés cambiarla desde el botón "Cambiar clave" del menú.\nSi no fuiste vos, igual usá esta clave y cambiala.`,
        html: `<p>Pediste una clave nueva para <b>EcoInforme</b> (${fecha}).</p>
               <p style="font-size:20px">Clave nueva: <b style="font-family:monospace;letter-spacing:1px">${pass}</b></p>
               <p>Ingresala en la app. Después podés cambiarla desde el botón <i>"Cambiar clave"</i> del menú.</p>
               <p style="color:#888;font-size:12px">Si no fuiste vos, igual usá esta clave y cambiala.</p>`
      })
    });
    if (!mail.ok) {
      if (oldHash) await setHash(oldHash).catch(() => {}); // vuelve la clave anterior
      const detail = await mail.text().catch(() => '');
      console.error('Resend:', mail.status, detail);
      return res.status(500).json({ error: 'No se pudo enviar el email (tu clave anterior sigue vigente).' });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error(e);
    if (changed && oldHash) await setHash(oldHash).catch(() => {});
    return res.status(500).json({ error: 'Error de conexión. Tu clave anterior sigue vigente.' });
  }
}
