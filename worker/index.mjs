import {
  validateLead, isHoneypotFilled, normalizePhone, formatLeadMessage, buildKeyboard, isAllowedOrigin,
} from './lead.mjs';

const MAX_BODY_BYTES = 4096;
const TELEGRAM_TIMEOUT_MS = 8000;

function json(status, body, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

const fail = (status, error, extraHeaders) => json(status, { ok: false, error }, extraHeaders);

// Логуємо лише код помилки і (за наявності) HTTP-статус Telegram — без даних клієнта і секретів.
function logError(code, status) {
  if (status === undefined) console.error('lead_error', code);
  else console.error('lead_error', code, status);
}

// Читає тіло не більше ніж `limit` байт; null — якщо тіло завелике.
async function readBodyLimited(request, limit) {
  const declared = request.headers.get('Content-Length');
  if (declared !== null && Number(declared) > limit) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function sendToTelegram(token, chatId, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, ...payload }),
      signal: controller.signal,
    });
    let data = null;
    try { data = await res.json(); } catch { /* тіло не JSON */ }
    if (res.ok && data && data.ok === true) return true;
    logError('telegram_failed', res.status);
    return false;
  } catch {
    // err.message не логуємо: він може містити URL із токеном.
    logError('telegram_failed', controller.signal.aborted ? 'timeout' : 'network');
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function handleLead(request, env) {
  if (request.method !== 'POST') return fail(405, 'method_not_allowed', { Allow: 'POST' });

  if (!isAllowedOrigin(request.headers.get('Origin'), env.ALLOWED_ORIGINS)) {
    return fail(403, 'forbidden_origin');
  }

  if (env.LEAD_LIMITER) {
    try {
      const key = request.headers.get('CF-Connecting-IP') || 'unknown';
      const { success } = await env.LEAD_LIMITER.limit({ key });
      if (!success) return fail(429, 'rate_limited');
    } catch {
      // Збій лімітера не повинен губити ліди — пропускаємо перевірку.
      logError('ratelimit_error');
    }
  }

  const raw = await readBodyLimited(request, MAX_BODY_BYTES);
  if (raw === null) return fail(413, 'payload_too_large');

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, 'invalid_payload');
  }

  if (isHoneypotFilled(body)) return json(200, { ok: true });

  const result = validateLead(body);
  if (!result.ok) return fail(400, 'invalid_payload');

  const token = String(env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const chatId = String(env.TELEGRAM_CHAT_ID ?? '').trim();
  if (!token || !chatId) {
    logError('misconfigured');
    return fail(500, 'misconfigured');
  }

  const { lead } = result;
  const payload = {
    text: formatLeadMessage(lead, new Date()),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  };
  const keyboard = buildKeyboard(normalizePhone(lead.phone));
  if (keyboard) payload.reply_markup = keyboard;

  if (!(await sendToTelegram(token, chatId, payload))) return fail(502, 'telegram_failed');
  return json(200, { ok: true });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/lead') return handleLead(request, env);
    return env.ASSETS.fetch(request);
  },
};
