/* database.js: every connection with the Supabase database.
   - dots table: one row per confirmed sticker (saveSticker), removed again when its dot is gone (deleteSticker),
     the rows of this session deleted by "Clear" (clearDatabase) and when the page closes (deleteSessionOnClose)
   - dot_counts table: the colours to recognise (loadColours), checked again every COLOUR_REFRESH_S seconds
   Loaded before main.js (see tunnel.html). It only defines functions and settings, nothing runs on its own:
   main.js calls startDatabase() once, and the functions use the shared state in main.js
   (stickers, setPalette, the status line) when they are called. */

/* ---------- Supabase: one row per confirmed sticker ----------
   Settings come from js/supabase.local.js (not committed). Without it, nothing is saved.
   Reading is public (the website uses the publishable key). Writing (insert/delete) is only allowed
   for your own Supabase user, so this app logs in with the email + password from supabase.local.js.
   All requests run in the background, so they never block the frame loop. */
const SESSION_ID = crypto.randomUUID();
const filled = v => !!v && !v.startsWith('YOUR-');
const CFG = typeof SUPABASE !== 'undefined' ? SUPABASE : {};
const DB_KEY = CFG.url && CFG.anonKey && !CFG.anonKey.startsWith('PASTE') && filled(CFG.anonKey) ? CFG.anonKey : '';
const SECRET_KEY = DB_KEY.startsWith('sb_secret_');   // secret keys must never be used in a web page
const HAS_LOGIN = filled(CFG.email) && filled(CFG.password);
const BASE = (CFG.url || '').replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const DB = DB_KEY && !SECRET_KEY && HAS_LOGIN ? { url: BASE + '/rest/v1/dots', auth: BASE + '/auth/v1/token', key: DB_KEY } : null;
const dbNote = (msg, ms) => { $('status').textContent = msg; noteUntil = performance.now() + ms; };

// Logs in (or reuses the token until shortly before it expires). One login at a time.
let session = null, loggingIn = null;
function getToken() {
    if (session && Date.now() < session.expires - 60000) return Promise.resolve(session.token);
    if (!loggingIn) {
        loggingIn = fetch(DB.auth + '?grant_type=password', {
            method: 'POST',
            headers: { apikey: DB.key, 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: CFG.email, password: CFG.password }),
        })
            .then(r => r.json().then(j => {
                if (!r.ok) throw new Error('login failed: ' + (j.msg || j.error_description || j.message || r.status));
                session = { token: j.access_token, expires: Date.now() + j.expires_in * 1000 };
                return session.token;
            }))
            .finally(() => { loggingIn = null; });
    }
    return loggingIn;
}
function dbRequest(query, init) {
    return getToken().then(token => fetch(DB.url + query, {
        ...init,
        headers: { apikey: DB.key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    })).then(r => r.ok ? r.json() : r.text().then(t => { throw new Error(`${r.status} ${t}`); }));
}
const dbError = err => dbNote('Database error: ' + err.message, 6000);

function saveSticker(s) {
    if (!DB) return;
    dbRequest('', { method: 'POST', body: JSON.stringify({ session_id: SESSION_ID, sticker_id: s.id, color: s.colour, x: s.n[0], y: s.n[1] }) })
        .then(rows => { if (!rows.length) throw new Error('row was not saved (check the insert policy)'); })
        .catch(dbError);
}
// Deletes the row of one sticker (its real dot was taken off the wall, see checkGone in removing.js).
// A sticker is found by this session's id + its sticker id, the same pair saveSticker wrote.
function deleteSticker(s) {
    if (!DB) return;
    dbRequest(`?session_id=eq.${SESSION_ID}&sticker_id=eq.${s.id}`, { method: 'DELETE' })
        .then(rows => { if (!rows.length) throw new Error(`sticker #${s.id} was not deleted (check the delete policy)`); })
        .catch(dbError);
}
// Deletes only the rows of THIS session: the dots this page saved since it was opened (same SESSION_ID).
// Rows from other sessions (an earlier page load, another computer) stay in the database.
function clearDatabase() {
    if (!DB) return;
    dbRequest(`?session_id=eq.${SESSION_ID}`, { method: 'DELETE' })
        .then(rows => dbNote(`Stickers and lines cleared (${rows.length} rows of this session deleted from the database).`, 4000))
        .catch(dbError);
}

/* ---------- page closes: delete this session's dots ----------
   When the page is closed or reloaded, the dots it saved are deleted from the database, so the table
   only holds the dots of pages that are still open.
   A closing page can't wait for an answer, so this is one "fire and forget" request:
   - keepalive: true lets the browser finish the request after the page is gone;
   - there is no time to log in at that moment, so it uses the token we already have (session).
     That is why startDatabase() refreshes the token every few minutes: it must still be valid at closing time.
   Not guaranteed: if the browser crashes, the computer turns off or the internet is gone, nothing is
   deleted. Those rows stay until "Clear" of that session (impossible after closing) or a delete in Supabase. */
function deleteSessionOnClose() {
    if (!DB || !session) return;   // nothing was ever saved without a login
    fetch(DB.url + `?session_id=eq.${SESSION_ID}`, {
        method: 'DELETE',
        keepalive: true,
        headers: { apikey: DB.key, Authorization: `Bearer ${session.token}` },
    });
}

// Colours from the "dot_counts" table (color, hex, category). Reading is public, so this only needs the
// publishable key (no login). The app never writes to dot_counts: the database raises count itself
// for every saved dot. Checked again every COLOUR_REFRESH_S seconds; the controls are only rebuilt when
// a colour was added or changed (not when only a count changed).
let paletteJson = '';
function loadColours() {
    if (!DB_KEY || SECRET_KEY) return;
    fetch(BASE + '/rest/v1/dot_counts?select=color,hex,category&order=id.asc', { headers: { apikey: DB_KEY } })
        .then(r => r.ok ? r.json() : r.text().then(t => { throw new Error(`${r.status} ${t}`); }))
        .then(rows => {
            const list = rows.filter(r => /^#[0-9a-f]{6}$/i.test(r.hex)).map(r => ({ name: r.color, hex: r.hex, category: r.category }));
            const json = JSON.stringify(list);
            if (json === paletteJson) return;
            const first = !paletteJson; paletteJson = json;
            setPalette(list);
            dbNote((first ? 'Colours loaded from the database: ' : 'Colours updated: ') + list.map(c => c.name).join(', '), 3000);
        })
        .catch(err => dbNote('Could not load colours (using config.js): ' + err.message, 6000));
}

/* ---------- start ----------
   Called once by main.js when the page loads (after the fallback colours from config.js are set). */
function startDatabase() {
    if (SECRET_KEY) dbNote('Database off: supabase.local.js contains a SECRET key. Use the publishable (sb_publishable_…) key.', 20000);
    else if (DB_KEY && !HAS_LOGIN) dbNote('Database off: add email and password of your Supabase user to supabase.local.js.', 20000);
    if (DB) {
        getToken().then(() => dbNote('Logged in to the database.', 2500)).catch(dbError);
        setInterval(() => getToken().catch(dbError), 5 * 60 * 1000);   // keep the token fresh for deleteSessionOnClose
        // "pagehide" fires when the tab or window closes, on reload and when you browse away
        window.addEventListener('pagehide', deleteSessionOnClose);
    }
    loadColours();
    if (DB_KEY && !SECRET_KEY) setInterval(loadColours, COLOUR_REFRESH_S * 1000);
}
