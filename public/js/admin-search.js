/* Dashboard search: icon inside the field, debounced search, clear button.
   Same input id and same submit handler as before; the gold button is hidden, not removed. */
(function () {
  'use strict';
  function init() {
    var form = document.getElementById('globalSearchForm');
    var input = document.getElementById('globalSearchInput');
    if (!form || !input || form.dataset.yasSearch) return;
    form.dataset.yasSearch = '1';

    var row = form.querySelector('div');
    if (!row) return;
    var btn = form.querySelector('button[type="submit"]');
    if (btn) btn.classList.add('yas-search-btn-hidden');

    var box = document.createElement('div');
    box.className = 'yas-search-box';
    row.parentNode.insertBefore(box, row);
    box.appendChild(row);

    var icon = document.createElement('i');
    icon.className = 'fas fa-search yas-search-icon';
    icon.setAttribute('aria-hidden', 'true');

    var clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'yas-search-clear';
    clear.setAttribute('aria-label', 'مسح البحث');
    clear.innerHTML = '&times;';

    box.appendChild(icon);
    box.appendChild(clear);

    function sync() { box.classList.toggle('has-text', input.value.trim().length > 0); }

    var timer = null;
    input.addEventListener('input', function () {
      sync();
      clearTimeout(timer);
      var v = input.value.trim();
      if (v.length < 2) return;
      timer = setTimeout(function () {
        if (v === input.value.trim()) form.requestSubmit();
      }, 450);
    });
    input.addEventListener('keydown', function () { clearTimeout(timer); });

    clear.addEventListener('click', function () {
      input.value = '';
      sync();
      input.focus();
      var res = document.getElementById('globalSearchResults');
      if (res) res.innerHTML = '';
      var dl = document.getElementById('downloadExcelBtn');
      if (dl) dl.style.display = 'none';
    });

    sync();
  }
  document.addEventListener('DOMContentLoaded', init);
})();
