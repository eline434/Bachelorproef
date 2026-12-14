/* removing.js: removing circles whose real sticker was taken off the wall.
   It compares the two counts from counts.js ("on wall" and "circles") and the dots detected this frame.
   Loaded before main.js (see tunnel.html). It only defines functions and its own state (suspects):
   main.js calls checkGone() every frame while calibrated, pauseGone() while not calibrated, and
   drawSuspects() to draw the red rings. */

/* ---------- stickers whose dot is gone ----------
   Normally "on wall" and "circles" match (counts.js). When the wall shows FEWER dots of a colour than there
   are circles of that colour, a real sticker was probably taken off the wall. Then:
   1. every circle remembers when the camera last saw a dot of its colour on its spot (lastSeen);
   2. if purple is 1 short, the purple circle that has been unseen the longest is a SUSPECT
      (2 short = the 2 longest unseen, and so on). Suspects get a red ring that runs out;
   3. a suspect that stays unseen for COUNTS.goneS seconds is removed: from the screen, the lines
      are recalculated, and its row is deleted from the database.
   Safety: when more than COUNTS.maxGone circles are suspects at the same time, something is probably
   standing in front of the wall (a person), so nothing is removed. A circle that was removed by mistake
   comes back by itself: its dot is still there, so it becomes a candidate and then a sticker again. */
let suspects = [];   // circles whose dot seems to be gone (drawn with a red ring)
function checkGone(now) {
    const tol = 0.015 * RW * 1.6;   // same distance as track() uses for "already a sticker"
    stickers.forEach(s => {
        const p = spc(s.n);
        if (dots.some(d => d[3] === s.colour && Math.hypot(d[0] - p[0], d[1] - p[1]) < tol)) s.lastSeen = now;
    });
    suspects = [];
    if (!wallCounts) return;   // the wall count needs a moment after calibrating
    const circles = countPerColour();
    Object.keys(circles).forEach(colour => {
        const short = circles[colour] - (wallCounts[colour] || 0);   // how many dots of this colour are missing
        if (short <= 0) return;
        suspects.push(...stickers
            .filter(s => s.colour === colour && now - s.lastSeen > COUNTS.windowS * 1000)
            .sort((a, b) => a.lastSeen - b.lastSeen)   // longest unseen first
            .slice(0, short));
    });
    if (suspects.length > COUNTS.maxGone) { suspects = []; return; }   // probably someone in front of the wall
    const gone = suspects.filter(s => now - s.lastSeen > COUNTS.goneS * 1000);
    if (gone.length) removeStickers(gone);
}
function removeStickers(gone) {
    stickers = stickers.filter(s => !gone.includes(s));
    suspects = suspects.filter(s => !gone.includes(s));
    setLines(calculateConnections());
    updateCounts();
    gone.forEach(deleteSticker);   // database.js
    $('status').textContent = `Removed ${gone.map(s => label(s.colour) + ' #' + s.id).join(', ')}: the dot is gone from the wall.`;
    noteUntil = performance.now() + 4000;
}

// Not calibrated: nothing is detected, so no dot can be "seen". Keep every circle fresh, so none of them
// is removed right after calibrating again.
function pauseGone(now) {
    stickers.forEach(s => s.lastSeen = now);
    suspects = [];
}

// red rings: circles whose dot seems gone; the ring runs out until the circle is removed
function drawSuspects(ctx, now) {
    ctx.lineWidth = 2; ctx.strokeStyle = '#ff3b30';
    suspects.forEach(s => {
        const [x, y] = spc(s.n), left = 1 - Math.min(1, (now - s.lastSeen) / (COUNTS.goneS * 1000));
        ctx.beginPath(); ctx.arc(x, y, 11, -Math.PI / 2, -Math.PI / 2 + left * 2 * Math.PI); ctx.stroke();
    });
}
