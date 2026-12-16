/* learning.js: learning what each sticker colour really looks like on the camera.
   Loaded before main.js (see tunnel.html). It only defines functions and its own state: main.js calls
   loadLearned() once at start, learnStep() every frame (right after rectify, before anything is drawn on
   the straight-on view), drawLearning() to draw the rings, and wires learnClick() and forgetLearned().
   recognition.js uses LEARNED, learnedLimit() and learnDist() in detect(), and builds the Learn buttons. */

/* ---------- learned colours ----------
   The real printed stickers never look like their hex code on the webcam (print, light, white balance),
   and the database holds the LED hexes, not the printed ones. So each colour can be LEARNED from the camera:
   press "Learn" next to the colour, CLICK a few stickers of that colour in the straight-on view (each one is
   measured over LEARN.frames frames, cyan ring = measuring, green ring = done), then press "Done". The colour
   becomes the average of those stickers. Several stickers spread over the wall give a much better value than
   one: a single sticker in a corner or in a reflection can be off by several degrees, and for close colours
   such as yellow and green that decides everything.
   Colours are measured in Lab: a = green (-) ↔ red (+), b = blue (-) ↔ yellow (+). The angle of (a, b) is
   the hue, its length the strength (how colourful). Brightness (L) is left out, so shadows matter less.
   Every learned colour is used straight away, even when the others are not learned yet. A learned colour is
   matched on hue (fully) and strength (half); a colour that is not learned yet on hue only, against its hex.
   While learning, no new stickers are confirmed and none are removed. Saved in this browser (localStorage):
   learn again when the camera, the light or the wall changes. */
const LEARN_KEY = 'tunnel_learned_colours';
let LEARNED = {};      // colour name -> { a, b, n }: the learned colour and how many stickers it was learned from
let learning = null;   // { name, done: [{ x, y, a, b }], at: [x, y] | null, samples: [] } while a colour is being learned

// Reads the learned colours saved in this browser. Called once by main.js at start.
function loadLearned() {
    try { LEARNED = JSON.parse(localStorage.getItem(LEARN_KEY) || '{}'); } catch (e) { LEARNED = {}; }
}
function saveLearned() {
    try { localStorage.setItem(LEARN_KEY, JSON.stringify(LEARNED)); } catch (e) { /* private mode: only kept until reload */ }
}

/* ---------- colour maths: RGB → Lab (a, b) ----------
   The camera gives sRGB (0..255, with a gamma curve). Lab needs linear light first; that curve is the same
   for every pixel, so it is calculated once for all 256 values (LIN). */
const LIN = Array.from({ length: 256 }, (_, v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
const labF = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
// returns [a, b] of one pixel
function rgbToAb(r, g, b) {
    r = LIN[r]; g = LIN[g]; b = LIN[b];
    const fx = labF((r * .4124 + g * .3576 + b * .1805) / .95047);
    const fy = labF(r * .2126 + g * .7152 + b * .0722);
    const fz = labF((r * .0193 + g * .1192 + b * .9505) / 1.08883);
    return [500 * (fx - fy), 200 * (fy - fz)];
}
// Difference between a pixel/sticker (a, b) and a learned colour L: a hue difference counts fully,
// a strength difference only half (the same sticker looks paler in a dark corner than in the light).
function learnDist(a, b, L) {
    const C = Math.hypot(a, b), CL = Math.hypot(L.a, L.b), dC = C - CL;
    const dH2 = Math.max(0, (a - L.a) ** 2 + (b - L.b) ** 2 - dC * dC);   // the part that is a change of hue
    return Math.sqrt(dH2 + .25 * dC * dC);
}
// How far a colour may be from learned colour L: at least LEARN.minLimit, more for strong colours.
// A fixed big limit is far too loose for pale colours (strength ~15): any bluish smudge would become "blue".
const learnLimit = L => Math.max(LEARN.minLimit, LEARN.strengthPart * Math.hypot(L.a, L.b));
// ...but a colour with no other learned colour nearby may accept more: half the distance to its nearest
// learned neighbour, up to LEARN.maxRoom. A pale colour on its own has lots of room; yellow and green,
// close together, keep their tight limit. The nearest colour always wins anyway.
function learnedLimit(name) {
    const L = LEARNED[name]; let room = Infinity;
    Object.entries(LEARNED).forEach(([k, o]) => { if (k !== name && !disabledColours.has(k)) room = Math.min(room, Math.hypot(o.a - L.a, o.b - L.b)); });
    return Math.max(learnLimit(L), Math.min(room / 2, LEARN.maxRoom));
}

/* ---------- learning: buttons and clicks ---------- */
function startLearning(name) {
    learning = { name, done: [], at: null, samples: [] };
    cands = [];   // nothing half-checked may turn into a sticker with the old colour settings
    updateLearnButtons();
}
// Click in the straight-on view: measure the sticker under the mouse. The canvas is shown smaller or larger
// than its real size on the page, so the mouse position is scaled to canvas pixels (= wall pixels).
function learnClick(e) {
    if (!learning || !H) return;
    const bb = rect.getBoundingClientRect();
    learning.at = [(e.clientX - bb.left) * rect.width / bb.width, (e.clientY - bb.top) * rect.height / bb.height];
    learning.samples = [];
}
// Called every frame while learning, right after rectify() (so the straight-on view has no drawings on it yet).
// Around the click, the most colourful pixels are the sticker (the wall around it is white or grey):
// every pixel at least half as colourful as the strongest one. That leaves out the wall and most of the
// blurry edge, however big the sticker is. Their average (a, b) is one sample; after LEARN.frames samples
// the sticker is done.
function learnStep() {
    if (!learning || !learning.at || !H) return;
    const R = LEARN.clickRadius, x0 = Math.max(0, Math.round(learning.at[0] - R)), y0 = Math.max(0, Math.round(learning.at[1] - R));
    const w = Math.min(RW, x0 + 2 * R + 1) - x0, h = Math.min(RH, y0 + 2 * R + 1) - y0;
    if (w <= 0 || h <= 0) { learning.at = null; return; }
    const px = rctx.getImageData(x0, y0, w, h).data, all = [];
    for (let i = 0; i < w * h; i++) {
        const [a, b] = rgbToAb(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
        all.push({ a, b, C: Math.hypot(a, b), x: x0 + i % w, y: y0 + ((i / w) | 0) });
    }
    const strongest = Math.max(...all.map(p => p.C));
    const top = all.filter(p => p.C >= Math.max(LEARN.minChroma, strongest / 2));
    if (top.length < 3) {   // nothing colourful under the click
        $('status').textContent = 'No coloured sticker under the click: click right on a sticker.'; noteUntil = performance.now() + 2500;
        learning.at = null; return;
    }
    const avg = k => top.reduce((t, p) => t + p[k], 0) / top.length;
    if (!learning.samples.length) learning.at = [avg('x'), avg('y')];   // snap the ring onto the sticker
    learning.samples.push([avg('a'), avg('b')]);
    if (learning.samples.length >= LEARN.frames) {
        const n = learning.samples.length;
        learning.done.push({ x: learning.at[0], y: learning.at[1],
            a: learning.samples.reduce((t, s) => t + s[0], 0) / n, b: learning.samples.reduce((t, s) => t + s[1], 0) / n });
        learning.at = null; learning.samples = [];
        updateLearnButtons();
    }
}
// "Done": the learned colour becomes the average of all measured stickers.
function finishLearning() {
    const { name, done } = learning; learning = null;
    if (done.length) {
        LEARNED[name] = { a: done.reduce((t, d) => t + d.a, 0) / done.length, b: done.reduce((t, d) => t + d.b, 0) / done.length, n: done.length };
        saveLearned();
        $('status').textContent = `${label(name)} learned from ${done.length} sticker${done.length > 1 ? 's' : ''}.`;
    } else $('status').textContent = `Learning ${label(name)} cancelled: no sticker was measured.`;
    noteUntil = performance.now() + 4000;
    buildColourControls();   // shows the ✓ next to learned colours
}
function forgetLearned() {
    LEARNED = {}; learning = null; saveLearned();
    buildColourControls();
    $('status').textContent = 'Learned colours forgotten: every colour is matched on the hue of its hex again.';
    noteUntil = performance.now() + 4000;
}
// The text of each Learn button: "Learn", "Done (2)" while learning it, disabled while another one learns.
function updateLearnButtons() {
    document.querySelectorAll('button.learn').forEach(btn => {
        const name = btn.dataset.colour, busy = learning && learning.name === name;
        btn.textContent = busy ? `Done (${learning.done.length})` : LEARNED[name] ? 'Learn again' : 'Learn';
        btn.disabled = !!learning && !busy;
        btn.classList.toggle('busy', !!busy);
    });
}
// status line text while learning (shown by frame() in main.js)
const learnStatus = () => `Learning ${label(learning.name)}: click stickers of this colour in the straight-on view `
    + `(${learning.done.length} measured${learning.at ? ', measuring…' : ''}), then press Done.`;

/* ---------- following the light ----------
   Every confirmed sticker pulls its learned colour LEARN.follow of the way towards what the camera sees now,
   so the learned colours follow slow changes in the light (fewer trips to the Learn button). 0 = off.
   Called by track() in main.js with the average (a, b) of the new sticker. */
function followLearned(name, a, b) {
    const L = LEARNED[name];
    if (!L || !LEARN.follow || !Number.isFinite(a) || !Number.isFinite(b)) return;
    L.a += (a - L.a) * LEARN.follow; L.b += (b - L.b) * LEARN.follow;
    saveLearned();
}

/* ---------- rings ----------
   cyan = the sticker being measured (the ring fills up), green = stickers already measured for this colour */
function drawLearning(ctx) {
    if (!learning) return;
    // the rings are as big as the area that is measured (LEARN.clickRadius), so you see what is looked at
    const R = LEARN.clickRadius;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#2ecc40';
    learning.done.forEach(d => { ctx.beginPath(); ctx.arc(d.x, d.y, R, 0, 2 * Math.PI); ctx.stroke(); });
    if (learning.at) {
        const k = learning.samples.length / LEARN.frames;
        ctx.strokeStyle = '#00e5ff';
        ctx.beginPath(); ctx.arc(learning.at[0], learning.at[1], R, -Math.PI / 2, -Math.PI / 2 + Math.max(.05, k) * 2 * Math.PI); ctx.stroke();
    }
}
