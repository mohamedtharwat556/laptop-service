/* Dashboard mobile helper: card labels for wide tables, drawer close. Visual only, no data access. */
(function () {
  'use strict';
  var scheduled = false;
  function label(table) {
    var ths = table.querySelectorAll('thead th');
    if (ths.length < 6) { table.classList.remove('yas-cards'); return; }
    var names = [].map.call(ths, function (h) { return h.textContent.replace(/\s+/g, ' ').trim(); });
    table.classList.add('yas-cards');
    table.querySelectorAll('tbody tr').forEach(function (tr) {
      [].forEach.call(tr.children, function (td, i) {
        if (td.tagName !== 'TD') return;
        var n = names[i] || '';
        if (td.getAttribute('data-label') !== n) td.setAttribute('data-label', n);
      });
    });
  }
  function run() { scheduled = false; document.querySelectorAll('.dashboard-main table').forEach(label); }
  function schedule() { if (!scheduled) { scheduled = true; requestAnimationFrame(run); } }
  document.addEventListener('DOMContentLoaded', function () {
    run();
    var main = document.querySelector('.dashboard-main');
    if (main) new MutationObserver(schedule).observe(main, { childList: true, subtree: true });
    var sb = document.querySelector('.sidebar');
    if (sb) {
      sb.addEventListener('click', function (e) { if (e.target.closest('.sidebar-nav-link')) sb.classList.remove('active'); });
      document.addEventListener('click', function (e) {
        if (sb.classList.contains('active') && !sb.contains(e.target) && !e.target.closest('.sidebar-toggle')) sb.classList.remove('active');
      });
    }
  });
})();
