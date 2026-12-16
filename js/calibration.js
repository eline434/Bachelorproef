/* calibration.js: everything for calibrating the wall, i.e. finding the homography H that maps the wall
   (seen straight-on, RW x RH wall pixels) onto the camera image.
   Two ways: the chessboard (automatic, via the projector) or 4 corner clicks.
   Loaded before main.js (see tunnel.html). It only defines functions and state: the functions use the
   shared state in main.js (video, canvases, stickers, VW/VH/RW/RH) when main.js calls them. */

let H = null, Hinv = null, calPts = [], calibrating = false;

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

/* ---------- changing the calibration ---------- */
function setH(newH) {           // change calibration, keep stickers fixed in the camera image
    const px = stickers.map(s => toPx(s.n));
    H = newH; Hinv = H && inv(H);
    stickers.forEach((s, i) => s.n = fromPx(px[i]));
    $('hout').textContent = H ? H.reduce((s, v, i) => s + v.toFixed(4).padStart(12) + ((i % 3 === 2) ? '\n' : ''), '') : 'not calibrated';
}

/* ---------- the wall seen straight-on ----------
   For every pixel of the wall (u, v), H says where it is in the camera image: copy that camera pixel. */
function rectify() {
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
}

/* ---------- chessboard calibration ----------
   The wall window shows a chessboard (CHESS.cols x CHESS.rows squares) filling the whole window, edge to edge.
   Because we drew it, we know where every square centre is in wall pixels. The camera finds the
   black squares, and their centres give many wall -> camera point pairs for findHomography.
   cols and rows are odd, so the 4 corner squares are white. Black squares on the outer edge may blend into
   the dark wall (or the screen's black border) around the board, and often only some of them are found;
   then the edge squares are ignored and only the inner black squares are used (the homography still
   covers the whole screen). Assumes the camera is roughly upright (not upside down). */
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
    // The first steps: the nearest square down-right and the nearest square up-right of the start square are its
    // diagonal neighbours. Only squares that lie clearly to the side count (more than a quarter as far sideways as
    // up or down): when the camera looks at the board at a steep angle, the rows are squashed and the square two
    // rows lower (straight below) can be nearer than a diagonal neighbour.
    const off = cand.filter(b => b !== start).map(b => [b.x - start.x, b.y - start.y]);
    const nearest = sy => off.filter(([dx, dy]) => dy * sy > 0 && dx > .25 * Math.abs(dy))
        .reduce((p, q) => !p || Math.hypot(...q) < Math.hypot(...p) ? q : p, null);
    const v1 = nearest(1), v2 = nearest(-1);   // towards down-right and towards up-right
    if (!v1 || !v2) return 'grid direction unclear';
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
    const size = `${c1 - c0 + 1} x ${r1 - r0 + 1}`;
    const pairs = cells => cells.map(p => [[p.c, p.r], [p.blob.x * k, p.blob.y * k]]);
    // 1. the whole board, every edge square included: use them all
    if (c1 - c0 === CHESS.cols - 1 && r1 - r0 === CHESS.rows - 1 && pts.length === chessCells().length) {
        const cells = pts.map(p => ({ blob: p.blob, c: p.c - c0, r: p.r - r0 }));
        if ((cells[0].c + cells[0].r) % 2 !== 1) return 'grid does not line up with the black squares';
        return pairs(cells);
    }
    // 2. otherwise only the inner part (the board without its outer ring of squares). The edge squares touch
    //    the dark border around the screen, so some of them are found and others not: the grid found can be
    //    anything from the inner part to the whole board. Try every place where the inner part can lie in it and
    //    keep the one that holds all inner black squares (and lines up with them: c + r odd). Found edge squares
    //    outside it are simply not used.
    const iw = CHESS.cols - 3, ih = CHESS.rows - 3, need = chessCells(1).length;
    if (c1 - c0 < iw || r1 - r0 < ih || c1 - c0 > CHESS.cols - 1 || r1 - r0 > CHESS.rows - 1)
        return `the grid found is ${size} squares, expected ${CHESS.cols} x ${CHESS.rows} (or ${CHESS.cols - 2} x ${CHESS.rows - 2} without the edge)`;
    let best = null, bestOff = Infinity, most = 0;
    for (let cs = c0; cs <= c1 - iw; cs++) for (let rs = r0; rs <= r1 - ih; rs++) {
        const cells = pts.filter(p => p.c >= cs && p.c <= cs + iw && p.r >= rs && p.r <= rs + ih)
            .map(p => ({ blob: p.blob, c: p.c - cs + 1, r: p.r - rs + 1 }));
        if (!cells.length || (cells[0].c + cells[0].r) % 2 !== 1) continue;
        most = Math.max(most, cells.length);
        if (cells.length !== need) continue;
        // if more than one place fits, take the one nearest the middle of the grid found
        const off = Math.abs((cs - c0) - (c1 - iw - cs)) + Math.abs((rs - r0) - (r1 - ih - rs));
        if (off < bestOff) { best = cells; bestOff = off; }
    }
    return best ? pairs(best) : `found ${most} of ${need} inner black squares (grid found: ${size})`;
}
let chessOn = false, chessT0 = 0, chessLast = 0, chessTry = 0, chessSeen = [];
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
// Called every frame while not calibrated: give the wall window a moment to show the board, then try a few
// times per second, alternating the size of the brightness window so both small and large squares are found.
function stepChess(now) {
    if (!chessOn || now - chessT0 <= 800 || now - chessLast <= 250) return;
    chessLast = now;
    const res = findChess([20, 40, 80][chessTry++ % 3]);
    if (Array.isArray(res)) finishChess(res);
    else $('status').textContent = `Looking for the chessboard: ${res}. The camera must see the whole board.`;
}

/* ---------- calibration with 4 corner clicks ---------- */
function startCorners() { stopChess(); setH(null); calibrating = true; calPts = []; $('status').textContent = 'Click the TL (top-left) corner dot, then TR, BR, BL.'; }
function resetCalibration() { stopChess(); calibrating = false; calPts = []; setH(null); }
// A click in the camera view: snaps to the nearest detected dot or sticker, the 4th click calculates H.
function cornerClick(e) {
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
}
// The wall's width/height changed: calculate H again from the same 4 corners.
function aspectChanged() { if (calPts.length === 4) { sync(); H = findHomography([[0, 0], [RW, 0], [RW, RH], [0, RH]], calPts); Hinv = H && inv(H); } setLines(calculateConnections()); }

/* ---------- drawing the calibration on the camera view ----------
   Squares found during the chessboard calibration (cyan), the corner clicks (yellow, TL/TR/BR/BL)
   and, once calibrated, the outline of the wall (yellow). */
function drawCalibration(ctx) {
    if (chessOn) { ctx.fillStyle = '#00e5ff'; chessSeen.forEach(p => { ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, 7); ctx.fill(); }); }
    ctx.lineWidth = 2; ctx.strokeStyle = '#ffd400';
    if (calPts.length) {
        ctx.fillStyle = '#ffd400'; ctx.font = 'bold 18px sans-serif';
        calPts.forEach((p, i) => { ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, 7); ctx.stroke(); ctx.fillText(['TL', 'TR', 'BR', 'BL'][i], p[0] + 12, p[1] - 8); });
    }
    if (H) {
        const q = [[0, 0], [RW, 0], [RW, RH], [0, RH]].map(p => apply(H, p[0], p[1]));
        ctx.strokeStyle = '#ffd400'; ctx.beginPath();
        q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke();
    }
}
