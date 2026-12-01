import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateLead, normalizePhone, formatLeadMessage, buildKeyboard, isAllowedOrigin, escapeHtml,
} from './lead.mjs';

const PHONE = '+48 123 456 789';
const base = { name: '', phone: PHONE, contacts: [{ channel: 'viber', value: PHONE }], website: '' };
const DATE = new Date('2026-11-30T12:05:00Z');
const ORIGIN = 'https://uahelp-docs.com';
const withContacts = (contacts) => ({ ...base, contacts });
const lead = (contacts, phone = PHONE) => ({ name: '', phone, contacts });

test('validateLead: базові правила name/phone без змін', () => {
  assert.deepEqual(validateLead(base), {
    ok: true, lead: { name: '', phone: PHONE, contacts: [{ channel: 'viber', value: PHONE }] },
  });
  assert.equal(validateLead({ ...base, phone: '1234567' }).ok, false);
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

test('validateLead: contacts — username нормалізується, порядок фіксований (критерій 2)', () => {
  const r = validateLead(withContacts([
    { channel: 'telegram', value: 'olena_k' },
    { channel: 'call', value: ' +48 123 456 789 ' },
  ]));
  assert.deepEqual(r, {
    ok: true,
    lead: {
      name: '', phone: PHONE,
      contacts: [{ channel: 'call', value: '+48 123 456 789' }, { channel: 'telegram', value: '@olena_k' }],
    },
  });
});

test('validateLead: порушення правил contacts → ok:false (критерій 3)', () => {
  const c = (channel, value = PHONE) => ({ channel, value });
  const cases = {
    'порожній масив': [],
    '5 елементів': [c('call'), c('viber'), c('telegram'), c('whatsapp'), c('call')],
    'дубль channel': [c('call'), c('call', '+380671234567')],
    'channel sms': [c('sms')],
    'viber з username': [c('viber', '@olena_k')],
    'telegram username коротше 5': [c('telegram', '@abc')],
    'telegram username з цифри': [c('telegram', '@1abcde')],
    'value 7 цифр': [c('whatsapp', '1234567')],
    'не масив': { channel: 'call', value: PHONE },
    'null замість масиву': null,
    'елемент не об’єкт': ['call'],
    'елемент null': [null],
    'value не рядок': [c('call', 48123456789)],
    'channel не рядок': [{ channel: ['call'], value: PHONE }],
    'channel з прототипу': [c('__proto__')],
  };
  for (const [label, contacts] of Object.entries(cases)) {
    assert.deepEqual(validateLead(withContacts(contacts)), { ok: false }, label);
  }
});

test('validateLead: межі contacts — username 5/32/33, рівно 4 контакти, 15/16 цифр', () => {
  const tg = (value) => validateLead(withContacts([{ channel: 'telegram', value }]));
  assert.equal(tg('@a' + 'b'.repeat(4)).lead.contacts[0].value, '@abbbb');
  assert.equal(tg('a' + 'b'.repeat(31)).lead.contacts[0].value, '@a' + 'b'.repeat(31));
  assert.equal(tg('@a' + 'b'.repeat(32)).ok, false);
  assert.equal(tg('@olena k').ok, false);

  const all = validateLead(withContacts(['whatsapp', 'telegram', 'viber', 'call'].map((channel) => ({ channel, value: PHONE }))));
  assert.deepEqual(all.lead.contacts.map((x) => x.channel), ['call', 'viber', 'telegram', 'whatsapp']);

  const wa = (value) => validateLead(withContacts([{ channel: 'whatsapp', value }])).ok;
  assert.equal(wa('+123456789012345'), true);
  assert.equal(wa('+1234567890123456'), false);
  assert.equal(wa('+1 ' + '-'.repeat(30) + '2345678'), false);
});

test('validateLead: правило телефону — лише символи 0-9, пробіл, + ( ) . - (критерій 13)', () => {
  const bad = ['0671234567), Telegram (@admin', '+48 123 456 789x', '+48,123456789', '+48\n123456789'];
  for (const value of bad) {
    assert.deepEqual(validateLead({ ...base, phone: value }), { ok: false }, `phone ${JSON.stringify(value)}`);
    for (const channel of ['call', 'viber', 'telegram', 'whatsapp']) {
      assert.deepEqual(validateLead(withContacts([{ channel, value }])), { ok: false }, `${channel} ${JSON.stringify(value)}`);
    }
  }
  const ok = '+48 (123) 456-78.90';
  assert.equal(validateLead({ ...base, phone: ok }).ok, true);
  for (const channel of ['call', 'viber', 'telegram', 'whatsapp']) {
    assert.deepEqual(validateLead(withContacts([{ channel, value: ok }])).lead.contacts, [{ channel, value: ok }]);
  }
});

test('validateLead: сумісність зі старим полем channel (критерій 4)', () => {
  const old = { name: '', phone: ' +48 123 456 789 ', channel: 'viber', website: '' };
  assert.deepEqual(validateLead(old), {
    ok: true, lead: { name: '', phone: PHONE, contacts: [{ channel: 'viber', value: PHONE }] },
  });
  assert.deepEqual(validateLead({ ...old, channel: undefined }), { ok: false });
  assert.deepEqual(validateLead({ ...old, channel: 'sms' }), { ok: false });

  const both = validateLead({ ...old, channel: 'sms', contacts: [{ channel: 'whatsapp', value: PHONE }] });
  assert.deepEqual(both.lead.contacts, [{ channel: 'whatsapp', value: PHONE }]);
  assert.deepEqual(validateLead({ ...old, contacts: [] }), { ok: false });
});

test('formatLeadMessage: компактний рядок «Зв’язок» (критерій 5)', () => {
  const text = formatLeadMessage({
    name: 'Олена', phone: PHONE,
    contacts: [
      { channel: 'call', value: '+48123456789' },
      { channel: 'viber', value: '+380 67 123 45 67' },
      { channel: 'telegram', value: '@olena_k' },
    ],
  }, DATE);
  assert.equal(text, [
    '🔔 <b>Нова заявка з сайту</b>',
    '',
    '👤 Ім’я: Олена',
    '📞 Телефон: +48123456789',
    '💬 Зв’язок: Дзвінок, Viber (+380671234567), Telegram (@olena_k)',
    '🕒 30.11.2026, 14:05 (Київ)',
  ].join('\n'));

  const local = formatLeadMessage(lead([{ channel: 'viber', value: '0671234567' }]), DATE);
  assert.ok(local.includes('💬 Зв’язок: Viber (0671234567 — без коду країни)\n'));
  const empty = formatLeadMessage(lead([{ channel: 'call', value: PHONE }], '+48123456789'), DATE);
  assert.ok(empty.includes('👤 Ім’я: —') && empty.includes('💬 Зв’язок: Дзвінок\n'));
});

test('formatLeadMessage екранує HTML від клієнта в імені й контакті (критерій 6)', () => {
  // З критерієм 13 таке значення не проходить валідацію, але formatLeadMessage екранує й без неї.
  const value = '<067>&1234567';
  assert.equal(validateLead(withContacts([{ channel: 'viber', value }])).ok, false);
  const text = formatLeadMessage({ name: '<b>Іван</b>', phone: PHONE, contacts: [{ channel: 'viber', value }] }, DATE);
  assert.ok(text.includes('👤 Ім’я: &lt;b&gt;Іван&lt;/b&gt;'));
  assert.ok(text.includes('Viber (&lt;067&gt;&amp;1234567 — без коду країни)'));
  const body = text.replace('<b>Нова заявка з сайту</b>', '');
  assert.ok(!/[<>]/.test(body) && !/&(?!lt;|gt;|amp;)/.test(body));
  assert.equal(escapeHtml('a & <b>'), 'a &amp; &lt;b&gt;');
});

test('formatLeadMessage: дата за Києвом, основний номер без коду', () => {
  const text = formatLeadMessage(lead([{ channel: 'call', value: '0931234567' }], '0931234567'), DATE);
  assert.ok(text.includes('📞 Телефон: 0931234567\n⚠️ Номер без коду країни\n💬 Зв’язок: Дзвінок\n🕒 30.11.2026, 14:05 (Київ)'));
});

test('formatLeadMessage прибирає розриви рядків і bidi-символи з даних клієнта', () => {
  const text = formatLeadMessage({
    name: 'Іван\n📞 Телефон: +1\u202e', phone: '093\n1234567',
    contacts: [{ channel: 'viber', value: '067\n1234567\u202e' }],
  }, DATE);
  assert.ok(text.includes('👤 Ім’я: Іван 📞 Телефон: +1\n'));
  assert.ok(text.includes('📞 Телефон: 093 1234567\n'));
  assert.ok(text.includes('💬 Зв’язок: Viber (067 1234567 — без коду країни)\n'));
});

test('normalizePhone: код країни через + або 00', () => {
  assert.equal(normalizePhone('+48 123-456-789').display, '+48123456789');
  assert.equal(normalizePhone('0048 123 456 789').display, '+48123456789');
  const local = normalizePhone('0931234567');
  assert.equal(local.international, false);
  assert.equal(local.display, '0931234567');
});

test('buildKeyboard: лише обрані, по 2 в ряд, фіксований порядок (критерій 7)', () => {
  assert.deepEqual(buildKeyboard(lead([{ channel: 'telegram', value: PHONE }]), ORIGIN), {
    inline_keyboard: [[{ text: 'Telegram', url: 'https://t.me/+48123456789' }]],
  });
  const all = lead(['whatsapp', 'telegram', 'viber', 'call'].map((channel) => ({ channel, value: PHONE })));
  assert.deepEqual(buildKeyboard(all, ORIGIN), {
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
  });
  assert.deepEqual(buildKeyboard(all, ORIGIN + '/'), buildKeyboard(all, ORIGIN));
});

test('buildKeyboard: username і різні номери для різних способів (критерій 8)', () => {
  assert.deepEqual(buildKeyboard(lead([{ channel: 'telegram', value: '@olena_k' }]), ORIGIN), {
    inline_keyboard: [[{ text: 'Telegram', url: 'https://t.me/olena_k' }]],
  });
  const kb = buildKeyboard(lead([
    { channel: 'call', value: '+48 111 111 111' },
    { channel: 'viber', value: '+380 67 123 45 67' },
    { channel: 'telegram', value: '0049 151 2345678' },
    { channel: 'whatsapp', value: '+1 202 555 0100' },
  ]), ORIGIN);
  assert.deepEqual(kb.inline_keyboard.flat().map((b) => b.url), [
    'https://uahelp-docs.com/go#call/48111111111',
    'https://uahelp-docs.com/go#viber/380671234567',
    'https://t.me/+491512345678',
    'https://wa.me/12025550100',
  ]);
});

test('buildKeyboard: сирий ввід з HTML/URL-символами не потрапляє в URL кнопки', () => {
  const nasty = '+48<123>&"456 789/#?';
  const contacts = ['call', 'viber', 'telegram', 'whatsapp'].map((channel) => ({ channel, value: nasty }));
  // Валідація таке відхиляє (критерій 13); URL кнопки однаково будується лише з цифр.
  assert.equal(validateLead(withContacts(contacts)).ok, false);
  const urls = buildKeyboard(lead(contacts), ORIGIN).inline_keyboard.flat().map((b) => b.url);
  assert.deepEqual(urls, [
    'https://uahelp-docs.com/go#call/48123456789',
    'https://uahelp-docs.com/go#viber/48123456789',
    'https://t.me/+48123456789',
    'https://wa.me/48123456789',
  ]);
  // /go приймає лише 8–15 цифр: «00» + 6 цифр — кнопки «Подзвонити» немає.
  assert.equal(buildKeyboard(lead([{ channel: 'call', value: '00123456' }]), ORIGIN), null);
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
