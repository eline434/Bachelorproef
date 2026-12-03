const $ = id => document.getElementById(id);
function hueOf([r, g, b]) {
    const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    if (!d) return 0;
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60; return h < 0 ? h + 360 : h;
}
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

/* ---------- sticker detection ----------
   src is the image to search in (the rectified wall when calibrated, the raw camera otherwise),
   sw x sh its size. Returns [x, y, radius, colour name] in src pixels.
   On the rectified wall stickers are true circles, so the shape check is strict there;
   on the raw (tilted) camera image they look like ovals, so it is loose.
   Contrast check (against false dots on a coloured wall, e.g. projector light): a real sticker stands out
   from the wall right around it. For every blob a ring of wall around it is sampled. The blob is rejected
   when (1) part of that ring has the same colour class (the blob is part of a larger coloured area), or
   (2) the average colour of the blob is too close to the average colour of the ring. */
const RING = { inner: 1.6, outer: 2.6, maxSame: .2, minSamples: 8 };   // ring radii in blob radii
// Before that, each PIXEL must already differ from the average wall colour around it by
// PIXEL_CONTRAST x "Min contrast with wall". This keeps a real sticker from merging with a wall
// that is lit in almost the same colour (e.g. a blue sticker under blue projector light).
const PIXEL_CONTRAST = .6;
// Real circle test (against reflections, which can have any colour but rarely a round, sharp edge):
//   maxRadialVar = edge pixels must all be about the same distance from the centre (spread / mean radius)
//   minEdgeAround = share of 16 directions in which inside and outside clearly differ (edge all the way round)
//   minSharp      = how much of the colour change happens right at the edge (sticker = hard edge, glow = soft)
const CIRCLE = { maxRadialVar: .2, minEdgeAround: .8, minSharp: .7, edgeContrast: .6 };
const SHAPE = {
    wall: { minAsp: .8, minFill: .65, maxFill: .9 },
    camera: { minAsp: .6, minFill: .5, maxFill: 1 },
};
function detect(src, sw, sh, shape = SHAPE.camera) {
    const W = 320, Ht = Math.round(W * sh / sw);
    det.width = W; det.height = Ht;
    dctx.drawImage(src, 0, 0, W, Ht);
    const px = dctx.getImageData(0, 0, W, Ht).data;
    const m = new Uint8Array(W * Ht);   // 0 = none, otherwise 1 + index in PALETTE
    const smin = +$('smin').value / 100, amax = +$('amax').value, cmin = +$('cmin').value;
    const act = PALETTE.map((c, i) => ({ ...c, idx: i + 1 })).filter(c => !c.grey && !disabledColours.has(c.name));
    // local wall colour: average colour in a square window around each pixel (via integral images, so it is cheap).
    // The window is a few times larger than the biggest allowed dot, so the average is mostly wall.
    const hw = Math.max(8, Math.round(3 * Math.sqrt(amax / Math.PI))), W1 = W + 1;
    const ir = new Int32Array(W1 * (Ht + 1)), ig = new Int32Array(W1 * (Ht + 1)), ib = new Int32Array(W1 * (Ht + 1));
    for (let y = 0; y < Ht; y++) {
        let cr = 0, cg = 0, cb = 0;
        for (let x = 0; x < W; x++) {
            const q = (y * W + x) * 4, o = (y + 1) * W1 + x + 1;
            cr += px[q]; cg += px[q + 1]; cb += px[q + 2];
            ir[o] = ir[o - W1] + cr; ig[o] = ig[o - W1] + cg; ib[o] = ib[o - W1] + cb;
        }
    }
    const pxMin = cmin * PIXEL_CONTRAST, pxMin2 = pxMin * pxMin;
    for (let i = 0; i < W * Ht; i++) {
        const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2];
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), d = mx - mn;
        if (!d || d / mx < smin) continue;
        if (pxMin > 0) {   // a pixel only counts when it clearly differs from the wall around it
            const x = i % W, y = (i / W) | 0;
            const xa = Math.max(0, x - hw), xb = Math.min(W, x + hw + 1), ya = Math.max(0, y - hw), yb = Math.min(Ht, y + hw + 1);
            const A = ya * W1 + xa, B = ya * W1 + xb, C = yb * W1 + xa, D = yb * W1 + xb, cnt = (xb - xa) * (yb - ya);
            const dr = r - (ir[D] - ir[B] - ir[C] + ir[A]) / cnt, dg = gg - (ig[D] - ig[B] - ig[C] + ig[A]) / cnt, db = b - (ib[D] - ib[B] - ib[C] + ib[A]) / cnt;
            if (dr * dr + dg * dg + db * db < pxMin2) continue;
        }
        let h = mx === r ? ((gg - b) / d) % 6 : mx === gg ? (b - r) / d + 2 : (r - gg) / d + 4;
        h *= 60; if (h < 0) h += 360;
        const v = mx / 255;
        for (let j = 0; j < act.length; j++) {   // first matching colour wins
            const c = act[j];
            if (hueDist(h, c.hue) <= c.tolerance && v >= c.minBright) { m[i] = c.idx; break; }
        }
    }
    const amin = +$('amin').value;
    const seen = new Uint8Array(W * Ht), st = new Int32Array(W * Ht), edge = new Int32Array(W * Ht), out = [];
    const colDist = (p, q) => Math.hypot(px[p] - px[q], px[p + 1] - px[q + 1], px[p + 2] - px[q + 2]);
    for (let s = 0; s < W * Ht; s++) {
        if (!m[s] || seen[s]) continue;
        const cls = m[s]; let sp = 0, ne = 0; st[sp++] = s; seen[s] = 1;
        let a = 0, sx = 0, sy = 0, sr = 0, sg = 0, sb = 0, x0 = W, x1 = 0, y0 = Ht, y1 = 0;
        while (sp) {
            const i = st[--sp], x = i % W, y = (i / W) | 0;
            a++; sx += x; sy += y; sr += px[i * 4]; sg += px[i * 4 + 1]; sb += px[i * 4 + 2];
            // edge pixel: at least one neighbour is not part of this blob
            if (x === 0 || x === W - 1 || y === 0 || y === Ht - 1 || m[i - 1] !== cls || m[i + 1] !== cls || m[i - W] !== cls || m[i + W] !== cls) edge[ne++] = i;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            if (x > 0 && m[i - 1] === cls && !seen[i - 1]) { seen[i - 1] = 1; st[sp++] = i - 1; }
            if (x < W - 1 && m[i + 1] === cls && !seen[i + 1]) { seen[i + 1] = 1; st[sp++] = i + 1; }
            if (y > 0 && m[i - W] === cls && !seen[i - W]) { seen[i - W] = 1; st[sp++] = i - W; }
            if (y < Ht - 1 && m[i + W] === cls && !seen[i + W]) { seen[i + W] = 1; st[sp++] = i + W; }
        }
        // circle check: width/height ratio and how much of the bounding box is filled (a perfect circle fills π/4 ≈ 0.785)
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1, asp = bw / bh, fill = a / (bw * bh);
        if (a < amin || a > amax || asp < shape.minAsp || asp > 1 / shape.minAsp || fill < shape.minFill || fill > shape.maxFill) continue;
        const k = sw / W, cx = sx / a, cy = sy / a, R = Math.sqrt(a / Math.PI);
        // contrast check: sample the ring of wall around the blob
        const rIn = R * RING.inner + 1, rOut = R * RING.outer + 2, rIn2 = rIn * rIn, rOut2 = rOut * rOut;
        let n = 0, same = 0, rr = 0, rg = 0, rb = 0;
        for (let y = Math.max(0, Math.floor(cy - rOut)); y <= Math.min(Ht - 1, cy + rOut); y++)
            for (let x = Math.max(0, Math.floor(cx - rOut)); x <= Math.min(W - 1, cx + rOut); x++) {
                const d2 = (x - cx) ** 2 + (y - cy) ** 2;
                if (d2 < rIn2 || d2 > rOut2) continue;
                const j = y * W + x; n++;
                if (m[j] === cls) same++;
                rr += px[j * 4]; rg += px[j * 4 + 1]; rb += px[j * 4 + 2];
            }
        const contrast = n ? Math.hypot(sr / a - rr / n, sg / a - rg / n, sb / a - rb / n) : 0;
        const dot = [(cx + .5) * k, (cy + .5) * k, R * k, PALETTE[cls - 1].name];
        if (n < RING.minSamples || same / n > RING.maxSame || contrast < cmin) continue;
        // real circle 1: round edge (skipped for tiny blobs, where pixels are too coarse to judge)
        if (R >= 3) {
            let sd = 0, sd2 = 0;
            for (let q = 0; q < ne; q++) { const d = Math.hypot(edge[q] % W - cx, ((edge[q] / W) | 0) - cy); sd += d; sd2 += d * d; }
            const md = sd / ne;
            if (Math.sqrt(Math.max(0, sd2 / ne - md * md)) / md > CIRCLE.maxRadialVar) continue;
        }
        // real circle 2 + 3: in 16 directions compare just inside with just outside (edge all round),
        // and how much of the change from centre to far outside happens at the edge (sharp edge)
        const at = (r, ang) => {
            const x = Math.round(cx + Math.cos(ang) * r), y = Math.round(cy + Math.sin(ang) * r);
            return x < 0 || y < 0 || x >= W || y >= Ht ? -1 : (y * W + x) * 4;
        };
        let dirs = 0, edgeOk = 0, near = 0, far = 0;
        for (let t = 0; t < 16; t++) {
            const ang = t * Math.PI / 8;
            const i1 = at(R * .6, ang), o1 = at(R * 1.4 + 1, ang), i2 = at(R * .3, ang), o2 = at(R * 2.4 + 2, ang);
            if (i1 < 0 || o1 < 0 || i2 < 0 || o2 < 0) continue;
            dirs++;
            const dn = colDist(i1, o1);
            if (dn >= cmin * CIRCLE.edgeContrast) edgeOk++;
            near += dn; far += colDist(i2, o2);
        }
        if (dirs < 8 || edgeOk / dirs < CIRCLE.minEdgeAround || near < far * CIRCLE.minSharp) continue;
        out.push(dot);
    }
    return out;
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
        let a = 0, sx = 0, sy = 0, sr = 0, sg = 0, sb = 0, x0 = W, x1 = 0, y0 = Ht, y1 = 0;
        while (sp) {
            const i = st[--sp], x = i % W, y = (i / W) | 0;
            a++; sx += x; sy += y; sr += px[i * 4]; sg += px[i * 4 + 1]; sb += px[i * 4 + 2];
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
        dots = detect(rect, RW, RH, SHAPE.wall);
        track(now);
    } else {
        // not calibrated: no sticker detection. While calibrating, dots are only used to snap the corner clicks.
        dots = calibrating ? detect(video, VW, VH, SHAPE.camera) : [];
        cands = [];
        // chessboard: give the wall window a moment to 
        // the board, then try a few times per second,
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
