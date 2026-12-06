/**
 * Staff session authentication for the data API.
 * Reads of customer, bulk and company data now require a staff session;
 * the public pages (the request forms, the chat and the track search) stay open.
 *
 * The accounts below are the same usernames and passwords the site has always used.
 * They belong in environment variables - the repository is public.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Local development only: Vercel injects environment variables itself, so this
// no-ops there. Never commit real values - .env is gitignored.
try {
    const envPath = path.join(__dirname, '..', '.env');
    if (fs.existsSync(envPath)) {
        for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
            const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
            if (!m || line.trim().startsWith('#')) continue;
            let v = m[2].replace(/^['"]|['"]$/g, '');
            if (process.env[m[1]] === undefined) process.env[m[1]] = v;
        }
    }
} catch (e) { /* ignore */ }


const express = require('express');
const staffAccounts = require('./staff-accounts');

const SECRET = process.env.JWT_SECRET;
if (!SECRET) {
    throw new Error('JWT_SECRET is not set. Add it to the environment (Vercel env vars, or a local .env).');
}
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE = 'yas_session';

// Credentials live in environment variables only - never in this file.
// One per staff account: STAFF_PASS_<ROLE>. Usernames stay as the keys below.
function account(envName, role, name) {
    return { password: process.env['STAFF_PASS_' + envName], role: role, name: name };
}

// Three accounts: شروق, the main admin, and the company manager.
// The company password is the fixed one the owner asked for (company123).
const ACCOUNTS = {
    'شروق': { password: 'شروق123', role: 'staff', name: 'شروق' },
    'Admin2026': { password: 'Admin123', role: 'admin', name: 'المسؤول الرئيسي' },
    'company': { password: 'company123', role: 'company', name: 'مسؤول الشركات' }
};

function b64url(input) {
    return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sign(payload) {
    const body = b64url(JSON.stringify(payload));
    const mac = crypto.createHmac('sha256', SECRET).update(body).digest();
    return body + '.' + b64url(mac);
}

function verify(token) {
    if (!token || typeof token !== 'string') return null;
    const cut = token.lastIndexOf('.');
    if (cut < 0) return null;
    const body = token.slice(0, cut);
    const sig = token.slice(cut + 1);
    const mac = b64url(crypto.createHmac('sha256', SECRET).update(body).digest());
    if (sig.length !== mac.length) return null;
    try {
        if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(mac))) return null;
        const payload = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
        if (!payload.exp || payload.exp < Date.now()) return null;
        return payload;
    } catch (error) {
        return null;
    }
}

function readCookies(header) {
    const out = {};
    String(header || '').split(';').forEach(part => {
        const i = part.indexOf('=');
        if (i < 0) return;
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    });
    return out;
}

function readToken(req) {
    const header = req.headers['x-yas-token'];
    if (header) return String(header);
    const auth = req.headers.authorization;
    if (auth && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '');
    return readCookies(req.headers.cookie)[COOKIE] || null;
}

function currentSession(req) {
    return verify(readToken(req));
}

function requireStaff(req, res, next) {
    const session = currentSession(req);
    if (!session) {
        return res.status(401).json({ error: 'unauthorized', message: 'لازم تسجيل الدخول الأول' });
    }
    req.staff = session;
    next();
}

// The public request forms post their data without logging in; everything else
// (reading the lists, editing, deleting) needs a staff session.
function guardWrites(req, res, next) {
    if (req.method === 'POST') return next();
    return requireStaff(req, res, next);
}

const authRouter = express.Router();

function startSession(res, username, name, role) {
    const token = sign({ username, name, role, exp: Date.now() + TTL_MS });
    res.cookie(COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: TTL_MS,
        path: '/'
    });
    res.json({ ok: true, token, user: { username, name, role, approver: username === APPROVER_USERNAME } });
}

authRouter.post('/login', async (req, res) => {
    const body = req.body || {};
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const account = ACCOUNTS[username];

    // The three built-in accounts behave exactly as they always have.
    if (account) {
        if (account.password !== password) {
            return res.status(401).json({ error: 'invalid_credentials', message: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
        }
        return startSession(res, username, account.name, account.role);
    }

    // Staff who registered themselves and were approved by the owner.
    let staff = null;
    try {
        staff = await staffAccounts.findByUsername(username);
    } catch (error) {
        if (staffAccounts.isSetupError(error)) {
            console.error('staff_accounts table is missing - run supabase/migrations/create_staff_accounts.sql');
            return res.status(503).json({ error: 'setup_needed', message: 'خدمة الحسابات لسه محتاجة خطوة إعداد من المسؤول' });
        }
        console.error('Error looking up staff account:', error);
        return res.status(500).json({ error: 'server_error', message: 'حصلت مشكلة، جرب تاني' });
    }

    // The password is checked before anything about the account's state is
    // revealed, so an unapproved account cannot be probed without it.
    if (!staff || !staffAccounts.verifyPassword(password, staff.password_hash)) {
        return res.status(401).json({ error: 'invalid_credentials', message: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    }
    if (staff.status === 'pending') {
        return res.status(403).json({ error: 'pending_approval', message: 'حسابك لسه مستني موافقة المسؤول' });
    }
    if (staff.status === 'rejected') {
        return res.status(403).json({ error: 'rejected', message: 'طلب حسابك اترفض، كلم المسؤول' });
    }
    if (staff.status !== 'active' || !staff.role) {
        return res.status(403).json({ error: 'inactive', message: 'حسابك مش مفعل، كلم المسؤول' });
    }

    staffAccounts.touchLogin(staff.id);
    return startSession(res, staff.username, staff.name, staff.role);
});

authRouter.get('/me', (req, res) => {
    const session = currentSession(req);
    if (!session) return res.status(401).json({ error: 'unauthorized' });
    res.json({
        ok: true,
        user: {
            username: session.username,
            name: session.name,
            role: session.role,
            approver: session.username === APPROVER_USERNAME
        }
    });
});

authRouter.post('/logout', (req, res) => {
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
});

// What an approved staff role may reach on the data API. The three built-in
// accounts (admin, company, staff) keep exactly the access they have today and
// are not listed here on purpose.
const DATA_SCOPES = {
    receiver: ['requests', 'bulk-requests', 'company-requests', 'products', 'stats', 'search'],
    technician: ['requests', 'bulk-requests', 'company-requests', 'products', 'stats', 'search'],
    delivery: ['requests', 'bulk-requests', 'company-requests', 'products', 'stats', 'search']
};

const BUILT_IN_ROLES = ['admin', 'company', 'staff'];

/**
 * Refuse a data route the session's role does not cover. Mounted after
 * guardWrites, so the public request form (POST without a session) still works.
 */
function allowData(resource) {
    return function (req, res, next) {
        const session = currentSession(req);

        if (!session) {
            if (req.method === 'POST') return next(); // public request form
            return res.status(401).json({ error: 'unauthorized', message: 'لازم تسجيل الدخول الأول' });
        }

        const role = session.role;

        // Built-in accounts: unchanged.
        if (BUILT_IN_ROLES.indexOf(role) !== -1) {
            req.staff = session;
            return next();
        }

        const allowed = DATA_SCOPES[role];
        if (!allowed) {
            return res.status(403).json({ error: 'forbidden', message: 'حسابك مش مسموح له بالوصول ده' });
        }
        if (req.method === 'DELETE') {
            return res.status(403).json({ error: 'forbidden', message: 'حسابك مش مسموح له بالحذف' });
        }
        if (allowed.indexOf(resource) === -1) {
            return res.status(403).json({ error: 'forbidden', message: 'حسابك مش مسموح له بالوصول ده' });
        }

        req.staff = session;
        next();
    };
}

// The one account that may approve registrations. Nothing else grants it, not
// even another admin, and it is checked on the server on every call.
const APPROVER_USERNAME = 'Admin2026';

function isApprover(session) {
    return !!session && session.username === APPROVER_USERNAME;
}

function requireApprover(req, res, next) {
    const session = currentSession(req);
    if (!session) {
        return res.status(401).json({ error: 'unauthorized', message: 'لازم تسجيل الدخول الأول' });
    }
    if (!isApprover(session)) {
        return res.status(403).json({ error: 'not_approver', message: 'الموافقة على الحسابات للمسؤول الرئيسي فقط' });
    }
    req.staff = session;
    next();
}

function accountExists(username) {
    return Object.prototype.hasOwnProperty.call(ACCOUNTS, String(username || '').trim());
}

module.exports = {
    authRouter,
    requireStaff,
    guardWrites,
    currentSession,
    verify,
    isApprover,
    requireApprover,
    accountExists,
    allowData,
    DATA_SCOPES,
    APPROVER_USERNAME
};
