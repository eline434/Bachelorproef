/* lines.js: which stickers are connected by a line (see LINES in config.js).
   Loaded before main.js (see tunnel.html). It only defines functions: they use the stickers and lines
   in main.js when they are called. main.js calls setLines(calculateConnections()) whenever a sticker
   is added or the wall size changes; drawing.js uses lineBorn, lineGone and lineKey to let new lines grow in
   and old lines shrink away. */

/* ---------- lines between stickers ----------
   Recalculated for ALL stickers every time one is added (not per frame).
   1. make every possible pair of stickers and sort them from short to long
   2. walk through the pairs: connect a pair when both stickers still have room (< LINES.max)
      and at least one of them still needs more lines (< LINES.min)
   3. never two separate webs: if the stickers still fall apart into groups that no line connects (for
      example two clusters far apart on the wall), walk through the pairs again and connect every pair whose
      stickers are in different groups, until there is one group. Pairs with room come first; only when
      that is not possible may a sticker get one line more than LINES.max.
   Short connections are always chosen first, so the result is a tidy web of near neighbours, and the
   groups are always joined by their shortest possible line. */
function calculateConnections() {
    const pos = stickers.map(s => spc(s.n));   // wall pixels, so width and height count equally
    const pairs = [];
    for (let i = 0; i < stickers.length; i++)
        for (let j = i + 1; j < stickers.length; j++)
            pairs.push({ a: i, b: j, dist: Math.hypot(pos[i][0] - pos[j][0], pos[i][1] - pos[j][1]) });
    pairs.sort((p, q) => p.dist - q.dist);

    const lineCount = new Array(stickers.length).fill(0);
    const connections = [];
    // groups of stickers that are connected (directly or through other stickers): group[i] points to another
    // sticker of the same group; following the pointers ends at the group's "leader" (find).
    const group = stickers.map((_, i) => i);
    const find = i => group[i] === i ? i : (group[i] = find(group[i]));
    const connect = (a, b) => {
        connections.push([stickers[a].id, stickers[b].id]);   // stored as sticker ids
        lineCount[a]++;
        lineCount[b]++;
        group[find(a)] = find(b);   // the two groups are one group now
    };
    pairs.forEach(({ a, b }) => {
        const bothHaveRoom = lineCount[a] < LINES.max && lineCount[b] < LINES.max;
        const oneNeedsMore = lineCount[a] < LINES.min || lineCount[b] < LINES.min;
        if (bothHaveRoom && oneNeedsMore) connect(a, b);
    });
    // 3. join separate groups: first only with stickers that have room, then (if still needed) with any
    [true, false].forEach(needRoom => pairs.forEach(({ a, b }) => {
        if (find(a) === find(b)) return;   // already in the same group
        if (needRoom && (lineCount[a] >= LINES.max || lineCount[b] >= LINES.max)) return;
        connect(a, b);
    }));
    return connections;
}
// Sets the new lines and remembers when each line first appeared, so new lines can grow in.
// Lines that already existed keep their old time, so they don't animate again.
// A line that is no longer in the new set shrinks away (lineGone). Its sticker may already be removed by then,
// so the positions of both ends are remembered (lineEnds) while the line exists.
const lineBorn = new Map();   // "idA-idB" -> time the line appeared
const lineEnds = new Map();   // "idA-idB" -> [nA, nB], the positions of its two stickers
const lineGone = new Map();   // "idA-idB" -> { ends: [stay, go], len, t0 }: shrinks from go back to stay, from t0 on
const lineKey = ([a, b]) => a + '-' + b;
function setLines(newLines) {
    const now = performance.now(), keep = new Set(newLines.map(lineKey));
    const at = new Map(stickers.map(s => [s.id, s.n]));
    newLines.forEach(l => {
        const k = lineKey(l);
        if (!lineBorn.has(k)) lineBorn.set(k, now);
        lineEnds.set(k, [at.get(l[0]), at.get(l[1])]);
        lineGone.delete(k);   // back again before it had shrunk away
    });
    [...lineBorn.keys()].forEach(k => {
        if (keep.has(k)) return;
        const ends = lineEnds.get(k), [a, b] = k.split('-').map(Number);
        if (ends?.[0] && ends[1] && LINES.growMs > 0) {
            // shrink back to the sticker that is still there (the older one, A, if both are); a line that was
            // still growing starts shrinking from the length it had reached, so it doesn't jump
            const toA = at.has(a) || !at.has(b);
            const len = toA ? easeInOut(Math.min(1, (now - lineBorn.get(k)) / LINES.growMs)) : 1;
            lineGone.set(k, { ends: toA ? ends : [ends[1], ends[0]], len, t0: now });
        }
        lineBorn.delete(k); lineEnds.delete(k);
    });
    lines = newLines;
}
