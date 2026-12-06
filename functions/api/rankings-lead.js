/**
 * POST /api/rankings-lead — vendor form on /reddit-rankings pages.
 * Separate from /api/lead so these leads never get the quiz confirmation email.
 * Sinks: Formspree inbox (LEAD_WEBHOOK or xyeglebv) + STN Leads sheet + console.
 */
import { toSheet } from '../../lib/sheet.js';

const FREE = new Set(['gmail.com','googlemail.com','yahoo.com','yahoo.co.uk','hotmail.com','outlook.com','live.com','msn.com','icloud.com','me.com','aol.com','proton.me','protonmail.com','gmx.com','mail.com','yandex.com','zoho.com']);
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });

async function hasMx(domain) {
  try {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`,
      { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(2500) });
    if (!r.ok) return null;
    const d = await r.json();
    return Array.isArray(d.Answer) && d.Answer.length > 0;
  } catch (_) { return null; }
}

export async function onRequestPost({ request, env, waitUntil }) {
  let b;
  try { b = await request.json(); } catch { return json({ ok: false, error: 'bad_json' }, 400); }
  if (b.company_website) return json({ ok: true }); // honeypot
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ok: false, error: 'invalid_email' }, 400);
  const domain = email.split('@')[1];
  if (FREE.has(domain)) return json({ ok: false, error: 'free_inbox' }, 422);
  if (await hasMx(domain) === false) return json({ ok: false, error: 'email_domain_dead' }, 422);

  const site = String(b.site || '').trim().slice(0, 120);
  const category = String(b.category || '').trim().slice(0, 120);
  const page = String(b.page || '').slice(0, 120);
  const country = request.headers.get('CF-IPCountry') || '';
  const ts = new Date().toISOString();
  console.log('RANKINGS_LEAD', JSON.stringify({ email, site, category, page, country, ts }));

  try {
    await fetch(env.LEAD_WEBHOOK || 'https://formspree.io/f/xyeglebv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        _subject: `Reddit rankings lead: ${site || domain} (${page})`,
        Funnel: 'reddit-rankings', email, Website: site, Category: category, Page: page, Country: country, Captured: ts,
      }),
    });
  } catch (e) { console.error('webhook failed', e); }

  const sheet = toSheet(env, {
    source: 'Reddit rankings', status: 'thread board request', email, website: site || domain,
    notes: category && `Category: ${category}`, country, page, id: ts,
  });
  if (waitUntil) waitUntil(sheet); else await sheet;
  return json({ ok: true });
}
