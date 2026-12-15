/* drawing.js: drawing the stickers, lines and shapes, on the screen views and in the wall window.
   (Recognising the stickers is in recognition.js, everything for the calibration in calibration.js.)
   Loaded before main.js (see tunnel.html). It only defines functions and settings: they use the
   shared state from main.js (stickers, lines, RW, RH, the canvases, ...) and H from calibration.js when they are called,
   so nothing here runs on its own. main.js calls them from frame() and from the buttons. */

/* ---------- stickers and lines ---------- */
// When each sticker was placed (id -> time), so a new sticker can light up. Set by addSticker() in main.js;
// an entry is deleted as soon as its glow is over (or its sticker is gone).
const stickerBorn = new Map();
// soft start and soft stop: 0 → 1 for k from 0 to 1 (growing lines, and the sides of a lit shape)
const easeInOut = k => k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
// lw scales the line widths. showDots = false draws only the lines (used for the projector,
// where the real stickers are already on the wall, so drawn dots would cover them).
function drawRegistry(ctx, pos, r, lw = 1, showDots = true) {
    const byId = new Map(stickers.map(s => [s.id, s]));
    const now = performance.now();
    if (litShape) drawGlow(ctx, litShape, byId, pos, lw, now);   // lit shape first, so the lines are drawn on top of it
    // Every line grows from the older sticker (A) to the newer one (B) over LINES.growMs, with a soft start and
    // a soft stop. segs = the part of each line to draw [from, to]; tips = the growing end of each line that is
    // not finished yet [point, strength], strength 1 when it starts and 0 when the line is complete.
    const grow = LINES.growMs, segs = [], tips = [];
    lines.forEach(l => {
        const A = byId.get(l[0]), B = byId.get(l[1]); if (!A || !B) return;
        const t = grow > 0 ? Math.max(0, Math.min(1, (now - (lineBorn.get(lineKey(l)) ?? 0)) / grow)) : 1;
        if (t <= 0) return;
        const e = easeInOut(t), P = pos(A.n), Q = pos(B.n), T = [P[0] + (Q[0] - P[0]) * e, P[1] + (Q[1] - P[1]) * e];
        segs.push([P, T]); if (t < 1) tips.push([T, 1 - t]);
    });
    // Lines that went away do the same backwards: they shrink from the sticker that is gone (or the newer one)
    // back to the one that stays, with the same soft start/stop and light on the moving end.
    lineGone.forEach((g, k) => {
        const t = grow > 0 ? (now - g.t0) / grow : 1;
        if (t >= 1) { lineGone.delete(k); return; }   // fully gone
        const e = g.len * (1 - easeInOut(Math.max(0, t))), P = pos(g.ends[0]), Q = pos(g.ends[1]);
        const T = [P[0] + (Q[0] - P[0]) * e, P[1] + (Q[1] - P[1]) * e];
        segs.push([P, T]); tips.push([T, 1 - t]);
    });
    ctx.beginPath(); segs.forEach(([P, T]) => { ctx.moveTo(P[0], P[1]); ctx.lineTo(T[0], T[1]); });
    // a dark edge (twice as wide) under the white line, so the line stays visible on a light background
    ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 2 * LINES.width * lw; ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = LINES.width * lw; ctx.stroke();
    // a small soft light on the moving end of a line, fading as the line reaches its sticker (or disappears)
    tips.forEach(([T, k]) => {
        const R = 6 * LINES.width * lw, g = ctx.createRadialGradient(T[0], T[1], 0, T[0], T[1], R);
        g.addColorStop(0, `rgba(255,255,255,${.9 * k})`); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(T[0], T[1], R, 0, 7); ctx.fill();
    });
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
    drawRegistry(wallCtx, n => [ox + n[0] * ww * s, oy + n[1] * wh * s], 5 * s, s, false);
}

/* ---------- shapes that light up ----------
   Now and then one closed shape in the line web lights up (see SHAPES and GLOW in config.js).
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
    if (litShape && (now - litShape.t0 > GLOW.ms || !litShape.ids.every(id => stickers.some(s => s.id === id)))) {
        litShape = null; nextShapeAt = now + shapeGap();
    }
    if (litShape || now < nextShapeAt) return;
    const shapes = findShapes(now);
    if (!shapes.length) { nextShapeAt = now + 1000; return; }   // nothing closed yet: look again in a second
    litShape = { ids: shapes[Math.floor(Math.random() * shapes.length)], t0: now };
}
// Draws the lit shape gl = { ids, t0 } (see updateShapes) for GLOW.ms (see GLOW in config.js):
// first its sides are traced with a bright line, one after another, then a faint light fills the shape,
// and everything fades out. byId = stickers by id, pos = sticker → pixels on this canvas, lw = line scale.
function drawGlow(ctx, gl, byId, pos, lw, now) {
    const sts = gl.ids.map(id => byId.get(id)).filter(Boolean); if (sts.length < 3) return;
    const pts = sts.map(s => pos(s.n)), t = Math.max(0, Math.min(1, (now - gl.t0) / GLOW.ms));
    const A = GLOW.alpha;
    ctx.save();
    const n = pts.length, step = .55 / n, fade = t < .7 ? 1 : 1 - (t - .7) / .3;
    ctx.lineCap = 'round'; ctx.shadowColor = 'rgba(255,255,255,.9)'; ctx.shadowBlur = 8 * lw;
    for (let i = 0; i < n; i++) {   // each line grows from its first corner to the next, a little after the previous one
        const k = Math.max(0, Math.min(1, (t - i * step) / .25)); if (k <= 0) continue;
        const a = pts[i], b = pts[(i + 1) % n], e = easeInOut(k);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e);
        ctx.strokeStyle = `rgba(255,255,255,${.9 * fade})`; ctx.lineWidth = LINES.width * 1.8 * lw; ctx.stroke();
    }
    ctx.shadowBlur = 0;
    const fk = Math.sin(Math.max(0, (t - .5) / .5) * Math.PI);   // then a faint light inside
    if (fk > 0) {
        ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
        ctx.fillStyle = `rgba(255,255,255,${A * .45 * fk})`; ctx.fill();
    }
    ctx.restore();
}
