/* drawing.js: recognising the stickers in the camera image, and drawing the stickers, lines and shapes.
   (Everything for the calibration, including the chessboard, is in calibration.js.)
   Loaded before main.js (see tunnel.html). It only defines functions and settings: they use the
   shared state from main.js (stickers, lines, RW, RH, the canvases, ...) and H from calibration.js when they are called,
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
