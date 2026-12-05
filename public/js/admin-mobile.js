/* Dashboard mobile helper: card labels for wide tables, drawer close. Visual only, no data access. */
(function () {
  'use strict';
  var scheduled = false;
  var AR = {
    'Request': 'الطلب', '# Request': 'رقم الطلب', '#Request': 'رقم الطلب', 'Request ID': 'رقم الطلب', 'ID': 'الرقم', 'Customer': 'العميل',
    'Customer Name': 'اسم العميل', 'Phone': 'الهاتف', 'Phone Number': 'رقم الهاتف',
    'Device': 'الجهاز', 'Device Type': 'نوع الجهاز', 'Model': 'الموديل', 'Brand': 'الماركة',
    'Serial': 'السيريال', 'Serial Number': 'الرقم التسلسلي', 'Status': 'الحالة',
    'Priority': 'الأولوية', 'Cost': 'التكلفة', 'Price': 'السعر', 'Technician': 'الفني',
    'Received': 'تاريخ الاستلام', 'Received Date': 'تاريخ الاستلام', 'Date': 'التاريخ',
    'Actions': 'الإجراءات', 'Notes': 'ملاحظات', 'Problem': 'المشكلة', 'Issue': 'العطل',
    'Type': 'النوع', 'Total': 'الإجمالي', 'Count': 'العدد', 'Name': 'الاسم',
    'Username': 'اسم المستخدم', 'Role': 'الصلاحية', 'Company': 'الشركة',
    'Employee': 'الموظف', 'Quantity': 'الكمية', 'Delivery': 'التسليم',
    'Delivered': 'تم التسليم', 'Created': 'تاريخ الإنشاء', 'Updated': 'آخر تحديث',
    'Description': 'الوصف', 'Category': 'التصنيف', 'Item': 'الصنف', 'Value': 'القيمة',
    'Staff': 'الموظف', 'By': 'بواسطة', 'Status ': 'الحالة', 'Hikvision': 'Hikvision',
    'Distribution': 'التوزيع', 'Total Requests': 'إجمالي الطلبات', 'Devices': 'الأجهزة'
  };
  function ar(n) { var k = (n || '').replace(/^#\s*/, '').trim(); return AR[n] || AR[k] || n; }
  function label(table) {
    var ths = table.querySelectorAll('thead th');
    if (ths.length < 6) { table.classList.remove('yas-cards'); return; }
    var names = [].map.call(ths, function (h) { return h.textContent.replace(/\s+/g, ' ').trim(); });
    table.classList.add('yas-cards');
    table.querySelectorAll('tbody tr').forEach(function (tr) {
      [].forEach.call(tr.children, function (td, i) {
        if (td.tagName !== 'TD') return;
        var n = ar(names[i] || '');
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
