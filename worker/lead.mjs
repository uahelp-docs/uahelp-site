// Чисті функції для обробки заявки з сайту (контракт — docs/telegram-leads/TZ.md і
// docs/contact-channels/TZ.md, «Крок 0»).

export const CHANNEL_LABELS = Object.freeze({
  call: 'Дзвінок',
  viber: 'Viber',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
});

// Фіксований порядок контактів у повідомленні й кнопках.
export const CHANNEL_ORDER = Object.freeze(['call', 'viber', 'telegram', 'whatsapp']);

const NAME_MAX = 100;
const PHONE_MAX_LEN = 32;
const PHONE_MIN_DIGITS = 8;
const PHONE_MAX_DIGITS = 15;
const PHONE_CHARS_RE = /^[0-9 +().-]+$/;
const CONTACTS_MAX = 4;
const TG_USERNAME_RE = /^@?([A-Za-z][A-Za-z0-9_]{4,31})$/;
// Сторінка /go приймає лише 8–15 цифр — інакше кнопка вела б на «Посилання недійсне».
const GO_DIGITS_RE = /^\d{8,15}$/;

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

// Правило телефону: 8–15 цифр, рядок ≤ 32 і лише ASCII-цифри, пробіл, + ( ) . -
// (літери, `@`, `,`, переноси тощо дозволили б імітувати в «Зв’язок» ще один спосіб зв’язку).
function isValidPhone(s) {
  if (s.length > PHONE_MAX_LEN || !PHONE_CHARS_RE.test(s)) return false;
  const digitCount = s.replace(/\D/g, '').length;
  return digitCount >= PHONE_MIN_DIGITS && digitCount <= PHONE_MAX_DIGITS;
}

function isKnownChannel(channel) {
  return typeof channel === 'string' && Object.hasOwn(CHANNEL_LABELS, channel);
}

// Нормалізоване значення контакту або null, якщо воно порушує правила каналу.
// Telegram: username (зберігаємо як `@ім’я`) або телефон; решта каналів — лише телефон.
function normalizeContactValue(channel, raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (channel === 'telegram') {
    const m = TG_USERNAME_RE.exec(value);
    if (m) return '@' + m[1];
  }
  return isValidPhone(value) ? value : null;
}

// Контакти у фіксованому порядку CHANNEL_ORDER або null, якщо масив порушує контракт.
function validateContacts(contacts) {
  if (!Array.isArray(contacts) || contacts.length < 1 || contacts.length > CONTACTS_MAX) return null;
  const byChannel = new Map();
  for (const item of contacts) {
    if (!isPlainObject(item)) return null;
    const { channel, value } = item;
    if (!isKnownChannel(channel) || byChannel.has(channel)) return null;
    const normalized = normalizeContactValue(channel, value);
    if (normalized === null) return null;
    byChannel.set(channel, normalized);
  }
  return CHANNEL_ORDER.filter((c) => byChannel.has(c)).map((channel) => ({ channel, value: byChannel.get(channel) }));
}

// Повертає { ok: true, lead: { name, phone, contacts: [{ channel, value }] } } або { ok: false }.
// Без `contacts` приймається старе поле `channel` (сумісність зі старим main.js з кешу):
// воно стає єдиним контактом на основний номер. Якщо є обидва — `channel` ігнорується.
export function validateLead(body) {
  if (!isPlainObject(body)) return { ok: false };
  const { name = '', phone, contacts, channel, website = '' } = body;
  if (typeof name !== 'string' || typeof phone !== 'string' || typeof website !== 'string') {
    return { ok: false };
  }
  const nameTrim = name.trim();
  if ([...nameTrim].length > NAME_MAX) return { ok: false };
  const phoneTrim = phone.trim();
  if (!isValidPhone(phoneTrim)) return { ok: false };
  let list = null;
  if (contacts !== undefined) {
    list = validateContacts(contacts);
  } else if (isKnownChannel(channel)) {
    list = validateContacts([{ channel, value: phoneTrim }]);
  }
  if (!list) return { ok: false };
  return { ok: true, lead: { name: nameTrim, phone: phoneTrim, contacts: list } };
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

// { username } для Telegram-username, інакше { phone: normalizePhone(value) }.
function parseContact({ channel, value }) {
  if (channel === 'telegram') {
    const m = TG_USERNAME_RE.exec(String(value));
    if (m) return { username: m[1] };
  }
  return { phone: normalizePhone(value) };
}

// Контакти заявки у фіксованому порядку, по одному на канал.
function orderedContacts(lead) {
  const list = Array.isArray(lead.contacts) ? lead.contacts : [];
  return CHANNEL_ORDER
    .map((channel) => list.find((c) => c && c.channel === channel))
    .filter(Boolean);
}

// Origin для посилань /go (лише http/https) або null, якщо не задано чи некоректний.
function publicBase(publicOrigin) {
  if (typeof publicOrigin !== 'string' || !publicOrigin.trim()) return null;
  try {
    const u = new URL(publicOrigin.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

// URL кнопки будується лише з цифр номера або перевіреного username — сирий ввід клієнта туди не потрапляє.
function contactButton(contact, base) {
  const c = parseContact(contact);
  if (c.username) return { text: 'Telegram', url: 'https://t.me/' + c.username };
  const { international, digits } = c.phone;
  if (!international || !digits) return null;
  switch (contact.channel) {
    case 'call':
      return base && GO_DIGITS_RE.test(digits) ? { text: 'Подзвонити', url: `${base}/go#call/${digits}` } : null;
    case 'viber':
      return base && GO_DIGITS_RE.test(digits) ? { text: 'Viber', url: `${base}/go#viber/${digits}` } : null;
    case 'telegram':
      return { text: 'Telegram', url: 'https://t.me/+' + digits };
    case 'whatsapp':
      return { text: 'WhatsApp', url: 'https://wa.me/' + digits };
    default:
      return null;
  }
}

// reply_markup з кнопками лише для обраних способів (по 2 в ряд) або null, якщо робочих посилань немає.
export function buildKeyboard(lead, publicOrigin) {
  const base = publicBase(publicOrigin);
  const buttons = orderedContacts(lead).map((c) => contactButton(c, base)).filter(Boolean);
  if (buttons.length === 0) return null;
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return { inline_keyboard: rows };
}

// Компактний опис контакту: той самий номер, що й основний, — лише назва; інакше назва + значення в дужках.
function formatContact(contact, mainDigits) {
  const label = CHANNEL_LABELS[contact.channel];
  const c = parseContact(contact);
  if (c.username) return `${label} (@${c.username})`;
  if (c.phone.digits === mainDigits) return label;
  if (c.phone.international) return `${label} (${c.phone.display})`;
  return `${label} (${cleanText(c.phone.display)} — без коду країни)`;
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
  const contacts = orderedContacts(lead).map((c) => formatContact(c, phone.digits));
  lines.push('💬 Зв’язок: ' + escapeHtml(contacts.join(', ')));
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
