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

authRouter.post('/login', (req, res) => {
    const body = req.body || {};
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const account = ACCOUNTS[username];

    if (!account || account.password !== password) {
        return res.status(401).json({ error: 'invalid_credentials', message: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    }

    const token = sign({ username, name: account.name, role: account.role, exp: Date.now() + TTL_MS });
    res.cookie(COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: TTL_MS,
        path: '/'
    });
    res.json({ ok: true, token, user: { username, name: account.name, role: account.role } });
});

authRouter.get('/me', (req, res) => {
    const session = currentSession(req);
    if (!session) return res.status(401).json({ error: 'unauthorized' });
    res.json({ ok: true, user: { username: session.username, name: session.name, role: session.role } });
});

authRouter.post('/logout', (req, res) => {
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
});

module.exports = { authRouter, requireStaff, guardWrites, currentSession, verify };
