import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.mjs';

const TOKEN = '123456:stub-token';
const CHAT_ID = '-100777';
const ORIGIN = 'https://uahelp-docs.com';
const PHONE = '+48 123 456 789';
const ALL_CHANNELS = ['call', 'viber', 'telegram', 'whatsapp'];
const VALID = {
  name: 'Олена', phone: PHONE, website: '',
  contacts: ALL_CHANNELS.map((channel) => ({ channel, value: PHONE })),
};
const ALL_BUTTONS = {
  inline_keyboard: [
    [
      { text: 'Подзвонити', url: 'https://uahelp-docs.com/go#call/48123456789' },
      { text: 'Viber', url: 'https://uahelp-docs.com/go#viber/48123456789' },
    ],
    [
      { text: 'Telegram', url: 'https://t.me/+48123456789' },
      { text: 'WhatsApp', url: 'https://wa.me/48123456789' },
    ],
  ],
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
  mock.timers.reset();
});

function makeEnv(overrides = {}) {
  return {
    TELEGRAM_BOT_TOKEN: TOKEN,
    TELEGRAM_CHAT_ID: CHAT_ID,
    ALLOWED_ORIGINS: 'https://uahelp-docs.com,https://www.uahelp-docs.com',
    PUBLIC_ORIGIN: 'https://uahelp-docs.com',
    ASSETS: { fetch: async () => new Response('asset', { status: 200 }) },
    ...overrides,
  };
}

function makeRequest({ method = 'POST', origin = ORIGIN, body = VALID, path = '/api/lead' } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' };
  if (origin) headers.Origin = origin;
  const init = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return new Request('https://uahelp-docs.com' + path, init);
}

// Заглушка fetch до Telegram: записує виклики, відповідь задає `respond`.
function stubTelegram(respond = () => Response.json({ ok: true, result: {} })) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return respond(url, init);
  };
  return calls;
}

async function call(req, env = makeEnv()) {
  const res = await worker.fetch(req, env);
  return { status: res.status, body: await res.json() };
}

test('Origin з чужого домену → 403', async () => {
  const calls = stubTelegram();
  assert.deepEqual(await call(makeRequest({ origin: 'https://evil.example' })),
    { status: 403, body: { ok: false, error: 'forbidden_origin' } });
  assert.equal(calls.length, 0);
});

test('без Origin → 403', async () => {
  assert.deepEqual(await call(makeRequest({ origin: null })),
    { status: 403, body: { ok: false, error: 'forbidden_origin' } });
});

test('GET /api/lead → 405', async () => {
  const res = await worker.fetch(makeRequest({ method: 'GET', origin: null }), makeEnv());
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('Allow'), 'POST');
  assert.deepEqual(await res.json(), { ok: false, error: 'method_not_allowed' });
});

test('тіло 5 KB → 413', async () => {
  const calls = stubTelegram();
  const body = JSON.stringify({ ...VALID, pad: 'x'.repeat(5 * 1024) });
  assert.deepEqual(await call(makeRequest({ body })),
    { status: 413, body: { ok: false, error: 'payload_too_large' } });
  assert.equal(calls.length, 0);
});

test('ratelimiter повертає success:false → 429, ключ — CF-Connecting-IP', async () => {
  const calls = stubTelegram();
  const keys = [];
  const env = makeEnv({ LEAD_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: false }; } } });
  assert.deepEqual(await call(makeRequest(), env),
    { status: 429, body: { ok: false, error: 'rate_limited' } });
  assert.deepEqual(keys, ['203.0.113.7']);
  assert.equal(calls.length, 0);
});

test('невалідний JSON і невалідні поля → 400', async () => {
  stubTelegram();
  const bad = { status: 400, body: { ok: false, error: 'invalid_payload' } };
  assert.deepEqual(await call(makeRequest({ body: '{"name":' })), bad);
  assert.deepEqual(await call(makeRequest({ body: { ...VALID, contacts: [{ channel: 'sms', value: PHONE }] } })), bad);
  assert.deepEqual(await call(makeRequest({ body: { ...VALID, contacts: [] } })), bad);
  // contacts: undefined — JSON.stringify прибирає поле, тож тіло без contacts і без channel.
  assert.deepEqual(await call(makeRequest({ body: { ...VALID, contacts: undefined } })), bad);
});

test('заповнений website → 200, Telegram не викликається', async () => {
  const calls = stubTelegram();
  assert.deepEqual(await call(makeRequest({ body: { ...VALID, website: 'http://spam.example' } })),
    { status: 200, body: { ok: true } });
  assert.equal(calls.length, 0);
});

test('валідна заявка v2 → один sendMessage з chat_id із секрету, HTML, без прев’ю, 4 кнопки → 200 (критерій 11)', async () => {
  const calls = stubTelegram();
  const env = makeEnv({ LEAD_LIMITER: { limit: async () => ({ success: true }) } });
  assert.deepEqual(await call(makeRequest({ origin: 'https://www.uahelp-docs.com' }), env),
    { status: 200, body: { ok: true } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
  assert.equal(calls[0].init.method, 'POST');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.chat_id, CHAT_ID);
  assert.equal(sent.parse_mode, 'HTML');
  assert.deepEqual(sent.link_preview_options, { is_disabled: true });
  assert.ok(sent.text.includes('👤 Ім’я: Олена') && sent.text.includes('📞 Телефон: +48123456789'));
  assert.ok(sent.text.includes('💬 Зв’язок: Дзвінок, Viber, Telegram, WhatsApp\n'));
  assert.deepEqual(sent.reply_markup, ALL_BUTTONS);
});

test('заявка у старому форматі (channel) → 200, кнопка лише для цього каналу (критерій 11)', async () => {
  const calls = stubTelegram();
  const body = { name: 'Олена', phone: PHONE, channel: 'whatsapp', website: '' };
  assert.deepEqual(await call(makeRequest({ body })), { status: 200, body: { ok: true } });
  assert.equal(calls.length, 1);
  const sent = JSON.parse(calls[0].init.body);
  assert.ok(sent.text.includes('💬 Зв’язок: WhatsApp\n'));
  assert.deepEqual(sent.reply_markup, { inline_keyboard: [[{ text: 'WhatsApp', url: 'https://wa.me/48123456789' }]] });
});

test('без PUBLIC_ORIGIN → без «Подзвонити»/«Viber», заявка відправляється → 200 (критерій 9)', async () => {
  // Некоректне значення поводиться як відсутнє: посилання на /go не будуються.
  for (const PUBLIC_ORIGIN of [undefined, '', '   ', 'not a url', 'javascript:alert(1)']) {
    const calls = stubTelegram();
    assert.deepEqual(await call(makeRequest(), makeEnv({ PUBLIC_ORIGIN })), { status: 200, body: { ok: true } });
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0].init.body).reply_markup, { inline_keyboard: [ALL_BUTTONS.inline_keyboard[1]] });
  }
});

test('усі контакти без коду країни → reply_markup відсутній (критерій 10)', async () => {
  const calls = stubTelegram();
  const body = { ...VALID, phone: '0671234567', contacts: ALL_CHANNELS.map((channel) => ({ channel, value: '0671234567' })) };
  assert.deepEqual(await call(makeRequest({ body })), { status: 200, body: { ok: true } });
  assert.equal(calls.length, 1);
  assert.ok(!('reply_markup' in JSON.parse(calls[0].init.body)));
});

test('Telegram відповідає 400 → 502', async () => {
  stubTelegram(() => Response.json({ ok: false, description: 'Bad Request' }, { status: 400 }));
  assert.deepEqual(await call(makeRequest()),
    { status: 502, body: { ok: false, error: 'telegram_failed' } });
});

test('fetch до Telegram кидає помилку → 502', async () => {
  stubTelegram(() => { throw new TypeError(`fetch failed: https://api.telegram.org/bot${TOKEN}/sendMessage`); });
  assert.deepEqual(await call(makeRequest()),
    { status: 502, body: { ok: false, error: 'telegram_failed' } });
});

test('Telegram не відповідає 8 с → 502', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let fetchStarted;
  const started = new Promise((r) => { fetchStarted = r; });
  globalThis.fetch = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    fetchStarted();
  });
  let settled = false;
  const pending = call(makeRequest()).then((r) => { settled = true; return r; });
  await started;
  mock.timers.tick(7999);
  await new Promise((r) => setImmediate(r));
  assert.equal(settled, false);
  mock.timers.tick(1);
  assert.deepEqual(await pending, { status: 502, body: { ok: false, error: 'telegram_failed' } });
});

test('без секретів → 500 misconfigured', async () => {
  const calls = stubTelegram();
  for (const env of [makeEnv({ TELEGRAM_BOT_TOKEN: undefined }), makeEnv({ TELEGRAM_CHAT_ID: '' })]) {
    assert.deepEqual(await call(makeRequest(), env),
      { status: 500, body: { ok: false, error: 'misconfigured' } });
  }
  assert.equal(calls.length, 0);
});

test('логи і відповіді не містять імені, телефону і токена', async () => {
  const logged = [];
  for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
    mock.method(console, m, (...args) => logged.push(args.map(String).join(' ')));
  }
  const responses = [];
  const run = async (respond, env) => {
    stubTelegram(respond);
    const res = await worker.fetch(makeRequest(), env ?? makeEnv());
    responses.push(await res.text());
  };
  await run();
  await run(() => Response.json({ ok: false }, { status: 401 }));
  await run(() => { throw new Error(`boom bot${TOKEN}`); });
  await run(undefined, makeEnv({ TELEGRAM_CHAT_ID: undefined }));
  await run(undefined, makeEnv({ LEAD_LIMITER: { limit: async () => { throw new Error('down'); } } }));

  assert.ok(logged.length >= 4);
  for (const text of [...logged, ...responses]) {
    for (const secret of ['Олена', '123', TOKEN, 'stub-token', 'down', 'boom']) {
      assert.ok(!text.includes(secret), `"${secret}" у "${text}"`);
    }
  }
  assert.ok(logged.some((l) => l === 'lead_error telegram_failed 401'));
});
