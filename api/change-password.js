// api/change-password.js — EcoInforme (r107)
// Cambia la clave de acceso desde la app (botón "Cambiar clave" del menú).
// Verifica la clave actual contra el hash guardado en Supabase (app_settings,
// id=1, columna auth_hash) y guarda el hash SHA-256 de la clave nueva.
// Usa la misma service_role key que ya usa api/forgot-password.js, leída de
// las variables de entorno de Vercel (se prueban los nombres más comunes).
import crypto from 'crypto';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bnjoonrrwgbmegsbbwwi.supabase.co';
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  process.env.SUPABASE_SERVICE_ROLE ||
  process.env.SERVICE_ROLE_KEY ||
  process.env.SUPABASE_KEY;

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!SERVICE_KEY) return res.status(500).json({ error: 'Falta la clave de servicio de Supabase en Vercel (la misma que usa "olvidé mi clave").' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const current = body && body.current, next = body && body.next;
  if (!current || !next) return res.status(400).json({ error: 'Faltan datos.' });
  if (String(next).length < 6) return res.status(400).json({ error: 'La clave nueva debe tener al menos 6 caracteres.' });

  const headers = { apikey: SERVICE_KEY, Authorization: 'Bearer ' + SERVICE_KEY, 'Content-Type': 'application/json' };
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/app_settings?id=eq.1&select=auth_hash', { headers });
    if (!r.ok) return res.status(500).json({ error: 'No se pudo leer la clave vigente.' });
    const rows = await r.json();
    const stored = rows && rows[0] && rows[0].auth_hash;
    if (!stored || sha256(current) !== stored) return res.status(401).json({ error: 'La clave actual no es correcta.' });

    const u = await fetch(SUPABASE_URL + '/rest/v1/app_settings?id=eq.1', {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ auth_hash: sha256(next) })
    });
    if (!u.ok) return res.status(500).json({ error: 'No se pudo guardar la clave nueva.' });
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: 'Error de conexión con la base de datos.' });
  }
}
