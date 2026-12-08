/**
 * Staff accounts that register themselves and wait for the owner's approval.
 *
 * A registration is stored with status 'pending' and a scrypt hash of the
 * password. Only Admin2026 can turn one into an 'active' account, and only an
 * active account can sign in. Passwords are never stored or returned in plain
 * text.
 *
 * Storage is the staff_accounts table (see supabase/migrations/create_staff_accounts.sql).
 */
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const TABLE = 'staff_accounts';
const DELETIONS = 'staff_account_deletions';

// scrypt parameters. Stored with each hash so an older hash keeps verifying.
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEYLEN = 64;

let client = null;

function db() {
    if (client) return client;
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error('Supabase is not configured');
    client = createClient(url, key, { auth: { persistSession: false } });
    return client;
}

/** The table has not been created yet - a setup problem, not a user error. */
function isSetupError(error) {
    if (!error) return false;
    const code = String(error.code || '');
    const text = [error.message, error.details, error.hint].filter(Boolean).join(' ');
    if (code === '42P01' || code === 'PGRST205' || code === 'PGRST204') return true;
    return /could not find the table|relation .* does not exist|schema cache/i.test(text);
}

function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(String(password), salt, KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
    return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), hash.toString('base64')].join('$');
}

function verifyPassword(password, stored) {
    try {
        const parts = String(stored || '').split('$');
        if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
        const N = parseInt(parts[1], 10);
        const r = parseInt(parts[2], 10);
        const p = parseInt(parts[3], 10);
        const salt = Buffer.from(parts[4], 'base64');
        const expected = Buffer.from(parts[5], 'base64');
        if (!N || !r || !p || !expected.length) return false;
        const actual = crypto.scryptSync(String(password), salt, expected.length, { N, r, p });
        return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    } catch (error) {
        return false;
    }
}

/** Public shape - never includes the hash. */
function toPublic(row) {
    if (!row) return null;
    return {
        id: row.id,
        username: row.username,
        name: row.name,
        phone: row.phone,
        status: row.status,
        role: row.role,
        requestedAt: row.requested_at,
        reviewedAt: row.reviewed_at,
        reviewedBy: row.reviewed_by
    };
}

async function findByUsername(username) {
    const { data, error } = await db()
        .from(TABLE)
        .select('*')
        .ilike('username', String(username))
        .limit(1);
    if (error) throw error;
    return (data || [])[0] || null;
}

async function createRequest({ username, password, name, phone }) {
    const row = {
        username: username,
        password_hash: hashPassword(password),
        name: name,
        phone: phone,
        status: 'pending',
        requested_at: new Date().toISOString()
    };
    const { data, error } = await db().from(TABLE).insert([row]).select();
    if (error) throw error;
    return toPublic((data || [])[0]);
}

async function listByStatus(status) {
    const { data, error } = await db()
        .from(TABLE)
        .select('*')
        .eq('status', status)
        .order('requested_at', { ascending: status !== 'pending' });
    if (error) throw error;
    return (data || []).map(toPublic);
}

async function getById(id) {
    const { data, error } = await db().from(TABLE).select('*').eq('id', id).limit(1);
    if (error) throw error;
    return (data || [])[0] || null;
}

async function approve(id, role, reviewer) {
    const { data, error } = await db()
        .from(TABLE)
        .update({ status: 'active', role: role, reviewed_at: new Date().toISOString(), reviewed_by: reviewer })
        .eq('id', id)
        .eq('status', 'pending')
        .select();
    if (error) throw error;
    return toPublic((data || [])[0]);
}

async function reject(id, reviewer) {
    const { data, error } = await db()
        .from(TABLE)
        .update({ status: 'rejected', role: null, reviewed_at: new Date().toISOString(), reviewed_by: reviewer })
        .eq('id', id)
        .eq('status', 'pending')
        .select();
    if (error) throw error;
    return toPublic((data || [])[0]);
}

async function touchLogin(id) {
    try {
        await db().from(TABLE).update({ last_login_at: new Date().toISOString() }).eq('id', id);
    } catch (error) {
        // A failed timestamp write must not block a valid sign-in.
    }
}


/** A built-in account the owner deleted: kept as a tombstone so it can never sign in again. */
async function isDeleted(username) {
    const { data, error } = await db()
        .from(DELETIONS)
        .select('username')
        .ilike('username', String(username))
        .limit(1);
    if (error) {
        if (isSetupError(error)) return false; // table not created yet
        throw error;
    }
    return (data || []).length > 0;
}

async function markDeleted(username, by) {
    const { error } = await db()
        .from(DELETIONS)
        .upsert([{ username: String(username), deleted_at: new Date().toISOString(), deleted_by: by }], { onConflict: 'username' });
    if (error) throw error;
}

async function listDeleted() {
    const { data, error } = await db().from(DELETIONS).select('username, deleted_at, deleted_by');
    if (error) {
        if (isSetupError(error)) return [];
        throw error;
    }
    return data || [];
}

/** Remove a registration that was never approved (pending or rejected). */
async function deleteRequestById(id) {
    const { data, error } = await db()
        .from(TABLE)
        .delete()
        .eq('id', id)
        .in('status', ['pending', 'rejected'])
        .select();
    if (error) throw error;
    return (data && data.length) ? data[0] : null;
}

async function deleteById(id) {
    const { error } = await db().from(TABLE).delete().eq('id', id);
    if (error) throw error;
}

async function countActiveAdmins() {
    const { data, error } = await db().from(TABLE).select('id').eq('status', 'active').eq('role', 'admin');
    if (error) {
        if (isSetupError(error)) return 0;
        throw error;
    }
    return (data || []).length;
}

module.exports = {
    hashPassword,
    verifyPassword,
    isSetupError,
    toPublic,
    findByUsername,
    createRequest,
    listByStatus,
    getById,
    approve,
    reject,
    touchLogin,
    isDeleted,
    markDeleted,
    listDeleted,
    deleteById,
    deleteRequestById,
    countActiveAdmins
};
