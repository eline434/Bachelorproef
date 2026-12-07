const $ = id => document.getElementById(id);
const hueDist = (a, b) => { const x = Math.abs(a - b) % 360; return x > 180 ? 360 - x : x; };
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

/* ---------- sticker detection (OpenCV.js) ----------
   src is the image to search in (the rectified wall when calibrated, the raw camera otherwise),
   sw x sh its size. Returns [x, y, radius, colour name] in src pixels.
   The camera does not show the stickers' real colours: auto white balance, dim light and projector light
   tint the white wall and make the stickers look greyish. So the colour is not used to FIND a sticker,
   only to NAME it, and it is measured relative to the wall right next to it.
   1. DIFFERENT FROM THE WALL: a median blur with a window larger than a sticker gives the "empty wall"
      (stickers disappear, light and wall colour stay). Every pixel that differs enough from that
      (Lab colour difference, "Difference from wall" slider) goes into one mask, which is then cleaned:
      "open" removes loose specks, "close" fills small gaps (a projected line running over a sticker).
   2. RECOGNITION with OpenCV:
      - "dots" method (recommended): contours in the mask, and every contour has to pass ALL circle tests:
          size        radius between Min and Max radius
          roundness   4π·area / perimeter² (1 = perfect circle, a square ≈ 0.785)
          fill        area / area of the smallest circle around it (a circle fills it, a blob or a tail doesn't)
          solidity    area / area of its convex hull (dents, peanut shapes and merged dots fail)
          ellipse     short / long axis of the best-fitting ellipse (stretched shapes fail)
      - "hough" method: Hough circle transform on the grey image.
   3. CHECKS around each circle: the inside must be mostly different from the wall, the ring just around it
      must be mostly wall (a sticker stands on its own).
   4. COLOUR: the average colour inside, divided by the wall colour next to it (the wall is white, so this
      undoes the tint and the exposure), gives the sticker's real colour. It gets the database colour whose
      hue (angle in the Lab a/b plane) is closest. Too grey (dirt, shadow, a hole in the wall) or no colour
      close enough: rejected. Hue is used rather than the exact colour because the camera always washes
      colours out a bit, which lowers the saturation but keeps the hue.
   On the rectified wall stickers are true circles, so the tests are strict there; on the raw (tilted) camera
   image they look like ovals, so they are looser. */
const SHAPE = {
    wall: { roundLoss: 0, minFill: .7, minSolid: .9, minAxis: .75 },
    camera: { roundLoss: .2, minFill: .45, minSolid: .85, minAxis: .5 },
};
const INSIDE = { part: .6, minShare: .6 };                 // look at the inner 60 % of the radius; 60 % of it must differ from the wall
const RING = { inner: 1.5, outer: 2.3, maxShare: .25, minSamples: 8 };   // ring at 1.5–2.3 × radius: at most 25 % may differ from the wall
const HUE = { maxDiff: 45 };                               // degrees: how far the sticker's hue may be from the database colour
let rejected = [];                                         // last frame's round blobs that got no colour (drawn as red rings)
let cvReady = false;
// Wait until OpenCV.js is fully loaded (it is big, so this can take a few seconds).
(async function waitForOpenCv() {
    await null;   // let the rest of main.js load first
    while (!window.cv) await new Promise(r => setTimeout(r, 100));
    if (window.cv instanceof Promise) window.cv = await window.cv;
    while (!window.cv.Mat) await new Promise(r => setTimeout(r, 100));
    cvReady = true;
    dbNote('OpenCV loaded.', 2000);
})();
function detect(src, sw, sh, shape = SHAPE.camera) {
    if (!cvReady) return [];
    const W = Math.min(640, Math.round(sw)), Ht = Math.round(W * sh / sw), k = sw / W;
    if (det.width !== W || det.height !== Ht) { det.width = W; det.height = Ht; }
    dctx.drawImage(src, 0, 0, W, Ht);
    const img = dctx.getImageData(0, 0, W, Ht);
    const minR = +$('minR').value / k, maxR = +$('maxR').value / k;
    const act = PALETTE.filter(c => !c.grey && !disabledColours.has(c.name));
    if (!act.length) return [];

    const rgba = cv.matFromImageData(img), rgb = new cv.Mat(), wall = new cv.Mat();
    let fg = null;
    const found = [], keep = [];
    rejected = [];
    try {
        cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
        // the empty wall: median window about 3 sticker radii, odd, 15..75 px
        let ks = Math.round(Math.min(75, Math.max(15, maxR * 3))); if (!(ks & 1)) ks++;
        cv.medianBlur(rgb, wall, ks);
        fg = wallDiffMask(rgb, wall);
        if ($('method').value === 'hough') found.push(...findHough(rgba, minR, maxR));
        else found.push(...findDots(fg, minR, maxR, shape));

        const fd = fg.data, px = img.data, wp = wall.data;
        found.forEach(f => {
            if (share(fd, W, Ht, f.x, f.y, 0, Math.max(1, f.r * INSIDE.part)) < INSIDE.minShare) return;
            const ring = share(fd, W, Ht, f.x, f.y, f.r * RING.inner + 1, f.r * RING.outer + 2, RING.minSamples);
            if (ring === null || ring > RING.maxShare) return;   // not on its own: part of something bigger
            const colour = classify(px, wp, W, Ht, f, act);
            if (colour) keep.push({ ...f, colour: colour.name, score: colour.score });
            else rejected.push([f.x * k, f.y * k, f.r * k]);
        });
    } finally {   // OpenCV memory has to be freed by hand
        rgba.delete(); rgb.delete(); wall.delete(); if (fg) fg.delete();
    }
    // the same sticker can be found twice (Hough): keep the best one
    keep.sort((p, q) => q.score - p.score);
    const out = [];
    keep.forEach(f => {
        if (out.some(o => Math.hypot(o[0] / k - f.x, o[1] / k - f.y) < Math.max(f.r, o[2] / k))) return;
        out.push([f.x * k, f.y * k, f.r * k, f.colour]);
    });
    return out;
}
// An error in detection must never stop the frame loop (drawing, tracking, the wall window):
// show it in the status line and carry on without dots for this frame.
function safeDetect(...args) {
    try { return detect(...args); }
    catch (err) {
        const msg = typeof err === 'number' && window.cv?.exceptionFromPtr ? cv.exceptionFromPtr(err).msg : err?.message || err;
        dbNote('Detection error: ' + msg, 3000);
        console.error(err);
        return [];
    }
}
// 1. Mask (255 = differs from the wall). Lab difference; brightness counts half, because shadows and
//    projector light change mostly the brightness, while a sticker also changes the colour.
function wallDiffMask(rgb, wall) {
    const a = new cv.Mat(), b = new cv.Mat(), diff = new cv.Mat(), ch = new cv.MatVector(), sum = new cv.Mat(), mask = new cv.Mat();
    const parts = [];   // ch.get(i) makes a NEW Mat every call, which has to be deleted: get each channel once
    try {
        cv.cvtColor(rgb, a, cv.COLOR_RGB2Lab);
        cv.cvtColor(wall, b, cv.COLOR_RGB2Lab);
        cv.absdiff(a, b, diff);
        cv.split(diff, ch);
        for (let i = 0; i < 3; i++) parts.push(ch.get(i));
        const [L, A, B] = parts;
        cv.addWeighted(A, 1, B, 1, 0, sum);                    // colour difference (saturates at 255)
        cv.addWeighted(sum, 1, L, .5, 0, sum);
        cv.threshold(sum, mask, +$('diff').value, 255, cv.THRESH_BINARY);
        const kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3));
        cv.morphologyEx(mask, mask, cv.MORPH_OPEN, kernel);    // remove loose specks
        cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, kernel);   // fill small gaps
        kernel.delete();
        return mask.clone();
    } finally {
        parts.forEach(m => m.delete());
        a.delete(); b.delete(); diff.delete(); ch.delete(); sum.delete(); mask.delete();
    }
}
// 4. Name the sticker: average colour inside / wall colour at the centre, then the closest database hue.
function classify(px, wp, W, Ht, f, act) {
    const r1 = Math.max(1, f.r * INSIDE.part);
    let n = 0, R = 0, G = 0, B = 0;
    for (let y = Math.max(0, Math.floor(f.y - r1)); y <= Math.min(Ht - 1, Math.ceil(f.y + r1)); y++)
        for (let x = Math.max(0, Math.floor(f.x - r1)); x <= Math.min(W - 1, Math.ceil(f.x + r1)); x++) {
            if ((x + .5 - f.x) ** 2 + (y + .5 - f.y) ** 2 > r1 * r1) continue;
            const i = (y * W + x) * 4; R += px[i]; G += px[i + 1]; B += px[i + 2]; n++;
        }
    if (!n) return null;
    const cx = Math.min(W - 1, f.x | 0), cy = Math.min(Ht - 1, f.y | 0), w = (cy * W + cx) * 3;
    const fix = (v, ref) => Math.min(255, v / n / Math.max(20, ref) * 255);   // the wall becomes pure white
    const [, a, b] = rgbToLab([fix(R, wp[w]), fix(G, wp[w + 1]), fix(B, wp[w + 2])]);
    if (Math.hypot(a, b) < +$('chroma').value) return null;   // too grey to be one of the stickers
    const hue = Math.atan2(b, a) * 180 / Math.PI;
    let best = null, bd = HUE.maxDiff;
    act.forEach(c => { const d = hueDist(hue, c.labHue); if (d < bd) { bd = d; best = c; } });
    return best && { name: best.name, score: 1 - bd / HUE.maxDiff };
}
// sRGB (0..255) -> CIE Lab (D65): L 0..100, a and b roughly -128..127
function rgbToLab([r, g, b]) {
    const lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    const R = lin(r), G = lin(g), B = lin(b);
    const f = t => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
    const x = f((R * .4124 + G * .3576 + B * .1805) / .95047), y = f(R * .2126 + G * .7152 + B * .0722), z = f((R * .0193 + G * .1192 + B * .9505) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
// 2a. Contours in the mask that pass every circle test (see the comment above detect).
function findDots(mask, minR, maxR, shape) {
    const contours = new cv.MatVector(), hierarchy = new cv.Mat(), result = [];
    const minRound = $('round').value / 100 - shape.roundLoss;
    try {
        cv.findContours(mask, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
        for (let i = 0; i < contours.size(); i++) {
            const c = contours.get(i);
            try {
                const area = cv.contourArea(c), r = Math.sqrt(area / Math.PI);
                if (r < minR || r > maxR || c.rows < 5) continue;
                const perimeter = cv.arcLength(c, true);
                // small dots have jagged pixel edges, which makes the perimeter too long: be a bit kinder to them
                const roundness = 4 * Math.PI * area / (perimeter * perimeter) + (r < 8 ? .08 : 0);
                if (roundness < minRound) continue;
                const enc = cv.minEnclosingCircle(c);
                if (area / (Math.PI * enc.radius * enc.radius) < shape.minFill) continue;
                const hull = new cv.Mat(); cv.convexHull(c, hull, false, true);
                const solid = area / Math.max(1, cv.contourArea(hull)); hull.delete();
                if (solid < shape.minSolid) continue;
                const el = cv.fitEllipse(c), axis = Math.min(el.size.width, el.size.height) / Math.max(el.size.width, el.size.height);
                if (axis < shape.minAxis) continue;
                const m = cv.moments(c);
                result.push({ x: m.m10 / m.m00 + .5, y: m.m01 / m.m00 + .5, r });
            } finally { c.delete(); }
        }
    } finally { contours.delete(); hierarchy.delete(); }
    return result;
}
// 2b. Hough circle transform on the grey image (the checks in detect() decide which ones are stickers).
function findHough(rgba, minR, maxR) {
    const gray = new cv.Mat(), circles = new cv.Mat(), result = [];
    try {
        cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
        cv.medianBlur(gray, gray, 5);
        cv.HoughCircles(gray, circles, cv.HOUGH_GRADIENT,
            1,                                       // dp
            Math.max(10, minR * 2),                  // min. distance between centres
            100,                                     // upper Canny threshold
            +$('acc').value,                         // accumulator threshold (lower = more circles)
            Math.round(minR), Math.round(maxR));
        for (let i = 0; i < circles.cols; i++) {
            const [x, y, r] = circles.data32F.slice(i * 3, i * 3 + 3);
            result.push({ x: x + .5, y: y + .5, r });   // +.5: pixel centres, like the contour method
        }
    } finally { gray.delete(); circles.delete(); }
    return result;
}
// Part of the pixels between radius r0 and r1 around (cx, cy) that are set in the mask data.
// Returns null when fewer than minSamples pixels fall inside the image.
function share(d, W, Ht, cx, cy, r0, r1, minSamples = 1) {
    let n = 0, on = 0;
    for (let y = Math.max(0, Math.floor(cy - r1)); y <= Math.min(Ht - 1, Math.ceil(cy + r1)); y++)
        for (let x = Math.max(0, Math.floor(cx - r1)); x <= Math.min(W - 1, Math.ceil(cx + r1)); x++) {
            const q = (x + .5 - cx) ** 2 + (y + .5 - cy) ** 2;
            if (q < r0 * r0 || q > r1 * r1) continue;
            n++; if (d[y * W + x]) on++;
        }
    return n < minSamples ? (minSamples > 1 ? null : 0) : on / n;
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
   The wall window shows a chessboard (CHESS.cols x CHESS.rows squares) filling the whole window, edge to edge.
   Because we drew it, we know where every square centre is in wall pixels. The camera finds the
   black squares, and their centres give many wall -> camera point pairs for findHomography.
   cols and rows are odd, so the 4 corner squares are white. Black squares on the outer edge may blend into
   the dark wall around the projection; then only the inner black squares are used (the homography still
   covers the whole screen). Assumes the camera is roughly upright (not upside down). */
let chessOn = false, chessT0 = 0, chessLast = 0, chessTry = 0, chessSeen = [], noteUntil = 0;
function chessGeom() {   // cell size in wall pixels: the board fills the whole wall
    return { cw: RW / CHESS.cols, ch: RH / CHESS.rows, x0: 0, y0: 0 };
}
function chessCells(e = 0) {   // [col, row] of every black square, skipping e rows/columns at the edge
    const out = [];
    for (let r = e; r < CHESS.rows - e; r++) for (let c = e; c < CHESS.cols - e; c++) if ((c + r) % 2 === 1) out.push([c, r]);
    return out;
}
function drawChess(ctx, ox, oy, s) {
    const { cw, ch, x0, y0 } = chessGeom();
    ctx.fillStyle = '#fff'; ctx.fillRect(ox, oy, RW * s, RH * s);
    ctx.fillStyle = '#000';
    chessCells().forEach(([c, r]) => ctx.fillRect(ox + (x0 + c * cw) * s, oy + (y0 + r * ch) * s, cw * s, ch * s));
}
// Looks for the board in the camera. Returns [[col,row],[x,y]] pairs (camera pixels), or a string saying what went wrong.
function findChess(rad) {
    const W = 640, Ht = Math.round(W * VH / VW), N = W * Ht, k = VW / W;
    det.width = W; det.height = Ht;
    dctx.drawImage(video, 0, 0, W, Ht);
    const px = dctx.getImageData(0, 0, W, Ht).data;
    // 1. grey image + integral image, so the local average brightness is cheap
    const g = new Float32Array(N), I = new Float64Array((W + 1) * (Ht + 1));
    for (let i = 0; i < N; i++) g[i] = .299 * px[i * 4] + .587 * px[i * 4 + 1] + .114 * px[i * 4 + 2];
    for (let y = 0; y < Ht; y++) { let row = 0; for (let x = 0; x < W; x++) { row += g[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
    // 2. dark = clearly darker than its surroundings (adaptive threshold, works with uneven projector light)
    const dark = new Uint8Array(N);
    for (let y = 0; y < Ht; y++) {
        const ya = Math.max(0, y - rad), yb = Math.min(Ht, y + rad + 1);
        for (let x = 0; x < W; x++) {
            const xa = Math.max(0, x - rad), xb = Math.min(W, x + rad + 1);
            const mean = (I[yb * (W + 1) + xb] - I[ya * (W + 1) + xb] - I[yb * (W + 1) + xa] + I[ya * (W + 1) + xa]) / ((yb - ya) * (xb - xa));
            dark[y * W + x] = g[y * W + x] < mean - 8 ? 1 : 0;
        }
    }
    // 3. shrink by 1 px so black squares that touch at their corners come apart
    const m = new Uint8Array(N);
    for (let y = 1; y < Ht - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        m[i] = dark[i] & dark[i - 1] & dark[i + 1] & dark[i - W] & dark[i + W] & dark[i - W - 1] & dark[i - W + 1] & dark[i + W - 1] & dark[i + W + 1];
    }
    // 4. blobs that look like squares
    const seen = new Uint8Array(N), st = new Int32Array(N), blobs = [];
    for (let s0 = 0; s0 < N; s0++) {
        if (!m[s0] || seen[s0]) continue;
        let sp = 0; st[sp++] = s0; seen[s0] = 1;
        let a = 0, sx = 0, sy = 0, x0 = W, x1 = 0, y0 = Ht, y1 = 0;
        while (sp) {
            const i = st[--sp], x = i % W, y = (i / W) | 0;
            a++; sx += x; sy += y;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            for (const j of [i - 1, i + 1, i - W, i + W]) if (m[j] && !seen[j]) { seen[j] = 1; st[sp++] = j; }
        }
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        if (a < 10 || x0 <= 1 || y0 <= 1 || x1 >= W - 2 || y1 >= Ht - 2 || a / (bw * bh) < .3 || bw > 3 * bh || bh > 3 * bw) continue;
        blobs.push({ x: sx / a + .5, y: sy / a + .5, a });
    }
    // 5. keep the biggest group of blobs with a similar size (perspective makes far squares smaller)
    blobs.sort((p, q) => p.a - q.a);
    let cand = [];
    for (let i = 0, j = 0; i < blobs.length; i++) {
        while (j < blobs.length && blobs[j].a <= blobs[i].a * 8) j++;
        if (j - i > cand.length) cand = blobs.slice(i, j);
    }
    // drop isolated blobs (noise outside the board)
    const nn = cand.map(b => Math.min(...cand.map(o => o === b ? Infinity : Math.hypot(o.x - b.x, o.y - b.y))));
    const medNN = [...nn].sort((p, q) => p - q)[nn.length >> 1];
    cand = cand.filter((b, i) => nn[i] <= medNN * 2.5);
    chessSeen = cand.map(b => [b.x * k, b.y * k]);
    // 6. walk the grid from square to square, then see whether the whole board or only the inner part was found
    return walkGrid(cand, k);
}
/* Black squares of a chessboard touch diagonally. Starting from the square nearest the middle, step to the
   diagonal neighbours (down-right = col+1,row+1 and up-right = col+1,row-1), each time predicting where the next
   square is from the step just taken. That follows strong perspective, where the board's corners would mislead.
   Returns [[col,row],[x,y]] pairs (camera pixels) or a string saying what went wrong. */
function walkGrid(cand, k) {
    if (cand.length < 4) return `found only ${cand.length} black squares`;
    const mx = cand.reduce((s, b) => s + b.x, 0) / cand.length, my = cand.reduce((s, b) => s + b.y, 0) / cand.length;
    const start = cand.reduce((p, q) => Math.hypot(q.x - mx, q.y - my) < Math.hypot(p.x - mx, p.y - my) ? q : p);
    // the 4 nearest blobs of the start square are its diagonal neighbours
    const nb = cand.filter(b => b !== start).sort((p, q) => Math.hypot(p.x - start.x, p.y - start.y) - Math.hypot(q.x - start.x, q.y - start.y)).slice(0, 4)
        .map(b => [b.x - start.x, b.y - start.y]);
    const v1 = nb.reduce((p, q) => q[0] + q[1] > p[0] + p[1] ? q : p);   // towards down-right
    const v2 = nb.reduce((p, q) => q[0] - q[1] > p[0] - p[1] ? q : p);   // towards up-right
    if (v1 === v2) return 'grid direction unclear';
    const at = new Map([[start, { a: 0, b: 0, v1, v2 }]]), taken = new Map([['0,0', start]]), queue = [start];
    while (queue.length) {
        const blob = queue.shift(), g = at.get(blob);
        for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const v = da ? g.v1 : g.v2, sgn = da || db;
            const px = blob.x + sgn * v[0], py = blob.y + sgn * v[1], lim = .35 * Math.hypot(v[0], v[1]);
            let best = null, bd = lim;
            cand.forEach(o => { const d = Math.hypot(o.x - px, o.y - py); if (d < bd) { bd = d; best = o; } });
            if (!best) continue;
            const a = g.a + da, b = g.b + db, key = a + ',' + b;
            if (at.has(best)) { const h = at.get(best); if (h.a !== a || h.b !== b) return 'grid does not add up (squares mixed up)'; continue; }
            if (taken.has(key)) continue;
            const step = [sgn * (best.x - blob.x), sgn * (best.y - blob.y)];   // measured step: keeps up with the perspective
            at.set(best, { a, b, v1: da ? step : g.v1, v2: da ? g.v2 : step });
            taken.set(key, best); queue.push(best);
        }
    }
    // grid coordinates -> board column/row: down-right adds (1,1), up-right adds (1,-1)
    const pts = [...at].map(([blob, g]) => ({ blob, c: g.a + g.b, r: g.a - g.b }));
    const c0 = Math.min(...pts.map(p => p.c)), c1 = Math.max(...pts.map(p => p.c));
    const r0 = Math.min(...pts.map(p => p.r)), r1 = Math.max(...pts.map(p => p.r));
    for (const e of [0, 1]) {   // whole board (edge squares visible) or only the inner part (edge squares lost in the dark)
        if (c1 - c0 !== CHESS.cols - 1 - 2 * e || r1 - r0 !== CHESS.rows - 1 - 2 * e) continue;
        const cells = pts.map(p => ({ blob: p.blob, c: p.c - c0 + e, r: p.r - r0 + e }));
        if ((cells[0].c + cells[0].r) % 2 !== 1) return 'grid does not line up with the black squares';
        const full = cells.length === chessCells(e).length;
        // whole outline found but some edge squares missing: fall back to the inner squares only
        const use = full || e ? cells : cells.filter(p => p.c > 0 && p.r > 0 && p.c < CHESS.cols - 1 && p.r < CHESS.rows - 1);
        const need = chessCells(full ? e : 1).length;
        if (use.length !== need) return `found ${use.length} of ${need} black squares in the grid`;
        return use.map(p => [[p.c, p.r], [p.blob.x * k, p.blob.y * k]]);
    }
    return `the grid found is ${c1 - c0 + 1} x ${r1 - r0 + 1} squares, expected ${CHESS.cols} x ${CHESS.rows} (or ${CHESS.cols - 2} x ${CHESS.rows - 2} without the edge)`;
}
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
        // a colour with (almost) no saturation has no usable hue, so it can't be told apart from the white wall
        const [, a, b] = rgbToLab(rgb);
        return { name: c.name, hex: c.hex, category: c.category ?? null, labHue: Math.atan2(b, a) * 180 / Math.PI, grey: !mx || (mx - mn) / mx < .15 };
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
// lw scales the line widths. showDots = false draws only the lines (used for the projector,
// where the real stickers are already on the wall, so drawn dots would cover them).
function drawRegistry(ctx, pos, r, lw = 1, showDots = true) {
    const byId = new Map(stickers.map(s => [s.id, s]));
    ctx.beginPath();
    const now = performance.now();
    lines.forEach(l => {
        // grow from the older sticker (a) to the newer one (b), easing out (fast start, soft stop)
        const t = LINES.growMs > 0 ? Math.min(1, (now - (lineBorn.get(lineKey(l)) ?? 0)) / LINES.growMs) : 1;
        const e = 1 - Math.pow(1 - t, 3);
        const A = pos(byId.get(l[0]).n), B = pos(byId.get(l[1]).n);
        ctx.moveTo(A[0], A[1]); ctx.lineTo(A[0] + (B[0] - A[0]) * e, A[1] + (B[1] - A[1]) * e);
    });
    ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 5 * lw; ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5 * lw; ctx.stroke();
    if (!showDots) return;
    stickers.forEach(s => {
        const p = pos(s.n); ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 7);
        ctx.fillStyle = colourHex(s.colour); ctx.fill(); ctx.lineWidth = 2 * lw; ctx.strokeStyle = '#fff'; ctx.stroke();
    });
}

/* ---------- wall window (for a 2nd screen / projector): only the lines, no dots ---------- */
let wallWin = null, wallCtx = null;
function openWallWindow() {
    if (wallWin && !wallWin.closed) { wallWin.focus(); return; }
    wallWin = window.open('', 'wall', 'width=960,height=640');
    if (!wallWin) { $('status').textContent = 'Pop-up blocked: allow pop-ups for this page.'; return; }
    const d = wallWin.document;
    d.title = 'Wall';
    d.body.innerHTML = '';
    d.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
    const c = d.createElement('canvas');
    c.style.cssText = 'display:block;width:100vw;height:100vh';
    c.title = 'Double-click for fullscreen';
    c.ondblclick = () => d.fullscreenElement ? d.exitFullscreen() : c.requestFullscreen();
    d.body.appendChild(c);
    wallCtx = c.getContext('2d');
}
function drawWallWindow() {
    if (!wallCtx || !wallWin || wallWin.closed) return;
    const c = wallCtx.canvas, dpr = wallWin.devicePixelRatio || 1;
    const cw = Math.round(wallWin.innerWidth * dpr), ch = Math.round(wallWin.innerHeight * dpr);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const ws = H || chessOn;                                 // wall space when calibrated (or calibrating with the chessboard), camera space otherwise
    const ww = ws ? RW : VW, wh = ws ? RH : VH;
    const s = Math.min(cw / ww, ch / wh), ox = (cw - ww * s) / 2, oy = (ch - wh * s) / 2;   // fit, keep aspect ratio
    wallCtx.fillStyle = '#000'; wallCtx.fillRect(0, 0, cw, ch);
    if (chessOn) {
        // the wall = the whole wall window: match the wall's width/height to the window, so the board fills the screen
        const a = +(cw / ch).toFixed(3);
        if (+$('aspect').value !== a) { $('aspect').value = a; chessT0 = performance.now(); }   // window resized: wait for the new board
        drawChess(wallCtx, ox, oy, s); return;
    }
    drawRegistry(wallCtx, n => [ox + n[0] * ww * s, oy + n[1] * wh * s], 5 * s, s, false);
}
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
        dots = safeDetect(rect, RW, RH, SHAPE.wall);
        track(now);
    } else {
        // not calibrated: no sticker detection. While calibrating, dots are only used to snap the corner clicks.
        dots = calibrating ? safeDetect(video, VW, VH, SHAPE.camera) : [];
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
        // red rings: round blobs found this frame whose colour matches no database colour
        rctx.lineWidth = 1; rctx.strokeStyle = '#ff3b30';
        rejected.forEach(([x, y, r]) => { rctx.beginPath(); rctx.arc(x, y, r + 3, 0, 7); rctx.stroke(); });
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
