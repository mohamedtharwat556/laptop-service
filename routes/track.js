const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

// Strip characters that would break a PostgREST filter, then trim to a sane length.
function clean(value) {
    return String(value || '')
        .replace(/[%,()*"\\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);
}

function text(value) {
    return String(value || '').toLowerCase();
}

function matchesDevice(row, device) {
    if (!device) return true;
    const needle = text(device);
    return text(row.laptop_model).includes(needle) ||
        text(row.laptop_brand).includes(needle) ||
        text(row.device_type).includes(needle);
}

function deviceLabel(row) {
    return [row.laptop_brand, row.laptop_model].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

// Public order tracking: the customer types their name and the laptop type and
// gets back only their own matching orders. Nothing else leaves the server.
router.get('/', async (req, res) => {
    const name = clean(req.query.name);
    const device = clean(req.query.device);

    if (name.length < 3) {
        return res.status(400).json({
            error: 'name_too_short',
            message: 'اكتب الاسم بالكامل (3 حروف على الأقل)'
        });
    }

    // Both fields are required: a name alone would hand back other customers' orders.
    if (device.length < 2) {
        return res.status(400).json({
            error: 'device_too_short',
            message: 'اكتب نوع اللابتوب (مثال: HP أو Lenovo)'
        });
    }

    const like = '%' + name + '%';
    const quoted = '"' + like + '"';
    const results = [];

    try {
        // 1) single laptop orders
        const normal = await supabase
            .from('requests')
            .select('request_number,full_name,laptop_brand,laptop_model,device_type,status,priority,received_date,estimated_completion_date,problem_description,created_at')
            .is('deleted_at', null)
            .ilike('full_name', like)
            .order('created_at', { ascending: false })
            .limit(10);

        if (normal.error) throw normal.error;
        (normal.data || []).forEach(row => {
            if (!matchesDevice(row, device)) return;
            results.push({
                type: 'عادي',
                requestNumber: row.request_number,
                name: String(row.full_name || '').trim(),
                device: deviceLabel(row),
                deviceType: row.device_type || '',
                status: row.status,
                priority: row.priority || '',
                receivedDate: row.received_date || row.created_at || null,
                estimatedDate: row.estimated_completion_date || null,
                problem: row.problem_description || ''
            });
        });

        // 2) company orders (company name in full_name, employee in employee_name)
        const company = await supabase
            .from('company_requests')
            .select('request_number,full_name,employee_name,laptop_brand,laptop_model,status,priority,received_date,estimated_completion_date,problem_description,created_at')
            .is('deleted_at', null)
            .ilike('employee_name', like)
            .order('created_at', { ascending: false })
            .limit(10);

        if (company.error) throw company.error;
        (company.data || []).forEach(row => {
            if (!matchesDevice(row, device)) return;
            results.push({
                type: 'شركة',
                requestNumber: row.request_number,
                name: String(row.employee_name || row.full_name || '').trim(),
                device: deviceLabel(row),
                deviceType: '',
                status: row.status,
                priority: row.priority || '',
                receivedDate: row.received_date || row.created_at || null,
                estimatedDate: row.estimated_completion_date || null,
                problem: row.problem_description || ''
            });
        });

        // 3) bulk orders: find the customer, then only their matching devices
        const bulk = await supabase
            .from('bulk_requests')
            .select('id,request_number,customer_name,status,created_at')
            .is('deleted_at', null)
            .ilike('customer_name', like)
            .order('created_at', { ascending: false })
            .limit(5);

        if (bulk.error) throw bulk.error;
        for (const row of (bulk.data || [])) {
            const devices = await supabase
                .from('bulk_request_devices')
                .select('laptop_brand,laptop_model,serial_number,status,priority,received_date,estimated_completion_date,problem_description')
                .eq('bulk_request_id', row.id)
                .is('deleted_at', null);

            if (devices.error) continue;
            const matched = (devices.data || []).filter(d => matchesDevice(d, device));
            if (!matched.length) continue;

            matched.slice(0, 10).forEach(d => {
                results.push({
                    type: 'جملة',
                    requestNumber: row.request_number,
                    name: String(row.customer_name || '').trim(),
                    device: deviceLabel(d),
                    deviceType: '',
                    status: d.status || row.status,
                    priority: d.priority || '',
                    receivedDate: d.received_date || row.created_at || null,
                    estimatedDate: d.estimated_completion_date || null,
                    problem: d.problem_description || ''
                });
            });
        }

        res.json({ count: results.length, results: results.slice(0, 20) });
    } catch (error) {
        console.error('track lookup failed:', error.message);
        res.status(500).json({ error: 'lookup_failed', message: 'تعذر البحث الآن، حاول تاني بعد شوية' });
    }
});

module.exports = router;
