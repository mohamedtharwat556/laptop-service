/**
 * YAS Laptop Service Center - on-demand heavy libraries
 *
 * html2canvas and jsPDF are only needed when someone exports an image or a PDF.
 * They used to load on every admin page view; now they load the first time a
 * feature asks for them.
 */
(function () {
    const SOURCES = {
        html2canvas: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
        jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
    };

    function loadScript(src) {
        return new Promise(function (resolve, reject) {
            const existing = document.querySelector('script[data-lazy-src="' + src + '"]');
            if (existing) {
                if (existing.dataset.loaded === '1') return resolve();
                existing.addEventListener('load', function () { resolve(); });
                existing.addEventListener('error', reject);
                return;
            }
            const s = document.createElement('script');
            s.src = src;
            s.async = true;
            s.dataset.lazySrc = src;
            s.onload = function () { s.dataset.loaded = '1'; resolve(); };
            s.onerror = function () { reject(new Error('failed to load ' + src)); };
            document.head.appendChild(s);
        });
    }

    window.YASLazy = {
        loadScript: loadScript,
        html2canvas: function () {
            if (window.html2canvas) return Promise.resolve(window.html2canvas);
            return loadScript(SOURCES.html2canvas).then(function () { return window.html2canvas; });
        },
        jsPDF: function () {
            if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
            return loadScript(SOURCES.jspdf).then(function () { return window.jspdf && window.jspdf.jsPDF; });
        }
    };
})();
