/* Public order tracking: two fields, one server lookup, only that customer's orders. */
(function () {
    'use strict';

    var form = document.getElementById('trackForm');
    if (!form) return;

    var nameInput = document.getElementById('trackName');
    var deviceInput = document.getElementById('trackDevice');
    var submitBtn = document.getElementById('trackSubmit');
    var errorBox = document.getElementById('trackError');
    var resultBox = document.getElementById('trackResult');

    var STATUS_AR = {
        'received': 'تم الاستلام',
        'under maintenance': 'تحت الصيانة',
        'ready': 'جاهز للتسليم',
        'delivered': 'تم التسليم',
        'cancelled': 'ملغي',
        'canceled': 'ملغي'
    };
    var STATUS_TONE = {
        'received': 'blue',
        'under maintenance': 'amber',
        'ready': 'green',
        'delivered': 'grey',
        'cancelled': 'red',
        'canceled': 'red'
    };

    function statusLabel(status) {
        var key = String(status || '').trim().toLowerCase();
        return STATUS_AR[key] || String(status || '—');
    }
    function statusTone(status) {
        var key = String(status || '').trim().toLowerCase();
        return STATUS_TONE[key] || 'grey';
    }

    function showError(message) {
        if (!errorBox) return;
        errorBox.textContent = message;
        errorBox.hidden = !message;
    }

    function el(tag, className, textValue) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (textValue !== undefined && textValue !== null) node.textContent = String(textValue);
        return node;
    }

    function prettyDate(value) {
        if (!value) return '';
        var d = new Date(value);
        if (isNaN(d.getTime())) return String(value);
        try {
            return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' });
        } catch (e) {
            return d.toLocaleDateString();
        }
    }

    function row(label, value) {
        if (!value) return null;
        var wrap = el('div', 'track-row');
        wrap.appendChild(el('span', 'track-row-label', label));
        wrap.appendChild(el('span', 'track-row-value', value));
        return wrap;
    }

    function card(item) {
        var box = el('article', 'track-item');
        var head = el('div', 'track-item-head');
        head.appendChild(el('span', 'track-number', item.requestNumber || 'طلب'));
        head.appendChild(el('span', 'track-status track-status-' + statusTone(item.status), statusLabel(item.status)));
        box.appendChild(head);

        var body = el('div', 'track-item-body');
        [
            row('الاسم', item.name),
            row('الجهاز', item.device || item.deviceType),
            row('استلام الجهاز', prettyDate(item.receivedDate)),
            row('التسليم المتوقع', prettyDate(item.estimatedDate)),
            row('المشكلة', item.problem)
        ].forEach(function (r) { if (r) body.appendChild(r); });
        box.appendChild(body);
        return box;
    }

    function renderResults(data) {
        resultBox.innerHTML = '';
        var items = (data && data.results) || [];
        if (!items.length) {
            var empty = el('div', 'track-empty');
            empty.appendChild(el('h3', null, 'مفيش طلب بالبيانات دي'));
            empty.appendChild(el('p', null, 'اتأكد من كتابة الاسم زي ما هو في الطلب ونوع اللابتوب، أو كلمنا على 01069143785.'));
            resultBox.appendChild(empty);
            return;
        }
        var summary = el('p', 'track-summary', items.length === 1 ? 'لقينا طلب واحد' : 'لقينا ' + items.length + ' طلبات');
        resultBox.appendChild(summary);
        items.forEach(function (item) { resultBox.appendChild(card(item)); });
    }

    function renderFailure(message) {
        resultBox.innerHTML = '';
        var box = el('div', 'track-empty');
        box.appendChild(el('h3', null, message || 'تعذر البحث الآن'));
        box.appendChild(el('p', null, 'حاول تاني بعد شوية أو كلمنا على 01069143785.'));
        resultBox.appendChild(box);
    }

    form.addEventListener('submit', function (event) {
        event.preventDefault();
        showError('');

        var name = (nameInput.value || '').replace(/\s+/g, ' ').trim();
        var device = (deviceInput.value || '').replace(/\s+/g, ' ').trim();

        if (name.length < 3) {
            showError('اكتب الاسم بالكامل (3 حروف على الأقل).');
            nameInput.focus();
            return;
        }
        if (device.length < 2) {
            showError('اكتب نوع اللابتوب (مثال: HP أو Lenovo).');
            deviceInput.focus();
            return;
        }

        var label = submitBtn.querySelector('span');
        var original = label ? label.textContent : '';
        submitBtn.disabled = true;
        if (label) label.textContent = 'جاري البحث...';
        resultBox.innerHTML = '';

        var url = '/api/track?name=' + encodeURIComponent(name) + '&device=' + encodeURIComponent(device);

        fetch(url, { headers: { 'Accept': 'application/json' } })
            .then(function (response) {
                return response.json().then(function (body) {
                    return { ok: response.ok, status: response.status, body: body };
                });
            })
            .then(function (res) {
                if (!res.ok) {
                    if (res.status === 400) {
                        showError((res.body && res.body.message) || 'اكتب الاسم بالكامل.');
                        renderFailure('البيانات ناقصة');
                        return;
                    }
                    renderFailure('تعذر البحث الآن');
                    return;
                }
                renderResults(res.body);
            })
            .catch(function () {
                renderFailure('تعذر البحث الآن');
            })
            .then(function () {
                submitBtn.disabled = false;
                if (label) label.textContent = original;
            });
    });
})();
