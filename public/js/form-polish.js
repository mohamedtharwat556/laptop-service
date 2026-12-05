/* YAS form polish: Arabic validation messages, mobile keyboards, double-submit guard,
   in-page success/error notices instead of alert(). Does not touch payloads, ids or handlers. */
(function () {
  'use strict';
  var AR_DIGITS = '٠١٢٣٤٥٦٧٨٩', FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  function latin(s) {
    return String(s).replace(/[٠-٩]/g, function (d) { return AR_DIGITS.indexOf(d); })
                    .replace(/[۰-۹]/g, function (d) { return FA_DIGITS.indexOf(d); });
  }
  function labelOf(el) {
    var g = el.closest('.form-group'); var l = g && g.querySelector('.form-label');
    return l ? l.textContent.replace('*', '').replace(/\s+/g, ' ').trim() : '';
  }
  function phoneOk(v) { var d = latin(v).replace(/[\s\-()]/g, ''); return /^\+?\d{8,15}$/.test(d); }

  function messageFor(el) {
    var v = el.validity, name = labelOf(el);
    if (el.type === 'tel' && !v.valueMissing && el.value && !phoneOk(el.value)) return 'رقم الهاتف غير صحيح. اكتب 11 رقم مثل 01012345678';
    if (v.valueMissing) return el.tagName === 'SELECT' ? 'من فضلك اختر ' + (name || 'قيمة') : 'من فضلك اكتب ' + (name || 'هذا الحقل');
    if (v.typeMismatch) return el.type === 'email' ? 'البريد الإلكتروني غير صحيح' : 'القيمة المدخلة غير صحيحة';
    if (v.rangeUnderflow) return 'القيمة أقل من الحد الأدنى (' + el.min + ')';
    if (v.rangeOverflow) return 'القيمة أكبر من الحد الأقصى (' + el.max + ')';
    if (v.tooShort) return 'النص قصير جدا';
    if (v.patternMismatch) return 'الصيغة المدخلة غير صحيحة';
    return 'القيمة المدخلة غير صحيحة';
  }
  function clearError(el) {
    el.removeAttribute('aria-invalid'); el.setCustomValidity && el.setCustomValidity('');
    var n = el.parentElement && el.parentElement.querySelector(':scope > .field-error, :scope + .field-error');
    var host = el.closest('.form-group') || el.parentElement;
    var e = host && host.querySelector('.field-error[data-for="' + (el.name || el.id) + '"]');
    if (e) e.remove();
  }
  function showError(el, msg) {
    clearError(el);
    el.setAttribute('aria-invalid', 'true');
    var host = el.closest('.form-group') || el.parentElement;
    var e = document.createElement('div');
    e.className = 'field-error'; e.setAttribute('role', 'alert'); e.dataset['for'] = el.name || el.id; e.textContent = msg;
    host.appendChild(e);
  }

  // ---- keyboards / autofill hints
  function tune(root) {
    root.querySelectorAll('input,textarea,select').forEach(function (el) {
      if (el.dataset.tuned) return; el.dataset.tuned = '1';
      var n = el.name || '';
      if (el.type === 'tel') { el.setAttribute('inputmode', 'tel'); el.setAttribute('autocomplete', 'tel'); el.setAttribute('maxlength', '20'); el.setAttribute('enterkeyhint', 'next'); }
      else if (n === 'fullName' || n === 'employeeName') { el.setAttribute('autocomplete', 'name'); el.setAttribute('enterkeyhint', 'next'); }
      else if (n === 'serialNumber') { el.setAttribute('autocapitalize', 'characters'); el.setAttribute('autocomplete', 'off'); el.setAttribute('spellcheck', 'false'); el.setAttribute('autocorrect', 'off'); }
      else if (n === 'laptopModel' || n === 'laptopBrandOther' || n === 'laptopModelOther') { el.setAttribute('autocomplete', 'off'); el.setAttribute('enterkeyhint', 'next'); }
      else if (el.type === 'number') { el.setAttribute('inputmode', 'numeric'); }
      else if (el.type === 'email') { el.setAttribute('inputmode', 'email'); el.setAttribute('autocomplete', 'email'); el.setAttribute('autocapitalize', 'none'); }
      else if (n === 'username') { el.setAttribute('autocomplete', 'username'); el.setAttribute('autocapitalize', 'none'); el.setAttribute('autocorrect', 'off'); el.setAttribute('spellcheck', 'false'); }
      else if (el.type === 'password') { el.setAttribute('autocomplete', 'current-password'); }
      else if (n === 'searchTerm') { el.setAttribute('enterkeyhint', 'search'); }
      if (el.tagName === 'TEXTAREA') el.setAttribute('enterkeyhint', 'enter');
      if (el.type === 'file') styleFile(el);
    });
  }

  // ---- Arabic file picker (same input name, same change behaviour)
  function styleFile(input) {
    if (input.dataset.yasFile || input.closest('.yas-file')) return;
    input.dataset.yasFile = '1';
    var wrap = document.createElement('div'); wrap.className = 'yas-file';
    var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'yas-file-btn';
    var ic = document.createElement('i'); ic.className = 'fas fa-image'; ic.setAttribute('aria-hidden', 'true');
    var lbl = document.createElement('span'); lbl.textContent = 'اختر صورة';
    btn.appendChild(ic); btn.appendChild(lbl);
    var nm = document.createElement('span'); nm.className = 'yas-file-name'; nm.textContent = 'لم يتم اختيار ملف';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(btn); wrap.appendChild(nm); wrap.appendChild(input);
    input.classList.add('yas-file-input');
    btn.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () {
      nm.textContent = (input.files && input.files[0]) ? input.files[0].name : 'لم يتم اختيار ملف';
      wrap.classList.toggle('has-file', !!(input.files && input.files[0]));
    });
  }

  // ---- Arabic digits to Latin in phone/number fields
  document.addEventListener('input', function (e) {
    var el = e.target; if (!el || !el.matches) return;
    if (el.matches('input[type=tel],input[name=searchTerm]')) {
      var v = el.value, nv = latin(v); if (v !== nv) { var p = el.selectionStart; el.value = nv; try { el.setSelectionRange(p, p); } catch (x) {} }
    }
    if (el.getAttribute('aria-invalid')) clearError(el);
  }, true);
  document.addEventListener('change', function (e) { if (e.target.getAttribute && e.target.getAttribute('aria-invalid')) clearError(e.target); }, true);

  // ---- validation: Arabic, inline, no browser bubbles
  document.addEventListener('invalid', function (e) {
    var el = e.target; if (!window.__yasShow) return; e.preventDefault();
    showError(el, messageFor(el));
    var form = el.form; if (form && !form.__firstInvalidDone) {
      form.__firstInvalidDone = true;
      try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus({ preventScroll: true }); } catch (x) {}
      setTimeout(function () { form.__firstInvalidDone = false; }, 300);
    }
  }, true);

  // browser validation on a submit click fires 'invalid' events: show messages only then
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button[type=submit],input[type=submit],form button:not([type])');
    if (!b || !b.form) return;
    checkPhones(b.form);
    window.__yasShow = true; setTimeout(function () { window.__yasShow = false; }, 0);
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.form && e.target.tagName === 'INPUT') { checkPhones(e.target.form); window.__yasShow = true; setTimeout(function () { window.__yasShow = false; }, 0); }
  }, true);

  // phone check runs before the form's own handler (capture phase)
  function checkPhones(form) {
    var bad = null;
    form.querySelectorAll('input[type=tel], input[name*=phone], input[id*=phone], input[name*=Phone], input[name*=mobile], input[name*=Mobile]').forEach(function (t) {
      if (t.readOnly || t.disabled) return;
      if (t.value && !phoneOk(t.value)) { t.setCustomValidity('رقم الهاتف غير صحيح'); bad = bad || t; } else t.setCustomValidity('');
    });
    return !bad;
  }

  // ---- double-submit guard + loading state
  var NOTICE_ROOT;
  function busy(form, on) {
    var btn = form.querySelector('button[type=submit],input[type=submit]'); form.__busy = on;
    if (!btn) return;
    if (on) { btn.__html = btn.innerHTML; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.innerHTML = '<span class="yas-spin"></span> جارٍ الإرسال...'; }
    else if (btn.__html != null) { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.innerHTML = btn.__html; btn.__html = null; }
  }
  document.addEventListener('submit', function (e) {
    var form = e.target; if (!form || form.tagName !== 'FORM') return;
    if (form.id === 'trackForm') return; // two-field lookup: the page validates and fetches itself
    if (form.__busy) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    form.querySelectorAll('.field-error').forEach(function (x) { x.remove(); });
    window.__yasShow = true;
    var ok = checkPhones(form) && form.checkValidity();
    window.__yasShow = false;
    if (!ok) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (form.id === 'staffLoginForm' || form.id === 'hikvisionLoginForm' || form.id === 'trackingForm' || form.id === 'trackForm') return; // synchronous / search
    busy(form, true);
    clearTimeout(form.__t); form.__t = setTimeout(function () { busy(form, false); }, 30000);
    window.__yasActiveForm = form;
  }, true);

  // after form.reset(): clear stale errors, keep today's date as default for the received date
  document.addEventListener('reset', function (e) {
    var f = e.target;
    setTimeout(function () {
      f.querySelectorAll('[aria-invalid]').forEach(clearError);
      f.querySelectorAll('.field-error').forEach(function (x) { x.remove(); });
      var d = f.querySelector('input#receivedDate'); if (d && !d.value) d.value = new Date().toISOString().slice(0, 10);
    }, 0);
  }, true);

  // ---- notices instead of alert()
  function closeNotice() { if (NOTICE_ROOT) { NOTICE_ROOT.remove(); NOTICE_ROOT = null; } }
  function notice(msg) {
    closeNotice();
    var text = String(msg == null ? '' : msg), bad0 = /^(خطأ|فشل|حدث خطأ|يرجى|يجب|لا يمكن)/.test(text.trim()) || /خطأ|فشل/.test(text.split('\n')[0]);
    var bad = bad0;
    if (bad && /[A-Za-z]{4,}/.test(text) && !/نجاح/.test(text)) text = 'تعذر إرسال الطلب الآن. تأكد من الاتصال بالإنترنت وحاول مرة أخرى. بياناتك لم تُمسح.';
    var root = document.createElement('div'); root.className = 'yas-notice'; root.setAttribute('role', 'alertdialog'); root.setAttribute('aria-modal', 'true');
    var box = document.createElement('div'); box.className = 'yas-notice-box ' + (bad ? 'is-error' : 'is-ok');
    var ic = document.createElement('div'); ic.className = 'yas-notice-icon'; ic.textContent = bad ? '!' : '✓';
    var p = document.createElement('p'); p.textContent = text.replace(/^\s+|\s+$/g, '');
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-primary'; b.textContent = 'حسنا'; b.onclick = closeNotice;
    box.appendChild(ic); box.appendChild(p); box.appendChild(b); root.appendChild(box); document.body.appendChild(root);
    root.addEventListener('click', function (ev) { if (ev.target === root) closeNotice(); });
    document.addEventListener('keydown', function esc(ev) { if (ev.key === 'Escape') { closeNotice(); document.removeEventListener('keydown', esc); } });
    NOTICE_ROOT = root; setTimeout(function () { b.focus(); }, 30);
  }
  var nativeAlert = window.alert;
  window.alert = function (m) {
    try {
      if (window.__yasActiveForm) { busy(window.__yasActiveForm, false); clearTimeout(window.__yasActiveForm.__t); window.__yasActiveForm = null; }
      notice(m);
    } catch (x) { nativeAlert.call(window, m); }
  };

  document.addEventListener('DOMContentLoaded', function () {
    tune(document);
    new MutationObserver(function () { tune(document); }).observe(document.body, { childList: true, subtree: true });
  });
})();
