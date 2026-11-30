import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateLead, normalizePhone, formatLeadMessage, buildKeyboard, isAllowedOrigin, escapeHtml,
} from './lead.mjs';

const base = { name: '', phone: '+48 123 456 789', channel: 'viber', website: '' };
const DATE = new Date('2026-11-30T12:05:00Z');

test('validateLead: правила полів контракту (критерій 2)', () => {
  assert.deepEqual(validateLead(base), {
    ok: true, lead: { name: '', phone: '+48 123 456 789', channel: 'viber' },
  });
  assert.equal(validateLead({ ...base, phone: '1234567' }).ok, false);
  assert.equal(validateLead({ ...base, channel: 'sms' }).ok, false);
  assert.equal(validateLead({ ...base, name: 'а'.repeat(101) }).ok, false);
});

test('validateLead: межі — 8 і 15 цифр, name рівно 100 символів', () => {
  assert.equal(validateLead({ ...base, phone: '12345678' }).ok, true);
  assert.equal(validateLead({ ...base, phone: '+123456789012345' }).ok, true);
  assert.equal(validateLead({ ...base, phone: '+1234567890123456' }).ok, false);
  assert.equal(validateLead({ ...base, phone: '+1 ' + '-'.repeat(30) + '2345678' }).ok, false);
  assert.equal(validateLead({ ...base, name: '  ' + 'а'.repeat(100) + '  ' }).ok, true);
  assert.equal(validateLead({ ...base, phone: 12345678 }).ok, false);
  assert.equal(validateLead(null).ok, false);
  assert.equal(validateLead([base]).ok, false);
});

test('formatLeadMessage екранує HTML від клієнта (критерій 3)', () => {
  const text = formatLeadMessage({ name: '<b>Іван</b>', phone: '+48123456789', channel: 'call' }, DATE);
  assert.ok(text.includes('👤 Ім’я: &lt;b&gt;Іван&lt;/b&gt;'));
  assert.ok(!text.includes('<b>Іван'));
  assert.equal(escapeHtml('a & <b>'), 'a &amp; &lt;b&gt;');
});

test('formatLeadMessage: дата за Києвом і формат Кроку 0 (критерій 4)', () => {
  const text = formatLeadMessage({ name: 'Олена', phone: '+48 123 456 789', channel: 'viber' }, DATE);
  assert.equal(text, [
    '🔔 <b>Нова заявка з сайту</b>',
    '',
    '👤 Ім’я: Олена',
    '📞 Телефон: +48123456789',
    '💬 Зв’язок: Viber',
    '🕒 30.11.2026, 14:05 (Київ)',
  ].join('\n'));
  const empty = formatLeadMessage({ name: '', phone: '+48123456789', channel: 'call' }, DATE);
  assert.ok(empty.includes('👤 Ім’я: —') && empty.includes('💬 Зв’язок: Дзвінок'));
});

test('normalizePhone і кнопки: з кодом країни і без (критерій 5)', () => {
  const intl = normalizePhone('+48 123-456-789');
  assert.equal(intl.display, '+48123456789');
  assert.deepEqual(buildKeyboard(intl), {
    inline_keyboard: [[
      { text: 'WhatsApp', url: 'https://wa.me/48123456789' },
      { text: 'Telegram', url: 'https://t.me/+48123456789' },
    ]],
  });
  assert.equal(normalizePhone('0048 123 456 789').display, '+48123456789');

  const local = normalizePhone('0931234567');
  assert.equal(local.international, false);
  assert.equal(local.display, '0931234567');
  assert.equal(buildKeyboard(local), null);
  const text = formatLeadMessage({ name: '', phone: '0931234567', channel: 'call' }, DATE);
  assert.ok(text.includes('📞 Телефон: 0931234567\n⚠️ Номер без коду країни'));
});

test('formatLeadMessage прибирає розриви рядків і bidi-символи з даних клієнта', () => {
  const text = formatLeadMessage({ name: 'Іван\n📞 Телефон: +1\u202e', phone: '093\n1234567', channel: 'call' }, DATE);
  assert.ok(text.includes('👤 Ім’я: Іван 📞 Телефон: +1\n'));
  assert.ok(text.includes('📞 Телефон: 093 1234567\n'));
});

test('isAllowedOrigin: точний збіг зі списком, www. дозволено', () => {
  const csv = 'https://uahelp-docs.com, https://www.uahelp-docs.com/';
  assert.equal(isAllowedOrigin('https://uahelp-docs.com', csv), true);
  assert.equal(isAllowedOrigin('https://www.uahelp-docs.com', csv), true);
  assert.equal(isAllowedOrigin('https://evil.example', csv), false);
  assert.equal(isAllowedOrigin('https://uahelp-docs.com.evil.example', csv), false);
  assert.equal(isAllowedOrigin('null', csv), false);
  assert.equal(isAllowedOrigin(null, csv), false);
  assert.equal(isAllowedOrigin('https://uahelp-docs.com', undefined), false);
});
