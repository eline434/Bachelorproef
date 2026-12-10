/* drawing.js: everything that RECOGNISES things in the camera image and everything that DRAWS.
   Loaded before main.js (see tunnel.html). It only defines functions and settings: they use the
   shared state from main.js (stickers, lines, H, RW, RH, the canvases, ...) when they are called,
   so nothing here runs on its own. main.js calls them from frame() and from the buttons. */

/* ==================== RECOGNITION ==================== */

/* ---------- colour helpers ---------- */
function hueOf([r, g, b]) {
    const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    if (!d) return 0;
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60; return h < 0 ? h + 360 : h;
}
const hueDist = (a, b) => { const x = Math.abs(a - b) % 360; return x > 180 ? 360 - x : x; };

/* ---------- sticker detection ----------
   src is the image to search in (the rectified wall when calibrated, the raw camera otherwise),
   sw x sh its size. Returns [x, y, radius, colour name] in src pixels.
   On the rectified wall stickers are true circles, so the shape check is strict there;
   on the raw (tilted) camera image they look like ovals, so it is loose. */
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
    const smin = +$('smin').value / 100;
    const act = PALETTE.map((c, i) => ({ ...c, idx: i + 1 })).filter(c => !c.grey && !disabledColours.has(c.name));
    for (let i = 0; i < W * Ht; i++) {
        const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2];
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), d = mx - mn;
        if (!d || d / mx < smin) continue;
        let h = mx === r ? ((gg - b) / d) % 6 : mx === gg ? (b - r) / d + 2 : (r - gg) / d + 4;
        h *= 60; if (h < 0) h += 360;
        const v = mx / 255;
        for (let j = 0; j < act.length; j++) {   // first matching colour wins
            const c = act[j];
            if (hueDist(h, c.hue) <= c.tolerance && v >= c.minBright) { m[i] = c.idx; break; }
        }
    }
    const amin = +$('amin').value, amax = +$('amax').value;
    const seen = new Uint8Array(W * Ht), st = new Int32Array(W * Ht), out = [];
    for (let s = 0; s < W * Ht; s++) {
        if (!m[s] || seen[s]) continue;
        const cls = m[s]; let sp = 0; st[sp++] = s; seen[s] = 1;
        let a = 0, sx = 0, sy = 0, x0 = W, x1 = 0, y0 = Ht, y1 = 0;
        while (sp) {
            const i = st[--sp], x = i % W, y = (i / W) | 0;
            a++; sx += x; sy += y;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            if (x > 0 && m[i - 1] === cls && !seen[i - 1]) { seen[i - 1] = 1; st[sp++] = i - 1; }
            if (x < W - 1 && m[i + 1] === cls && !seen[i + 1]) { seen[i + 1] = 1; st[sp++] = i + 1; }
            if (y > 0 && m[i - W] === cls && !seen[i - W]) { seen[i - W] = 1; st[sp++] = i - W; }
            if (y < Ht - 1 && m[i + W] === cls && !seen[i + W]) { seen[i + W] = 1; st[sp++] = i + W; }
        }
        // circle check: width/height ratio and how much of the bounding box is filled (a perfect circle fills π/4 ≈ 0.785)
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1, asp = bw / bh, fill = a / (bw * bh);
        if (a < amin || a > amax || asp < shape.minAsp || asp > 1 / shape.minAsp || fill < shape.minFill || fill > shape.maxFill) continue;
        const k = sw / W;
        out.push([(sx / a + .5) * k, (sy / a + .5) * k, Math.sqrt(a / Math.PI) * k, PALETTE[cls - 1].name]);
    }
    return out;
}

/* ---------- chessboard calibration ----------
   The wall window shows a chessboard (CHESS.cols x CHESS.rows squares) filling the whole window, edge to edge.
   Because we drew it, we know where every square centre is in wall pixels. The camera finds the
   black squares, and their centres give many wall -> camera point pairs for findHomography.
   cols and rows are odd, so the 4 corner squares are white. Black squares on the outer edge may blend into
   the dark wall around the projection; then only the inner black squares are used (the homography still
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
/* ==================== DRAWING ==================== */

/* ---------- stickers and lines ---------- */
// lw scales the line widths. showDots = false draws only the lines (used for the projector,
// where the real stickers are already on the wall, so drawn dots would cover them).
// look = how a lit shape looks (the wall window passes its own settings, see SHAPES.wall).
function drawRegistry(ctx, pos, r, lw = 1, showDots = true, look = SHAPES) {
    const byId = new Map(stickers.map(s => [s.id, s]));
    drawShape(ctx, pos, look);   // lit shape first, so the lines are drawn on top of it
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
    drawRegistry(wallCtx, n => [ox + n[0] * ww * s, oy + n[1] * wh * s], 5 * s, s, false, { ...SHAPES, ...SHAPES.wall });
}

/* ---------- shapes that light up ----------
   Now and then one closed shape in the line web lights up softly (see SHAPES in config.js).
   Shapes are triangles (3 stickers all connected to each other) and four-sided shapes
   (4 stickers in a ring, without a diagonal inside and without crossing sides). */
function findShapes(now) {
    // only lines that are fully grown, so a shape never lights up half-drawn
    const grown = lines.filter(l => now - (lineBorn.get(lineKey(l)) ?? 0) >= LINES.growMs);
    const adj = new Map(stickers.map(s => [s.id, new Set()]));
    grown.forEach(([a, b]) => { adj.get(a)?.add(b); adj.get(b)?.add(a); });
    const at = new Map(stickers.map(s => [s.id, spc(s.n)]));
    const linked = (a, b) => adj.get(a).has(b);
    const shapes = [];
    for (const [a, nA] of adj) {
        for (const b of nA) {
            if (b <= a) continue;
            for (const c of adj.get(b)) {
                // triangle a-b-c (a < b < c, so every triangle is found once)
                if (c > b && linked(a, c)) shapes.push([a, b, c]);
            }
        }
        // four-sided a-b-c-d: a is the smallest id, b and d are neighbours of a (b < d), c is a shared neighbour of b and d
        const nb = [...nA].filter(x => x > a);
        for (let i = 0; i < nb.length; i++) for (let j = i + 1; j < nb.length; j++) {
            const b = Math.min(nb[i], nb[j]), d = Math.max(nb[i], nb[j]);
            if (linked(b, d)) continue;                      // diagonal b-d: that's two triangles, not one shape
            for (const c of adj.get(b)) {
                if (c <= a || c === d || !linked(d, c) || linked(a, c)) continue;   // diagonal a-c: same
                const P = [a, b, c, d].map(id => at.get(id));
                if (crosses(P[0], P[1], P[2], P[3]) || crosses(P[1], P[2], P[3], P[0])) continue;   // bow tie
                shapes.push([a, b, c, d]);
            }
        }
    }
    return shapes;
}
// true when segment p1-p2 crosses segment p3-p4
function crosses(p1, p2, p3, p4) {
    const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    return side(p1, p2, p3) * side(p1, p2, p4) < 0 && side(p3, p4, p1) * side(p3, p4, p2) < 0;
}
let litShape = null;   // { ids: [...], t0 } = the shape that is lit right now
let nextShapeAt = 0;   // time at which the next shape may light up
const shapeGap = () => (SHAPES.minGapS + Math.random() * (SHAPES.maxGapS - SHAPES.minGapS)) * 1000;
// Called once per frame: ends the current shape when its time is up, and starts a new one when it's time.
function updateShapes(now) {
    if (litShape && (now - litShape.t0 > SHAPES.showMs || !litShape.ids.every(id => stickers.some(s => s.id === id)))) {
        litShape = null; nextShapeAt = now + shapeGap();
    }
    if (litShape || now < nextShapeAt) return;
    const shapes = findShapes(now);
    if (!shapes.length) { nextShapeAt = now + 1000; return; }   // nothing closed yet: look again in a second
    litShape = { ids: shapes[Math.floor(Math.random() * shapes.length)], t0: now };
}
// Draws the lit shape: only its inside lights up, fading in and out (sine curve). The lines stay as they are.
// The light is an inner glow: bright along the edges, fading softly towards the middle, on top of a faint fill.
// Everything is clipped to the shape, so no light spills outside it.
// look = { glow, glowSize, fill, colour }: SHAPES for the screen views, SHAPES + SHAPES.wall for the wall window.
function drawShape(ctx, pos, look) {
    if (!litShape) return;
    const byId = new Map(stickers.map(s => [s.id, s]));
    if (!litShape.ids.every(id => byId.has(id))) return;
    const k = Math.sin(Math.PI * Math.min(1, (performance.now() - litShape.t0) / SHAPES.showMs));
    if (k <= 0) return;
    const P = litShape.ids.map(id => pos(byId.get(id).n));
    const [r, g, b] = hexToRgb(look.colour);
    // size of the glow: a part of the distance from the shape's middle to its nearest edge
    const cx = P.reduce((t, p) => t + p[0], 0) / P.length, cy = P.reduce((t, p) => t + p[1], 0) / P.length;
    const inner = Math.min(...P.map((p, i) => distToSegment([cx, cy], p, P[(i + 1) % P.length])));
    const reach = Math.max(2, inner * look.glowSize);
    const outline = () => { ctx.beginPath(); P.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); };
    ctx.save();
    outline(); ctx.clip();
    ctx.globalCompositeOperation = 'lighter';   // add light, like a projector does
    // 1. faint fill, a bit brighter in the middle
    if (look.fill > 0) {
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, inner * 2);
        grad.addColorStop(0, `rgba(${r},${g},${b},${look.fill * k})`);
        grad.addColorStop(1, `rgba(${r},${g},${b},${look.fill * k * .4})`);
        ctx.fillStyle = grad; outline(); ctx.fill();
    }
    // 2. inner glow: many thin layers along the edges, from wide and faint to narrow. They add up to a smooth
    //    gradient that is brightest at the edge (the clip keeps only the inside half). Unlike a canvas shadow blur,
    //    this looks the same on a small screen view and on a large projector window.
    const layers = 12;
    ctx.strokeStyle = `rgba(${r},${g},${b},${look.glow * k / layers * 2.2})`; ctx.lineJoin = 'round';
    for (let i = layers; i > 0; i--) { ctx.lineWidth = 2 * reach * (i / layers) ** 1.6; outline(); ctx.stroke(); }
    ctx.restore();
}
// shortest distance from point p to the segment a-b
function distToSegment(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
