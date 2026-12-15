/* drawing.js: drawing the stickers, lines and shapes, on the screen views and in the wall window.
   (Recognising the stickers is in recognition.js, everything for the calibration in calibration.js.)
   Loaded before main.js (see tunnel.html). It only defines functions and settings: they use the
   shared state from main.js (stickers, lines, RW, RH, the canvases, ...) and H from calibration.js when they are called,
   so nothing here runs on its own. main.js calls them from frame() and from the buttons. */

/* ---------- stickers and lines ---------- */
// When each sticker was placed (id -> time), so a new sticker can light up. Set by addSticker() in main.js;
// an entry is deleted as soon as its glow is over (or its sticker is gone).
const stickerBorn = new Map();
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
    // a dark edge (twice as wide) under the white line, so the line stays visible on a light background
    ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 2 * LINES.width * lw; ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = LINES.width * lw; ctx.stroke();
    // a soft white glow that swells and fades around a new sticker (also in the wall window: there it lights
    // up the real sticker on the wall). Drawn before the dots, so a dot stays on top of its own glow.
    stickerBorn.forEach((t0, id) => {
        const s = byId.get(id), t = (now - t0) / LINES.pulseMs;
        if (!s || t >= 1) { stickerBorn.delete(id); return; }   // glow over, or sticker removed
        const p = pos(s.n), R = (r + 26 * lw) * (.5 + .5 * Math.sin(Math.min(1, t * 2) * Math.PI / 2));   // grows in the first half
        const k = t < .25 ? t / .25 : 1 - (t - .25) / .75;   // brightness: quick in, slow out
        const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], R);
        g.addColorStop(0, `rgba(255,255,255,${.75 * k})`); g.addColorStop(.45, `rgba(255,255,255,${.3 * k})`); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p[0], p[1], R, 0, 7); ctx.fill();
    });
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
