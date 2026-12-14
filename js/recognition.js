/* recognition.js: recognising the sticker dots in the camera image.
   - which colours to look for (PALETTE: config.js first, then the Supabase dot_counts table via database.js),
     with one checkbox and one counter per colour in the controls
   - detect(): finds round blobs of those colours
   Loaded before main.js (see tunnel.html). It only defines functions and settings: they use the shared state
   in main.js (the canvases, stickers, the status line) when they are called. main.js calls setPalette(COLOURS)
   once at start and detect() every frame. */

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
