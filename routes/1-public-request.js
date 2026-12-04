// Public, narrow endpoint: lets a customer submit ONE new maintenance request.
// It only inserts. It never reads, updates or deletes existing rows.
const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
);

const SOURCE = 'عميل - الموقع';
const hits = new Map(); // ip -> [timestamps] (best effort per serverless instance)

function tooMany(ip) {
    const now = Date.now();
    const arr = (hits.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
    if (arr.length >= 3) { hits.set(ip, arr); return true; }
    arr.push(now); hits.set(ip, arr);
    if (hits.size > 2000) hits.clear();
    return false;
}
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

router.post('/', async (req, res) => {
    try {
        const b = req.body || {};
        if (b.website) return res.json({ ok: true }); // honeypot: bots fill it, answer quietly
        const ip = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
        if (tooMany(ip)) return res.status(429).json({ error: 'طلبات كتير في وقت قصير، جرّب بعد شوية أو كلّمنا على الموبايل.' });

        const fullName = clean(b.fullName, 80);
        const phone = clean(b.phone, 20).replace(/[^\d+]/g, '');
        const brand = clean(b.laptopBrand, 40);
        const model = clean(b.laptopModel, 60);
        const problem = clean(b.problemDescription, 1000);
        if (fullName.length < 2) return res.status(400).json({ error: 'اكتب اسمك.' });
        if (!/^\+?\d{10,15}$/.test(phone)) return res.status(400).json({ error: 'رقم التليفون مش مظبوط.' });
        if (!brand || !model) return res.status(400).json({ error: 'اكتب ماركة وموديل اللابتوب.' });
        if (problem.length < 8) return res.status(400).json({ error: 'اوصف المشكلة بجملة على الأقل.' });

        // global safety cap: at most 40 customer submissions per hour across the site
        const since = new Date(Date.now() - 3600 * 1000).toISOString();
        const { count } = await supabase.from('requests').select('id', { count: 'exact', head: true }).eq('recorded_by', SOURCE).gte('created_at', since);
        if ((count || 0) >= 40) return res.status(429).json({ error: 'الموقع مزدحم دلوقتي، كلّمنا على الموبايل.' });

        // next number, same "YAS n" format the staff form uses
        const { data: rows } = await supabase.from('requests').select('request_number').like('request_number', 'YAS %').order('created_at', { ascending: false }).limit(200);
        let max = 0;
        (rows || []).forEach(r => { const m = /YAS\s+(\d+)/.exec(r.request_number || ''); if (m) max = Math.max(max, parseInt(m[1], 10)); });
        const requestNumber = `YAS ${max + 1}`;

        const now = new Date().toISOString();
        const row = {
            request_number: requestNumber, request_type: 'single', full_name: fullName, phone,
            email: '', referral_code: '', recorded_by: SOURCE,
            laptop_brand: brand, laptop_model: model, serial_number: '',
            received_date: now.slice(0, 10), problem_description: problem,
            status: 'Received', priority: 'Medium', cost: 0, device_image: null,
            created_at: now, updated_at: now
        };
        const { data, error } = await supabase.from('requests').insert([row]).select('id, request_number');
        if (error) throw error;
        res.json({ ok: true, requestNumber: data[0].request_number, id: data[0].id });
    } catch (e) {
        console.error('public-request error:', e.message);
        res.status(500).json({ error: 'حصلت مشكلة، جرّب تاني أو كلّمنا على الموبايل.' });
    }
});

module.exports = router;
