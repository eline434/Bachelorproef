const $ = id => document.getElementById(id);
const hexToRgb = hex => { const v = parseInt(hex.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
const video = document.createElement('video'); video.playsInline = true; video.muted = true;
const view = $('view'), vctx = view.getContext('2d');
const rect = $('rect'), rctx = rect.getContext('2d');
const det = document.createElement('canvas'), dctx = det.getContext('2d', { willReadFrequently: true });
const full = document.createElement('canvas'), fctx = full.getContext('2d', { willReadFrequently: true });

let H = null, Hinv = null, calPts = [], calibrating = false;
let dots = [];
let stickers = [], lines = [], cands = [], nextId = 1;   // permanent registry
let VW = 640, VH = 360, RW = 480, RH = 320;

/* ---------- 3x3 matrix helpers ---------- */
const mul = (a, b) => { const r = Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return r; };
function inv(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const C11 = e * i - f * h, C12 = -(d * i - f * g), C13 = d * h - e * g;
    const D = a * C11 + b * C12 + c * C13;
    if (Math.abs(D) < 1e-12) return null;
    return [C11 / D, -(b * i - c * h) / D, (b * f - c * e) / D, C12 / D, (a * i - c * g) / D, -(a * f - c * d) / D, C13 / D, -(a * h - b * g) / D, (a * e - b * d) / D];
}
const apply = (M, x, y) => { const w = M[6] * x + M[7] * y + M[8]; return [(M[0] * x + M[1] * y + M[2]) / w, (M[3] * x + M[4] * y + M[5]) / w]; };

/* ---------- findHomography: normalised DLT, least squares ---------- */
function normT(p) {
    const n = p.length; let cx = 0, cy = 0;
    p.forEach(q => { cx += q[0]; cy += q[1]; }); cx /= n; cy /= n;
    let d = 0; p.forEach(q => d += Math.hypot(q[0] - cx, q[1] - cy)); d /= n;
    const s = Math.SQRT2 / (d || 1);
    return [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1];
}
function findHomography(src, dst) {
    const Ts = normT(src), Td = normT(dst);
    const S = src.map(p => apply(Ts, p[0], p[1])), D = dst.map(p => apply(Td, p[0], p[1]));
    const A = Array.from({ length: 8 }, () => Array(9).fill(0));
    const add = (r, b) => { for (let i = 0; i < 8; i++) { for (let j = 0; j < 8; j++) A[i][j] += r[i] * r[j]; A[i][8] += r[i] * b; } };
    for (let k = 0; k < S.length; k++) {
        const [x, y] = S[k], [u, v] = D[k];
        add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
        add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
    }
    for (let c = 0; c < 8; c++) {
        let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
        if (Math.abs(A[p][c]) < 1e-12) return null;
        [A[c], A[p]] = [A[p], A[c]];
        for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let j = c; j < 9; j++) A[r][j] -= f * A[c][j]; }
    }
    const h = A.map((r, i) => r[8] / r[i]); h.push(1);
    const Tdi = inv(Td); if (!Tdi) return null;
    const Hm = mul(Tdi, mul(h, Ts));
    return Hm.map(v => v / Hm[8]);
}

/* ---------- coordinate spaces ----------
   Stickers are stored normalised (0..1): in wall space when calibrated, in camera space otherwise.
   That is why they stay put when people walk in front of the wall. */
function sync() {
    VW = video.videoWidth || 640; VH = video.videoHeight || 360;
    RW = 480; RH = Math.round(480 / (+$('aspect').value || 1.5));
}
const toPx = n => H ? apply(H, n[0] * RW, n[1] * RH) : [n[0] * VW, n[1] * VH];
const fromPx = p => { if (H) { const q = apply(Hinv, p[0], p[1]); return [q[0] / RW, q[1] / RH]; } return [p[0] / VW, p[1] / VH]; };
const spc = n => H ? [n[0] * RW, n[1] * RH] : [n[0] * VW, n[1] * VH];
function setH(newH) {           // change calibration, keep stickers fixed in the camera image
    const px = stickers.map(s => toPx(s.n));
    H = newH; Hinv = H && inv(H);
    stickers.forEach((s, i) => s.n = fromPx(px[i]));
    $('hout').textContent = H ? H.reduce((s, v, i) => s + v.toFixed(4).padStart(12) + ((i % 3 === 2) ? '\n' : ''), '') : 'not calibrated';
}

/* ---------- registry: candidates become stickers ----------
   Everything here works in WALL pixels (the straight-on view, RW x RH). Only runs when calibrated. */
function addSticker(p, colour) {
    const s = { id: nextId++, n: [p[0] / RW, p[1] / RH], colour };
    stickers.push(s);
    setLines(calculateConnections());
    updateCounts();
    saveSticker(s);
}
/* ---------- lines between stickers ----------
   Recalculated for ALL stickers every time one is added (not per frame).
   1. make every possible pair of stickers and sort them from short to long
   2. walk through the pairs: connect a pair when both stickers still have room (< LINES.max)
      and at least one of them still needs more lines (< LINES.min)
   Short connections are always chosen first, so the result is a tidy web of near neighbours. */
function calculateConnections() {
    const pos = stickers.map(s => spc(s.n));   // wall pixels, so width and height count equally
    const pairs = [];
    for (let i = 0; i < stickers.length; i++)
        for (let j = i + 1; j < stickers.length; j++)
            pairs.push({ a: i, b: j, dist: Math.hypot(pos[i][0] - pos[j][0], pos[i][1] - pos[j][1]) });
    pairs.sort((p, q) => p.dist - q.dist);

    const lineCount = new Array(stickers.length).fill(0);
    const connections = [];
    pairs.forEach(({ a, b }) => {
        const bothHaveRoom = lineCount[a] < LINES.max && lineCount[b] < LINES.max;
        const oneNeedsMore = lineCount[a] < LINES.min || lineCount[b] < LINES.min;
        if (bothHaveRoom && oneNeedsMore) {
            connections.push([stickers[a].id, stickers[b].id]);   // stored as sticker ids
            lineCount[a]++;
            lineCount[b]++;
        }
    });
    return connections;
}
// Sets the new lines and remembers when each line first appeared, so new lines can grow in.
// Lines that already existed keep their old time, so they don't animate again.
const lineBorn = new Map();   // "idA-idB" -> time the line appeared
const lineKey = ([a, b]) => a + '-' + b;
function setLines(newLines) {
    const now = performance.now(), keep = new Set(newLines.map(lineKey));
    newLines.forEach(l => { if (!lineBorn.has(lineKey(l))) lineBorn.set(lineKey(l), now); });
    [...lineBorn.keys()].forEach(k => { if (!keep.has(k)) lineBorn.delete(k); });
    lines = newLines;
}

function track(now) {
    const hold = +$('hold').value * 1000, tol = 0.015 * RW;
    const stW = stickers.map(s => spc(s.n));   // stickers in wall pixels
    cands.forEach(c => c.seen = false);
    dots.forEach(d => {
        if (stW.some(p => Math.hypot(p[0] - d[0], p[1] - d[1]) < tol * 1.6)) return;   // already a sticker
        let c = cands.find(c => Math.hypot(c.ax - d[0], c.ay - d[1]) < tol);          // anything that moves starts over
        if (!c) { c = { ax: d[0], ay: d[1], sx: 0, sy: 0, n: 0, t0: now, miss: 0, seen: false, colour: d[3] }; cands.push(c); }
        c.sx += d[0]; c.sy += d[1]; c.n++; c.miss = 0; c.seen = true;
    });
    cands.forEach(c => { if (!c.seen) c.miss++; });
    cands = cands.filter(c => c.miss <= 8);
    cands.forEach(c => { if (now - c.t0 >= hold) { addSticker([c.sx / c.n, c.sy / c.n], c.colour); c.done = true; } });
    cands = cands.filter(c => !c.done);
}

/* ---------- chessboard calibration ----------
   The board itself (drawChess) and finding it in the camera image (findChess) are in drawing.js.
   Here: starting, cancelling and finishing the calibration. */
let chessOn = false, chessT0 = 0, chessLast = 0, chessTry = 0, chessSeen = [], noteUntil = 0;
function startChess() {
    if (!video.videoWidth) { $('status').textContent = 'Start the webcam first.'; return; }
    if (chessOn) { stopChess(); $('status').textContent = 'Chessboard calibration cancelled.'; noteUntil = performance.now() + 3000; return; }
    openWallWindow();
    if (!wallWin || wallWin.closed) return;
    calibrating = false; calPts = []; setH(null);
    chessOn = true; chessT0 = performance.now(); chessTry = 0; chessSeen = [];
    $('chess').textContent = 'Cancel chessboard';
    $('status').textContent = 'Showing the chessboard in the wall window. Make it fullscreen on the projector (double-click it)...';
}
function stopChess() { chessOn = false; chessSeen = []; $('chess').textContent = 'Calibrate with chessboard'; }
function finishChess(pairs) {
    const { cw, ch, x0, y0 } = chessGeom();
    const Hn = findHomography(pairs.map(([[c, r]]) => [x0 + (c + .5) * cw, y0 + (r + .5) * ch]), pairs.map(([, p]) => p));
    stopChess();
    noteUntil = performance.now() + 4000;
    if (!Hn) { $('status').textContent = 'Chessboard found, but the homography failed. Try again.'; return; }
    setH(Hn);
    $('status').textContent = `Calibrated with the chessboard (${pairs.length} squares).`;
}

/* ---------- colours to recognise ----------
   PALETTE starts with the fallback list in config.js and is replaced by the Supabase "dot_counts" table
   as soon as it loads (and again whenever a colour is added or changed there).
   Stickers remember their colour by NAME, so they keep their colour when the list changes. */
let PALETTE = [], PAL_BY_NAME = new Map();
const disabledColours = new Set();   // colours unticked in the controls (kept across reloads of the list)
const colourHex = name => PAL_BY_NAME.get(name)?.hex || '#fff';
const label = name => name.charAt(0).toUpperCase() + name.slice(1);
function setPalette(list) {
    PALETTE = list.map(c => {
        const rgb = hexToRgb(c.hex), mx = Math.max(...rgb), mn = Math.min(...rgb);
        // a colour with (almost) no saturation has no usable hue, so it can't be detected
        // detection settings: from config.js by name, otherwise the defaults
        const det = { ...COLOUR_DEFAULTS, ...COLOURS.find(k => k.name === c.name) };
        return { name: c.name, hex: c.hex, category: c.category ?? null, tolerance: +det.tolerance, minBright: +det.minBright, hue: hueOf(rgb), grey: !mx || (mx - mn) / mx < .2 };
    });
    PAL_BY_NAME = new Map(PALETTE.map(c => [c.name, c]));
    buildColourControls();
    updateCounts();
    const grey = PALETTE.filter(c => c.grey).map(c => c.name);
    if (grey.length) { $('status').textContent = `Can't detect ${grey.join(', ')}: the colour is too grey (white/grey/black has no hue).`; noteUntil = performance.now() + 8000; }
}
// One checkbox (in the controls) and one counter (below the status) per colour.
function buildColourControls() {
    const toggles = $('colourToggles'); toggles.replaceChildren();
    const counts = $('counts'); counts.replaceChildren();
    PALETTE.forEach(c => {
        const lab = document.createElement('label'); lab.className = 'chk';
        const box = document.createElement('input'); box.type = 'checkbox'; box.checked = !disabledColours.has(c.name);
        box.onchange = () => { box.checked ? disabledColours.delete(c.name) : disabledColours.add(c.name); };
        lab.append(box, ' ' + label(c.name)); toggles.append(lab);

        const chip = document.createElement('span'); chip.className = 'count';
        const sw = document.createElement('i'); sw.className = 'sw'; sw.style.background = c.hex;
        const num = document.createElement('b'); num.dataset.colour = c.name; num.textContent = '0';
        chip.append(sw, label(c.name) + ' ', num); counts.append(chip);
    });
    const tot = document.createElement('span'); tot.className = 'count total';
    const num = document.createElement('b'); num.id = 'ntot'; num.textContent = '0';
    tot.append('Total ', num); counts.append(tot);
}

/* ---------- sticker count per colour ----------
   Only confirmed stickers are counted, not candidates. Updated only when the registry or the colour list
   changes, not every frame, so it costs nothing while running. */
const countPerColour = () => {
    const n = Object.fromEntries(PALETTE.map(c => [c.name, 0]));
    stickers.forEach(s => n[s.colour] = (n[s.colour] || 0) + 1);
    return n;
};
function updateCounts() {
    const n = countPerColour();
    $('counts').querySelectorAll('b[data-colour]').forEach(el => el.textContent = n[el.dataset.colour] || 0);
    if ($('ntot')) $('ntot').textContent = stickers.length;
}
setPalette(COLOURS);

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
if (SECRET_KEY) dbNote('Database off: supabase.local.js contains a SECRET key. Use the publishable (sb_publishable_…) key.', 20000);
else if (DB_KEY && !HAS_LOGIN) dbNote('Database off: add email and password of your Supabase user to supabase.local.js.', 20000);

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
// Deletes ALL rows in the dots table. Supabase refuses a DELETE without a filter,
// so "id > 0" is used as a filter that matches every row.
function clearDatabase() {
    if (!DB) return;
    dbRequest('?id=gt.0', { method: 'DELETE' })
        .then(rows => dbNote(`Stickers, lines and database cleared (${rows.length} rows deleted).`, 4000))
        .catch(dbError);
}
if (DB) getToken().then(() => dbNote('Logged in to the database.', 2500)).catch(dbError);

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
loadColours();
if (DB_KEY && !SECRET_KEY) setInterval(loadColours, COLOUR_REFRESH_S * 1000);
function frame() {
    requestAnimationFrame(frame);
    if (!video.videoWidth) return;
    sync();
    const now = performance.now();
    if (view.width !== VW) { view.width = VW; view.height = VH; full.width = VW; full.height = VH; }
    vctx.drawImage(video, 0, 0, VW, VH);
    if (H) {
        // 1. rectify the wall (camera -> wall) into the rect canvas
        fctx.drawImage(video, 0, 0, VW, VH);
        const src = fctx.getImageData(0, 0, VW, VH).data;
        if (rect.width !== RW || rect.height !== RH) { rect.width = RW; rect.height = RH; }
        const out = rctx.createImageData(RW, RH), o = out.data;
        for (let v = 0; v < RH; v++) for (let u = 0; u < RW; u++) {
            const w = H[6] * u + H[7] * v + H[8];
            const x = ((H[0] * u + H[1] * v + H[2]) / w) | 0, y = ((H[3] * u + H[4] * v + H[5]) / w) | 0;
            const k = (v * RW + u) * 4; o[k + 3] = 255;
            if (x >= 0 && x < VW && y >= 0 && y < VH) { const s = (y * VW + x) * 4; o[k] = src[s]; o[k + 1] = src[s + 1]; o[k + 2] = src[s + 2]; }
        }
        rctx.putImageData(out, 0, 0);
        // 2. detect and track stickers ONLY in the rectified (straight-on) wall image, in wall pixels
        dots = detect(rect, RW, RH, SHAPE.wall);
        track(now);
    } else {
        // not calibrated: no sticker detection. While calibrating, dots are only used to snap the corner clicks.
        dots = calibrating ? detect(video, VW, VH, SHAPE.camera) : [];
        cands = [];
        // chessboard: give the wall window a moment to show the board, then try a few times per second,
        // alternating the size of the brightness window so both small and large squares are found
        if (chessOn && now - chessT0 > 800 && now - chessLast > 250) {
            chessLast = now;
            const res = findChess([20, 40, 80][chessTry++ % 3]);
            if (Array.isArray(res)) finishChess(res);
            else $('status').textContent = `Looking for the chessboard: ${res}. The camera must see the whole board.`;
        }
    }
    updateShapes(now);
    if (chessOn) { vctx.fillStyle = '#00e5ff'; chessSeen.forEach(p => { vctx.beginPath(); vctx.arc(p[0], p[1], 4, 0, 7); vctx.fill(); }); }
    drawRegistry(vctx, toPx, 5);   // confirmed stickers, projected onto the camera view for reference
    vctx.lineWidth = 2; vctx.strokeStyle = '#ffd400';
    if (calPts.length) {
        vctx.fillStyle = '#ffd400'; vctx.font = 'bold 18px sans-serif';
        calPts.forEach((p, i) => { vctx.beginPath(); vctx.arc(p[0], p[1], 9, 0, 7); vctx.stroke(); vctx.fillText(['TL', 'TR', 'BR', 'BL'][i], p[0] + 12, p[1] - 8); });
    }
    if (H) {
        const q = [[0, 0], [RW, 0], [RW, RH], [0, RH]].map(p => apply(H, p[0], p[1]));
        vctx.strokeStyle = '#ffd400'; vctx.beginPath();
        q.forEach((p, i) => i ? vctx.lineTo(p[0], p[1]) : vctx.moveTo(p[0], p[1])); vctx.closePath(); vctx.stroke();
        drawRegistry(rctx, spc, 5);
        // yellow rings: candidates being checked, drawn on the straight-on view where they are detected
        const hold = +$('hold').value * 1000;
        rctx.lineWidth = 2; rctx.strokeStyle = '#ffd400';
        cands.forEach(c => {
            const age = now - c.t0; if (age < 250) return;
            const x = c.sx / c.n, y = c.sy / c.n;
            rctx.beginPath(); rctx.arc(x, y, 9, -Math.PI / 2, -Math.PI / 2 + Math.min(1, age / hold) * 2 * Math.PI); rctx.stroke();
        });
    } else { rctx.fillStyle = '#111'; rctx.fillRect(0, 0, rect.width, rect.height); }
    drawWallWindow();
    if (!calibrating && !chessOn && now > noteUntil) {
        $('status').textContent = H ? `${stickers.length} stickers, ${lines.length} lines.`
            : 'Not calibrated yet: stickers are only detected in the straight-on view, so calibrate the wall first.';
    }
}

/* ---------- interaction ---------- */
view.addEventListener('click', e => {
    const b = view.getBoundingClientRect();
    let x = (e.clientX - b.left) * view.width / b.width, y = (e.clientY - b.top) * view.height / b.height;
    if (!calibrating) return;
    let best = null, bd = 30 * view.width / b.width;
    dots.concat(stickers.map(s => toPx(s.n))).forEach(d => { const dd = Math.hypot(d[0] - x, d[1] - y); if (dd < bd) { bd = dd; best = d; } });
    if (best) { x = best[0]; y = best[1]; }
    calPts.push([x, y]);
    if (calPts.length === 4) {
        sync();
        const Hn = findHomography([[0, 0], [RW, 0], [RW, RH], [0, RH]], calPts);
        if (Hn) setH(Hn); else $('hout').textContent = 'failed, try again';
        calibrating = false;
    } else $('status').textContent = `Click the ${['TL', 'TR', 'BR', 'BL'][calPts.length]} corner dot of the wall.`;
});
$('chess').onclick = startChess;
$('cal').onclick = () => { stopChess(); setH(null); calibrating = true; calPts = []; $('status').textContent = 'Click the TL (top-left) corner dot, then TR, BR, BL.'; };
$('reset').onclick = () => { stopChess(); calibrating = false; calPts = []; setH(null); };
$('clear').onclick = () => { stickers = []; setLines([]); cands = []; nextId = 1; updateCounts(); clearDatabase(); };
$('aspect').onchange = () => { if (calPts.length === 4) { sync(); H = findHomography([[0, 0], [RW, 0], [RW, RH], [0, RH]], calPts); Hinv = H && inv(H); } setLines(calculateConnections()); };
$('wallwin').onclick = openWallWindow;
$('copy').onclick = () => {
    const n = countPerColour();
    const txt = JSON.stringify({ space: H ? 'wall (0..1)' : 'camera (0..1)', counts: { ...n, total: stickers.length }, stickers: stickers.map(s => ({ id: s.id, color: s.colour, x: +s.n[0].toFixed(4), y: +s.n[1].toFixed(4) })), lines }, null, 1);
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => $('status').textContent = 'Copied.', () => prompt('Copy:', txt));
};

/* ---------- webcam ---------- */
$('start').onclick = async () => {
    try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        video.srcObject = s; await video.play(); frame(); $('start').disabled = true;
    } catch (err) {
        $('status').textContent = 'Webcam blocked: ' + err.message + '. Open this file from localhost or allow camera access.';
    }
};
