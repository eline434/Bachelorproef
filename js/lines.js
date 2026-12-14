/* lines.js: which stickers are connected by a line (see LINES in config.js).
   Loaded before main.js (see tunnel.html). It only defines functions: they use the stickers and lines
   in main.js when they are called. main.js calls setLines(calculateConnections()) whenever a sticker
   is added or the wall size changes; drawing.js uses lineBorn and lineKey to let new lines grow in. */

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
