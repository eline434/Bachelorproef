/* counts.js: the counting system. Two numbers per colour, plus a total:
   - wall:    PHYSICAL stickers, the dots the camera sees on the wall right now (in the straight-on view).
              Every detected dot counts, also one that is still being held (a yellow ring), because it is
              already on the wall. The number is smoothed (see COUNTS in config.js), so a flickering frame
              or a person walking past the wall does not make it jump.
   - circles: DIGITAL circles, the confirmed stickers in the registry (drawn on the screen, saved in Supabase).
   When the two numbers of a colour differ, its counter gets an orange border: a dot is still being held,
   a dot was taken off the wall, or something is hiding a dot from the camera.
   Loaded before main.js (see tunnel.html). It only defines functions and its own state: main.js calls
   countWall() every frame and updateCounts() whenever the registry changes; recognition.js calls
   buildCountChips() whenever the colour list changes. */

/* ---------- counter chips ----------
   One chip per colour and one for the total. Each chip has a <b class="wall"> and a <b class="circles">;
   updateCounts() only changes their text. */
function buildCountChips() {
    const counts = $('counts'); counts.replaceChildren();
    const chip = (key, name, hex) => {
        const el = document.createElement('span'); el.className = 'count'; el.dataset.key = key;
        if (hex) { const sw = document.createElement('i'); sw.className = 'sw'; sw.style.background = hex; el.append(sw); }
        const wall = document.createElement('b'); wall.className = 'wall'; wall.textContent = '–';
        const circles = document.createElement('b'); circles.className = 'circles'; circles.textContent = '0';
        el.append(name + ' ', wall, ' on wall · ', circles, ' circles');
        counts.append(el);
    };
    PALETTE.forEach(c => chip(c.name, label(c.name), c.hex));
    chip('total', 'Total', null);
    counts.lastChild.classList.add('total');
    updateCounts();
}

/* ---------- digital circles ----------
   Only confirmed stickers are counted, not candidates. */
const countPerColour = () => {
    const n = Object.fromEntries(PALETTE.map(c => [c.name, 0]));
    stickers.forEach(s => n[s.colour] = (n[s.colour] || 0) + 1);
    return n;
};

/* ---------- physical stickers on the wall ----------
   Every frame, countWall() counts the detected dots per colour and remembers that count for
   COUNTS.windowS seconds. The number shown is the MEDIAN of those counts: the value that is in the
   middle when you sort them. One bad frame (a dot missed, or a speck seen as a dot) can't change it,
   only a change that lasts more than half the window does. */
let wallHistory = [];   // [{ t: time in ms, n: { colourName: count } }] for the last COUNTS.windowS seconds
let wallCounts = null;  // smoothed count per colour (+ total); null while not calibrated (nothing is detected then)

const median = list => { const s = [...list].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

// found = the dots detected this frame ([x, y, radius, colourName]), or null when not calibrated
function countWall(found, now) {
    if (!found) {
        if (wallCounts) { wallHistory = []; wallCounts = null; updateCounts(); }
        return;
    }
    const n = {};
    found.forEach(d => n[d[3]] = (n[d[3]] || 0) + 1);
    wallHistory.push({ t: now, n });
    while (now - wallHistory[0].t > COUNTS.windowS * 1000) wallHistory.shift();

    const next = { total: 0 };
    PALETTE.forEach(c => { next[c.name] = median(wallHistory.map(h => h.n[c.name] || 0)); next.total += next[c.name]; });
    // only touch the page when a number really changed, not 60 times a second
    if (!wallCounts || PALETTE.some(c => next[c.name] !== wallCounts[c.name]) || next.total !== wallCounts.total) {
        wallCounts = next; updateCounts();
    }
}

/* ---------- show both numbers ---------- */
function updateCounts() {
    const circles = countPerColour(); circles.total = stickers.length;
    $('counts').querySelectorAll('.count[data-key]').forEach(el => {
        const key = el.dataset.key;
        const wall = wallCounts ? wallCounts[key] || 0 : null, digital = circles[key] || 0;
        el.querySelector('.wall').textContent = wall === null ? '–' : wall;
        el.querySelector('.circles').textContent = digital;
        el.classList.toggle('mismatch', wall !== null && wall !== digital);
    });
}
