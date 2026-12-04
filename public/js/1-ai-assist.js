/* YAS - AI quick diagnosis. Additive: injects its own UI, touches nothing else. */
(function () {
  'use strict';
  var ENDPOINT = 'https://obzqenhfsidayhnvffyk.supabase.co/functions/v1/yas-ai';
  var WA = 'https://wa.me/201069143785';
  var URG = { low: ['عادية', '#10b981'], medium: ['متوسطة', '#f59e0b'], high: ['مستعجلة', '#ef4444'] };
  var PRI = { low: 'Low', medium: 'Medium', high: 'High' };

  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }
  function css() {
    var s = document.createElement('style');
    s.textContent =
      '.yai-box{border:1px solid rgba(96,165,250,.35);border-radius:14px;padding:16px;margin:14px 0;background:rgba(37,99,235,.07)}' +
      '.yai-box h3{margin:0 0 6px;font-size:1.1rem}.yai-box p.yai-sub{margin:0 0 10px;font-size:.9rem;opacity:.8}' +
      '.yai-row{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px}.yai-row input{flex:1 1 140px}' +
      '.yai-btn{cursor:pointer;border:0;border-radius:10px;padding:11px 16px;font:inherit;font-weight:700;background:#2563eb;color:#fff}' +
      '.yai-btn[disabled]{opacity:.6;cursor:wait}.yai-btn.alt{background:transparent;border:1px solid #2563eb;color:inherit}' +
      '.yai-res{margin-top:12px;border-radius:12px;padding:14px;background:rgba(127,127,127,.1);line-height:1.8}' +
      '.yai-res ul{margin:6px 0 10px;padding-inline-start:20px}.yai-tag{display:inline-block;color:#fff;border-radius:20px;padding:2px 12px;font-size:.85rem;font-weight:700}' +
      '.yai-note{font-size:.8rem;opacity:.7;margin-top:8px}.yai-err{color:#ef4444}';
    document.head.appendChild(s);
  }
  function render(el, d, opts) {
    var u = URG[d.urgency] || URG.medium;
    var h = '<div><b>' + esc(d.summary) + '</b></div>' +
      '<div style="margin:6px 0">درجة الاستعجال: <span class="yai-tag" style="background:' + u[1] + '">' + u[0] + '</span> ' + esc(d.urgency_reason) + '</div>';
    if (d.causes && d.causes.length) h += '<div>الأسباب المحتملة:</div><ul>' + d.causes.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>';
    if (d.do_now && d.do_now.length && d.do_now[0]) h += '<div>اعمل دلوقتي:</div><ul>' + d.do_now.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>';
    if (d.avoid) h += '<div>تجنّب: ' + esc(d.avoid) + '</div>';
    if (d.needs_parts) h += '<div>محتاج قطع غيار؟ ' + esc(d.needs_parts) + '</div>';
    h += '<div class="yai-note">' + esc(d.note) + '</div>';
    if (opts && opts.cta) h += '<div class="yai-row" style="margin-top:12px"><a class="yai-btn" style="text-decoration:none" href="' + WA + '?text=' + encodeURIComponent(opts.cta) + '" target="_blank" rel="noopener">ابعت التشخيص لينا على واتساب</a><a class="yai-btn alt" style="text-decoration:none" href="tel:01069143785">اتصل بينا</a></div>';
    el.innerHTML = h;
  }
  function ask(payload, btn, out, opts, done) {
    if ((payload.problem || '').trim().length < 8) { out.innerHTML = '<span class="yai-err">اكتب وصف أطول شوية للمشكلة (جملة على الأقل).</span>'; return; }
    btn.disabled = true; var old = btn.textContent; btn.textContent = 'بحلل...'; out.innerHTML = '';
    var ctl = new AbortController(); var to = setTimeout(function () { ctl.abort(); }, 25000);
    fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: ctl.signal })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (!x.ok) throw new Error(x.j && x.j.error === 'rate_limited' ? 'كتير في وقت قصير، جرّب بعد دقيقة.' : 'الخدمة مشغولة دلوقتي، جرّب تاني.');
        render(out, x.j, opts); if (done) done(x.j);
      })
      .catch(function (e) { out.innerHTML = '<span class="yai-err">' + esc(e.name === 'AbortError' ? 'اتأخر الرد، جرّب تاني.' : e.message) + '</span>'; })
      .then(function () { clearTimeout(to); btn.disabled = false; btn.textContent = old; });
  }

  function home() {
    var contact = document.getElementById('contact'); if (!contact) return;
    var sec = document.createElement('section'); sec.id = 'ai-diagnose'; sec.className = 'section';
    sec.innerHTML = '<h2 class="section-title">شخّص عطل لابتوبك في ثواني</h2>' +
      '<div class="yai-box glass-card"><p class="yai-sub">اكتب المشكلة بكلامك، والذكاء الاصطناعي يديك تشخيص مبدئي ودرجة الاستعجال. التشخيص النهائي بعد فحص الفني.</p>' +
      '<div class="yai-row"><input class="form-input" id="yaiBrand" placeholder="الماركة (Dell, HP...)" maxlength="40"><input class="form-input" id="yaiModel" placeholder="الموديل (اختياري)" maxlength="40"></div>' +
      '<textarea class="form-textarea" id="yaiProblem" rows="3" maxlength="1000" placeholder="مثال: اللاب بيفصل لوحده والمروحة صوتها عالي"></textarea>' +
      '<div class="yai-row" style="margin-top:8px"><button type="button" class="yai-btn" id="yaiGo">شخّص المشكلة</button></div><div id="yaiOut"></div></div>';
    contact.parentNode.insertBefore(sec, contact);
    var go = document.getElementById('yaiGo'), out = document.getElementById('yaiOut');
    go.addEventListener('click', function () {
      var b = document.getElementById('yaiBrand').value, m = document.getElementById('yaiModel').value, p = document.getElementById('yaiProblem').value;
      var q = 'أهلا، عندي مشكلة في لابتوب ' + (b + ' ' + m).trim() + ': ' + p.slice(0, 500) + '\nعايز أعرف الصيانة ومواعيد الفحص.';
      ask({ brand: b, model: m, problem: p }, go, out, { cta: q });
    });
  }

  function form() {
    var ta = document.querySelector('textarea[name="problemDescription"]'); if (!ta) return;
    var form = ta.form, qs = new URLSearchParams(location.search);
    if (qs.get('problem') && !ta.value) ta.value = qs.get('problem');
    var m = form.querySelector('[name="laptopModel"]'); if (qs.get('model') && m && !m.value) m.value = qs.get('model');
    var sel = form.querySelector('[name="laptopBrand"]');
    if (qs.get('brand') && sel) { for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value.toLowerCase() === qs.get('brand').toLowerCase()) { sel.value = sel.options[i].value; sel.dispatchEvent(new Event('change', { bubbles: true })); } }
    var box = document.createElement('div'); box.className = 'yai-box';
    box.innerHTML = '<p class="yai-sub" style="margin:0 0 8px">مش متأكد من الأولوية؟ خلّي الذكاء الاصطناعي يحلل الوصف ويقترحها.</p><button type="button" class="yai-btn alt" id="yaiAnalyze">حلّل المشكلة واقترح الأولوية</button><div id="yaiOut2"></div>';
    ta.parentNode.appendChild(box);
    var btn = box.querySelector('#yaiAnalyze'), out = box.querySelector('#yaiOut2');
    btn.addEventListener('click', function () {
      var brand = (form.querySelector('[name="laptopBrand"]') || {}).value || '', model = (m || {}).value || '';
      ask({ brand: brand, model: model, problem: ta.value }, btn, out, null, function (d) {
        var p = form.querySelector('[name="priority"]'); if (p && PRI[d.urgency]) p.value = PRI[d.urgency];
        out.insertAdjacentHTML('beforeend', '<div class="yai-note">اتظبطت الأولوية على: ' + esc(URG[d.urgency][0]) + ' (تقدر تغيّرها).</div>');
      });
    });
  }
  function init() { css(); home(); form(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
