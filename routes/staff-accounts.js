/**
 * Staff self-registration and the owner's approval queue.
 *
 * POST /api/staff/register          - public: a staff member asks for an account
 * GET  /api/staff/requests          - Admin2026 only: the pending and reviewed lists
 * POST /api/staff/requests/:id/approve - Admin2026 only: activate with a role
 * POST /api/staff/requests/:id/reject  - Admin2026 only: keep the account blocked
 */
const express = require('express');
const router = express.Router();
const staffAccounts = require('../server/staff-accounts');
const { requireApprover, accountExists, listBuiltInAccounts, APPROVER_USERNAME } = require('../server/auth');

// Roles a new account can be given when it is approved.
// Each one is scoped to a job in the workshop.
const ROLES = ['receiver', 'technician', 'delivery', 'admin', 'company'];

const TAKEN = 'اسم المستخدم ده موجود بالفعل، اختار اسم تاني';
const SETUP = 'خدمة الحسابات لسه محتاجة خطوة إعداد من المسؤول';

function clean(value, max) {
    return String(value == null ? '' : value).trim().slice(0, max || 200);
}

router.post('/register', async (req, res) => {
    const body = req.body || {};
    const name = clean(body.name, 80);
    const phone = clean(body.phone, 20);
    const username = clean(body.username, 32);
    const password = String(body.password == null ? '' : body.password);

    if (name.length < 3) {
        return res.status(400).json({ error: 'invalid_name', message: 'اكتب الاسم بالكامل' });
    }
    if (!/^[0-9+\s-]{8,20}$/.test(phone)) {
        return res.status(400).json({ error: 'invalid_phone', message: 'اكتب رقم موبايل صحيح' });
    }
    if (!/^[A-Za-z0-9._\u0600-\u06FF-]{3,32}$/.test(username)) {
        return res.status(400).json({ error: 'invalid_username', message: 'اسم المستخدم من 3 لـ 32 حرف، حروف وأرقام فقط' });
    }
    if (password.length < 8) {
        return res.status(400).json({ error: 'weak_password', message: 'كلمة المرور لازم تكون 8 حروف على الأقل' });
    }

    // The three built-in accounts are not in the table, so check them too.
    if (accountExists(username)) {
        return res.status(409).json({ error: 'username_taken', message: TAKEN });
    }

    try {
        const existing = await staffAccounts.findByUsername(username);
        if (existing) {
            return res.status(409).json({ error: 'username_taken', message: TAKEN });
        }
        const created = await staffAccounts.createRequest({ username, password, name, phone });
        res.status(201).json({
            ok: true,
            message: 'تم إرسال طلبك، استنى موافقة المسؤول قبل ما تقدر تدخل',
            request: { username: created.username, name: created.name, requestedAt: created.requestedAt }
        });
    } catch (error) {
        if (staffAccounts.isSetupError(error)) {
            console.error('staff_accounts table is missing - run supabase/migrations/create_staff_accounts.sql');
            return res.status(503).json({ error: 'setup_needed', message: SETUP });
        }
        if (String(error.code) === '23505') {
            return res.status(409).json({ error: 'username_taken', message: TAKEN });
        }
        console.error('Error creating staff request:', error);
        res.status(500).json({ error: 'server_error', message: 'حصلت مشكلة، جرب تاني' });
    }
});

// Everything below is the owner's approval queue: Admin2026 only, checked on
// the server so hiding the buttons is not the protection.
router.get('/requests', requireApprover, async (req, res) => {
    try {
        const [pending, rejected, active] = await Promise.all([
            staffAccounts.listByStatus('pending'),
            staffAccounts.listByStatus('rejected'),
            staffAccounts.listByStatus('active')
        ]);
        res.json({ pending, rejected, active });
    } catch (error) {
        if (staffAccounts.isSetupError(error)) {
            return res.status(503).json({ error: 'setup_needed', message: SETUP });
        }
        console.error('Error loading staff requests:', error);
        res.status(500).json({ error: 'server_error', message: 'حصلت مشكلة في تحميل الطلبات' });
    }
});

router.post('/requests/:id/approve', requireApprover, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const role = clean((req.body || {}).role, 20);
    if (!id) return res.status(400).json({ error: 'invalid_id', message: 'طلب غير صحيح' });
    if (ROLES.indexOf(role) === -1) {
        return res.status(400).json({ error: 'invalid_role', message: 'اختار صلاحية لل حساب' });
    }
    try {
        const updated = await staffAccounts.approve(id, role, req.staff.username);
        if (!updated) return res.status(404).json({ error: 'not_found', message: 'الطلب مش موجود أو اتراجع عنه' });
        res.json({ ok: true, account: updated });
    } catch (error) {
        if (staffAccounts.isSetupError(error)) {
            return res.status(503).json({ error: 'setup_needed', message: SETUP });
        }
        console.error('Error approving staff request:', error);
        res.status(500).json({ error: 'server_error', message: 'حصلت مشكلة، جرب تاني' });
    }
});

router.post('/requests/:id/reject', requireApprover, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'invalid_id', message: 'طلب غير صحيح' });
    try {
        const updated = await staffAccounts.reject(id, req.staff.username);
        if (!updated) return res.status(404).json({ error: 'not_found', message: 'الطلب مش موجود أو اتراجع عنه' });
        res.json({ ok: true, account: updated });
    } catch (error) {
        if (staffAccounts.isSetupError(error)) {
            return res.status(503).json({ error: 'setup_needed', message: SETUP });
        }
        console.error('Error rejecting staff request:', error);
        res.status(500).json({ error: 'server_error', message: 'حصلت مشكلة، جرب تاني' });
    }
});

// Remove a rejected (or still pending) registration for good. Approver only.
router.post('/requests/:id/delete', requireApprover, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'invalid_id', message: 'طلب غير صحيح' });
    try {
        const deleted = await staffAccounts.deleteRequestById(id);
        if (!deleted) return res.status(404).json({ error: 'not_found', message: 'الطلب مش موجود أو اتحوّل لحساب مفعّل' });
        res.json({ ok: true });
    } catch (error) {
        if (staffAccounts.isSetupError(error)) {
            return res.status(503).json({ error: 'setup_needed', message: SETUP });
        }
        console.error('Error deleting staff request:', error);
        res.status(500).json({ error: 'server_error', message: 'حصلت مشكلة، جرب تاني' });
    }
});

// The accounts the owner can delete: the built-in ones plus the approved staff.
router.get('/accounts', requireApprover, async (req, res) => {
    try {
        const deleted = await staffAccounts.listDeleted();
        const gone = {};
        deleted.forEach(function (row) { gone[String(row.username).toLowerCase()] = true; });

        const builtins = listBuiltInAccounts()
            .filter(function (account) { return !gone[account.username.toLowerCase()]; })
            .map(function (account) {
                return {
                    username: account.username,
                    name: account.name,
                    role: account.role,
                    kind: 'builtin',
                    deletable: account.username !== APPROVER_USERNAME
                };
            });

        const staff = (await staffAccounts.listByStatus('active')).map(function (account) {
            return {
                id: account.id,
                username: account.username,
                name: account.name,
                phone: account.phone,
                role: account.role,
                kind: 'staff',
                deletable: account.username !== APPROVER_USERNAME
            };
        });

        res.json({ builtin: builtins, staff: staff });
    } catch (error) {
        if (staffAccounts.isSetupError(error)) {
            return res.status(503).json({ error: 'setup_needed', message: SETUP });
        }
        console.error('Error listing accounts:', error);
        res.status(500).json({ error: 'server_error', message: 'حصلت مشكلة في تحميل الحسابات' });
    }
});

// Delete an account. Admin2026 only, and never Admin2026 itself.
router.post('/accounts/delete', requireApprover, async (req, res) => {
    const username = clean((req.body || {}).username, 64);
    if (!username) {
        return res.status(400).json({ error: 'invalid_username', message: 'اسم المستخدم مطلوب' });
    }
    if (username === APPROVER_USERNAME) {
        return res.status(403).json({ error: 'protected', message: 'حساب المسؤول الرئيسي مش ممكن يتحذف' });
    }

    try {
        const builtin = listBuiltInAccounts().filter(function (account) { return account.username === username; })[0];
        if (builtin) {
            await staffAccounts.markDeleted(username, req.staff.username);
            return res.json({ ok: true, username: username, kind: 'builtin' });
        }

        const account = await staffAccounts.findByUsername(username);
        if (!account) {
            return res.status(404).json({ error: 'not_found', message: 'الحساب مش موجود' });
        }
        if (account.role === 'admin' && account.status === 'active') {
            const admins = await staffAccounts.countActiveAdmins();
            if (admins <= 1) {
                return res.status(403).json({ error: 'last_admin', message: 'ده آخر مدير موجود، مش ممكن يتحذف' });
            }
        }
        await staffAccounts.deleteById(account.id);
        res.json({ ok: true, username: username, kind: 'staff' });
    } catch (error) {
        if (staffAccounts.isSetupError(error)) {
            return res.status(503).json({ error: 'setup_needed', message: SETUP });
        }
        console.error('Error deleting account:', error);
        res.status(500).json({ error: 'server_error', message: 'حصلت مشكلة، جرب تاني' });
    }
});

module.exports = router;
module.exports.ROLES = ROLES;
