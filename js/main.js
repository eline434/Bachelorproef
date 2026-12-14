const $ = id => document.getElementById(id);
const hexToRgb = hex => { const v = parseInt(hex.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
const video = document.createElement('video'); video.playsInline = true; video.muted = true;
const view = $('view'), vctx = view.getContext('2d');
const rect = $('rect'), rctx = rect.getContext('2d');
const det = document.createElement('canvas'), dctx = det.getContext('2d', { willReadFrequently: true });
const full = document.createElement('canvas'), fctx = full.getContext('2d', { willReadFrequently: true });

let dots = [];
let stickers = [], lines = [], cands = [], nextId = 1;   // permanent registry
let VW = 640, VH = 360, RW = 480, RH = 320;
let noteUntil = 0;   // the status line keeps a message until this time (performance.now())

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

/* ---------- registry: candidates become stickers ----------
   Everything here works in WALL pixels (the straight-on view, RW x RH). Only runs when calibrated. */
function addSticker(p, colour) {
    const s = { id: nextId++, n: [p[0] / RW, p[1] / RH], colour, lastSeen: performance.now() };
    stickers.push(s);
    setLines(calculateConnections());
    updateCounts();
    saveSticker(s);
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

/* ---------- stickers whose dot is gone ----------
   Normally "on wall" and "circles" match (counts.js). When the wall shows FEWER dots of a colour than there
   are circles of that colour, a real sticker was probably taken off the wall. Then:
   1. every circle remembers when the camera last saw a dot of its colour on its spot (lastSeen);
   2. if purple is 1 short, the purple circle that has been unseen the longest is a SUSPECT
      (2 short = the 2 longest unseen, and so on). Suspects get a red ring that runs out;
   3. a suspect that stays unseen for COUNTS.goneS seconds is removed: from the screen, the lines
      are recalculated, and its row is deleted from the database.
   Safety: when more than COUNTS.maxGone circles are suspects at the same time, something is probably
   standing in front of the wall (a person), so nothing is removed. A circle that was removed by mistake
   comes back by itself: its dot is still there, so it becomes a candidate and then a sticker again. */
let suspects = [];   // circles whose dot seems to be gone (drawn with a red ring)
function checkGone(now) {
    const tol = 0.015 * RW * 1.6;   // same distance as track() uses for "already a sticker"
    stickers.forEach(s => {
        const p = spc(s.n);
        if (dots.some(d => d[3] === s.colour && Math.hypot(d[0] - p[0], d[1] - p[1]) < tol)) s.lastSeen = now;
    });
    suspects = [];
    if (!wallCounts) return;   // the wall count needs a moment after calibrating
    const circles = countPerColour();
    Object.keys(circles).forEach(colour => {
        const short = circles[colour] - (wallCounts[colour] || 0);   // how many dots of this colour are missing
        if (short <= 0) return;
        suspects.push(...stickers
            .filter(s => s.colour === colour && now - s.lastSeen > COUNTS.windowS * 1000)
            .sort((a, b) => a.lastSeen - b.lastSeen)   // longest unseen first
            .slice(0, short));
    });
    if (suspects.length > COUNTS.maxGone) { suspects = []; return; }   // probably someone in front of the wall
    const gone = suspects.filter(s => now - s.lastSeen > COUNTS.goneS * 1000);
    if (gone.length) removeStickers(gone);
}
function removeStickers(gone) {
    stickers = stickers.filter(s => !gone.includes(s));
    suspects = suspects.filter(s => !gone.includes(s));
    setLines(calculateConnections());
    updateCounts();
    gone.forEach(deleteSticker);   // database.js
    $('status').textContent = `Removed ${gone.map(s => label(s.colour) + ' #' + s.id).join(', ')}: the dot is gone from the wall.`;
    noteUntil = performance.now() + 4000;
}

setPalette(COLOURS);

startDatabase();   // log in, load the colours from Supabase (database.js)

function frame() {
    requestAnimationFrame(frame);
    if (!video.videoWidth) return;
    sync();
    const now = performance.now();
    if (view.width !== VW) { view.width = VW; view.height = VH; full.width = VW; full.height = VH; }
    vctx.drawImage(video, 0, 0, VW, VH);
    if (H) {
        rectify();   // 1. the wall seen straight-on, into the rect canvas (calibration.js)
        // 2. detect and track stickers ONLY in the rectified (straight-on) wall image, in wall pixels
        dots = detect(rect, RW, RH, SHAPE.wall);
        track(now);
        countWall(dots, now);   // physical stickers on the wall (counts.js)
        checkGone(now);         // remove circles whose real sticker was taken off
    } else {
        // not calibrated: no sticker detection. While calibrating, dots are only used to snap the corner clicks.
        dots = calibrating ? detect(video, VW, VH, SHAPE.camera) : [];
        cands = [];
        countWall(null, now);   // nothing to count on the wall without a calibration
        stickers.forEach(s => s.lastSeen = now);   // pause the "gone" check: nothing is detected now
        suspects = [];
        stepChess(now);   // chessboard calibration, if it is running (calibration.js)
    }
    updateShapes(now);
    drawRegistry(vctx, toPx, 5);   // confirmed stickers, projected onto the camera view for reference
    drawCalibration(vctx);         // corner clicks and the wall outline (calibration.js)
    if (H) {
        drawRegistry(rctx, spc, 5);
        // yellow rings: candidates being checked, drawn on the straight-on view where they are detected
        const hold = +$('hold').value * 1000;
        rctx.lineWidth = 2; rctx.strokeStyle = '#ffd400';
        cands.forEach(c => {
            const age = now - c.t0; if (age < 250) return;
            const x = c.sx / c.n, y = c.sy / c.n;
            rctx.beginPath(); rctx.arc(x, y, 9, -Math.PI / 2, -Math.PI / 2 + Math.min(1, age / hold) * 2 * Math.PI); rctx.stroke();
        });
        // red rings: circles whose dot seems gone; the ring runs out until the circle is removed
        rctx.strokeStyle = '#ff3b30';
        suspects.forEach(s => {
            const [x, y] = spc(s.n), left = 1 - Math.min(1, (now - s.lastSeen) / (COUNTS.goneS * 1000));
            rctx.beginPath(); rctx.arc(x, y, 11, -Math.PI / 2, -Math.PI / 2 + left * 2 * Math.PI); rctx.stroke();
        });
    } else { rctx.fillStyle = '#111'; rctx.fillRect(0, 0, rect.width, rect.height); }
    drawWallWindow();
    if (!calibrating && !chessOn && now > noteUntil) {
        $('status').textContent = H ? `${wallCounts ? wallCounts.total : 0} stickers on the wall, ${stickers.length} circles, ${lines.length} lines.`
            : 'Not calibrated yet: stickers are only detected in the straight-on view, so calibrate the wall first.';
    }
}

/* ---------- interaction ---------- */
view.addEventListener('click', cornerClick);
$('chess').onclick = startChess;
$('cal').onclick = startCorners;
$('reset').onclick = resetCalibration;
$('clear').onclick = () => { stickers = []; setLines([]); cands = []; suspects = []; nextId = 1; updateCounts(); clearDatabase(); };
$('aspect').onchange = aspectChanged;
$('wallwin').onclick = openWallWindow;
$('copy').onclick = () => {
    const n = countPerColour();
    const txt = JSON.stringify({ space: H ? 'wall (0..1)' : 'camera (0..1)', counts: { ...n, total: stickers.length }, onWall: wallCounts, stickers: stickers.map(s => ({ id: s.id, color: s.colour, x: +s.n[0].toFixed(4), y: +s.n[1].toFixed(4) })), lines }, null, 1);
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
