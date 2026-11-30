// Чисті функції для обробки заявки з сайту (контракт — docs/telegram-leads/TZ.md, «Крок 0»).

export const CHANNEL_LABELS = Object.freeze({
  call: 'Дзвінок',
  viber: 'Viber',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
});

const NAME_MAX = 100;
const PHONE_MAX_LEN = 32;
const PHONE_MIN_DIGITS = 8;
const PHONE_MAX_DIGITS = 15;

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Керувальні символи, розриви рядків і bidi-перемикачі не дають підробити
// вигляд повідомлення (фейкові рядки, перевернутий текст) — замінюємо пробілом.
function cleanText(s) {
  return s
    .replace(/[\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Honeypot: справжній клієнт завжди надсилає порожнє поле `website`.
export function isHoneypotFilled(body) {
  return isPlainObject(body) && body.website !== undefined && body.website !== '';
}

// Повертає { ok: true, lead: { name, phone, channel } } або { ok: false }.
export function validateLead(body) {
  if (!isPlainObject(body)) return { ok: false };
  const { name = '', phone, channel, website = '' } = body;
  if (typeof name !== 'string' || typeof phone !== 'string' ||
      typeof channel !== 'string' || typeof website !== 'string') {
    return { ok: false };
  }
  const nameTrim = name.trim();
  if ([...nameTrim].length > NAME_MAX) return { ok: false };
  const phoneTrim = phone.trim();
  if (phoneTrim.length > PHONE_MAX_LEN) return { ok: false };
  const digitCount = phoneTrim.replace(/\D/g, '').length;
  if (digitCount < PHONE_MIN_DIGITS || digitCount > PHONE_MAX_DIGITS) return { ok: false };
  if (!Object.hasOwn(CHANNEL_LABELS, channel)) return { ok: false };
  return { ok: true, lead: { name: nameTrim, phone: phoneTrim, channel } };
}

// { international: true, display: '+<цифри>', digits } — номер з кодом країни (`+` або `00`);
// { international: false, display: <як ввів клієнт>, digits } — інакше.
export function normalizePhone(raw) {
  const s = String(raw).trim();
  let digits = s.replace(/\D/g, '');
  if (s.startsWith('+') || s.startsWith('00')) {
    if (!s.startsWith('+')) digits = digits.slice(2);
    return { international: true, display: '+' + digits, digits };
  }
  return { international: false, display: s, digits };
}

// reply_markup з кнопками для зв'язку або null, якщо номер без коду країни.
export function buildKeyboard(phone) {
  const p = typeof phone === 'string' ? normalizePhone(phone) : phone;
  if (!p || !p.international) return null;
  return {
    inline_keyboard: [[
      { text: 'WhatsApp', url: 'https://wa.me/' + p.digits },
      { text: 'Telegram', url: 'https://t.me/+' + p.digits },
    ]],
  };
}

export function formatKyivDate(date) {
  const parts = {};
  for (const { type, value } of new Intl.DateTimeFormat('uk-UA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)) {
    parts[type] = value;
  }
  return `${parts.day}.${parts.month}.${parts.year}, ${parts.hour}:${parts.minute}`;
}

export function formatLeadMessage(lead, date) {
  const phone = normalizePhone(lead.phone);
  const name = cleanText(lead.name || '');
  const lines = [
    '🔔 <b>Нова заявка з сайту</b>',
    '',
    '👤 Ім’я: ' + (name ? escapeHtml(name) : '—'),
    '📞 Телефон: ' + escapeHtml(phone.international ? phone.display : cleanText(phone.display)),
  ];
  if (!phone.international) lines.push('⚠️ Номер без коду країни');
  lines.push('💬 Зв’язок: ' + escapeHtml(CHANNEL_LABELS[lead.channel] || lead.channel));
  lines.push('🕒 ' + formatKyivDate(date) + ' (Київ)');
  return lines.join('\n');
}

export function isAllowedOrigin(origin, allowedCsv) {
  if (!origin || typeof allowedCsv !== 'string') return false;
  return allowedCsv
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
    .includes(origin);
}
