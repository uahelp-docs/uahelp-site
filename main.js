(function () {
  'use strict';
  var cfg = window.UAHELP_CONFIG || {};
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var digits = function (v) { return String(v || '').replace(/[^0-9]/g, ''); };

  /* ---------- Посилання на канали ---------- */
  function telegramUrl(text) {
    var tg = cfg.telegram || {};
    var user = String(tg.username || '').trim().replace(/^@/, '');
    if (!user) return '';
    var msg = text != null ? text : String(tg.message || '').trim();
    return 'https://t.me/' + encodeURIComponent(user) + (msg ? '?text=' + encodeURIComponent(msg) : '');
  }
  function setLinks(selector, url) {
    $$(selector).forEach(function (a) {
      if (url) { a.href = url; a.hidden = false; } else { a.hidden = true; }
    });
  }
  setLinks('[data-tg-link]', telegramUrl());
  var vb = digits(cfg.viber && cfg.viber.phone);
  setLinks('[data-viber-link]', vb ? 'viber://chat?number=%2B' + vb : '');
  var wa = cfg.whatsapp || {};
  var waNum = digits(wa.phone);
  setLinks('[data-whatsapp-link]', waNum ? 'https://wa.me/' + waNum + (wa.message ? '?text=' + encodeURIComponent(wa.message) : '') : '');
  if (cfg.email) {
    $$('[data-email-link]').forEach(function (a) { a.href = 'mailto:' + cfg.email; a.textContent = cfg.email; });
    $$('[data-email-wrap]').forEach(function (el) { el.hidden = false; });
  }
  $$('[data-response]').forEach(function (el) { el.textContent = (cfg.responseTime || '').trim() || 'якнайшвидше'; });

  /* ---------- Мобільне меню ---------- */
  var burger = $('#burger'), menu = $('#mobile-menu');
  function setMenu(open) {
    if (!burger || !menu) return;
    menu.hidden = !open;
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    burger.setAttribute('aria-label', open ? 'Закрити меню' : 'Відкрити меню');
    $('.ic-open', burger).hidden = open;
    $('.ic-close', burger).hidden = !open;
  }
  if (burger) burger.addEventListener('click', function () { setMenu(menu.hidden); });
  $$('[data-close-menu]').forEach(function (a) { a.addEventListener('click', function () { setMenu(false); }); });
  window.addEventListener('resize', function () { if (window.innerWidth >= 1100) setMenu(false); });

  /* ---------- Вікно із заявкою ---------- */
  var modal = $('#modal'), fab = $('#fab'), lastFocus = null;
  function openModal() {
    setMenu(false);
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    updateFab();
    var first = $('input', modal);
    if (first) first.focus();
  }
  function closeModal() {
    modal.hidden = true;
    document.body.style.overflow = '';
    updateFab();
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  $$('[data-open-modal]').forEach(function (b) { b.addEventListener('click', openModal); });
  $$('[data-close-modal]').forEach(function (b) { b.addEventListener('click', closeModal); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (!modal.hidden) closeModal();
      else if (menu && !menu.hidden) { setMenu(false); burger.focus(); }
    }
    if (e.key === 'Tab' && !modal.hidden) {           // фокус не виходить за межі вікна
      var f = $$('button, [href], input:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])', modal).filter(function (el) { return !el.hidden && el.offsetParent !== null; });
      if (!f.length) return;
      var firstEl = f[0], lastEl = f[f.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
    }
  });

  /* ---------- Плаваюча кнопка: після першого екрана, до блоку заявки ---------- */
  var hero = $('#top'), leadSection = $('#zayavka');
  function updateFab() {
    if (!fab) return;
    var vh = window.innerHeight;
    var passed = hero ? hero.getBoundingClientRect().bottom < vh * 0.5 : window.scrollY > 600;
    var formInView = leadSection ? leadSection.getBoundingClientRect().top < vh * 0.85 : false;
    fab.hidden = !(passed && !formInView && modal.hidden);
  }
  window.addEventListener('scroll', updateFab, { passive: true });
  window.addEventListener('resize', updateFab);
  updateFab();

  /* ---------- Форми заявки ---------- */
  var CHAN_LABEL = { call: 'телефоном', viber: 'у Viber', telegram: 'у Telegram', whatsapp: 'у WhatsApp' };
  var CHAN_NAME = { call: 'дзвінок', viber: 'Viber', telegram: 'Telegram', whatsapp: 'WhatsApp' };
  $$('.lead-form').forEach(function (form) {
    var chips = $$('.chip', form);
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        chips.forEach(function (c) { c.setAttribute('aria-pressed', c === chip ? 'true' : 'false'); });
      });
    });
    var phone = $('input[name="phone"]', form), err = $('.form-err', form), sending = false;
    phone.addEventListener('input', function () { err.hidden = true; phone.removeAttribute('aria-invalid'); });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (digits(phone.value).length < 8) {
        err.hidden = false; phone.setAttribute('aria-invalid', 'true'); phone.focus();
        return;
      }
      if (sending) return;                            // повторне натискання не створює другу заявку
      var active = $('.chip[aria-pressed="true"]', form);
      var chan = active ? active.getAttribute('data-chan') : 'call';
      var name = $('input[name="name"]', form).value.trim();
      var phoneVal = phone.value.trim();
      var endpoint = (cfg.leads && cfg.leads.endpoint || '').trim();
      var submitBtn = $('button[type="submit"]', form);
      var sent = $('.form-sent', form);

      function showSent() {
        $('.form-open', form).hidden = true;
        var label = $('[data-chan-label]', sent);       // у запасному екрані його немає
        if (label) label.textContent = CHAN_LABEL[chan];
        sent.hidden = false;
        $('p', sent).focus();
      }
      // Запасний сценарій: Telegram відкриває сам клієнт кліком по кнопці
      // (window.open після fetch браузер блокує як спливаюче вікно)
      function fallback() {
        var text = 'Доброго дня! Заявка з сайту UAHelp.\nІм’я: ' + (name || '-') + '\nТелефон: ' + phoneVal + '\nЗв’язок: ' + CHAN_NAME[chan];
        var url = telegramUrl(text);
        var ps = $$('p', sent);
        ps[0].textContent = 'Майже готово!';
        ps[1].textContent = 'Не вдалося надіслати заявку автоматично. Натисніть кнопку нижче - відкриється Telegram із готовим текстом заявки, залишиться тільки надіслати.';
        var link = $('.form-tg', sent);
        if (link && url) { link.href = url; link.hidden = false; }
        showSent();
      }

      if (!endpoint) { fallback(); return; }
      sending = true;
      submitBtn.disabled = true;
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 10000);
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          name: name,
          phone: phoneVal,
          channel: chan,
          website: $('input[name="website"]', form).value
        }),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) { return r.ok; }, function () { return false; })
        .then(function (ok) {
          clearTimeout(timer);
          if (ok) showSent(); else fallback();
        });
    });
  });
})();
