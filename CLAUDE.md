# CLAUDE.md: how this project is organised

Read this first in every new conversation. It says where all code lives and how the parts work together.
It describes the code on the branch it is committed on, and nothing about other branches: when the code
changes on this branch, update this file in the same branch.
The user-facing documentation (installation, usage, settings) is in [README.md](README.md).

## What the project is

Bachelor thesis prototype ("Dot Tunnel"). A webcam films a white wall with coloured sticker dots.
The app:
1. **calibrates** the wall: a homography `H` maps the wall (seen straight-on) to the camera image;
2. **recognises** sticker dots in the straight-on view; a dot must stay still for a while before it
   becomes a confirmed **sticker** (so moving things, like people, are ignored);
3. connects stickers with **lines** and now and then lights up a closed **shape**;
4. projects the lines on the real wall through a second browser window (the **wall window**, on a projector);
5. saves every confirmed sticker in **Supabase**, so another project can listen to it.

No build step, no dependencies, no modules: plain HTML, CSS and JavaScript. Serve the folder from
`localhost` (e.g. `python3 -m http.server 8000`) and open `tunnel.html` (webcam needs localhost or HTTPS).

## Files

```
tunnel.html            the page: controls (buttons, sliders), #view and #rect canvases, script tags
css/style.css          layout and theme
js/config.js           settings people change: COLOURS, COLOUR_DEFAULTS, COLOUR_REFRESH_S, LEARN, CHESS, LINES, SHAPES, GLOW, COUNTS
js/supabase.local.js   Supabase url, publishable key, login (NOT in git, see .gitignore)
js/supabase.example.js template for supabase.local.js
js/recognition.js      which colours to look for (PALETTE, colour checkboxes + Learn buttons) and detect(): finding the dots
js/learning.js         learning colours from the camera: click stickers, Lab (a, b) average, localStorage, rings
js/drawing.js          drawing: stickers + lines (drawRegistry), wall window, shapes that light up (drawGlow: sides traced, then a faint fill)
js/calibration.js      everything for the calibration: homography maths, H, rectify(), chessboard, 4 corner clicks
js/database.js         every connection with Supabase: login, save/delete stickers, load colours
js/lines.js            which stickers get a line (calculateConnections, setLines); always one connected web
js/counts.js           counting: physical stickers on the wall vs digital circles, per colour (counter chips)
js/removing.js         removing circles whose real sticker was taken off (checkGone, red rings)
js/main.js             shared state, coordinate helpers, tracking, frame loop, button wiring, webcam
supabase/schema.sql    dots table, security rules (only the owner may write), realtime
supabase/dot_counts.sql colours table (color, hex, category, count) + trigger that keeps count up to date
```

### How the scripts work together (important)

- They are **classic scripts** sharing **one global scope**: a `const`, `let` or `function` at the top
  level of one file is visible in all the others. There are no imports or exports.
- Load order in `tunnel.html`: `config.js` → `supabase.local.js` → `recognition.js` → `learning.js` → `drawing.js` →
  `calibration.js` → `database.js` → `lines.js` → `counts.js` → `removing.js` → `main.js`.
- **Every file except main.js only defines things** (functions, settings, its own state). Its functions use
  state from other files only *when called*, so the load order between them does not matter.
- **main.js is loaded last and is the only file that runs things**: it creates the shared state, calls
  `loadLearned()`, `setPalette(COLOURS)` and `startDatabase()` at load, wires the buttons, and starts `frame()` when the
  webcam starts. Something new that must run at page load: put it in a function in its own file and call
  it from main.js (like `startDatabase()`), never as loose top-level code in another file.
- When moving code between files: keep it verbatim, update the header comment of each file, the script
  tags in `tunnel.html`, and the file tree + module table in `README.md`.

### Where the state lives

| State | File | Meaning |
|---|---|---|
| `video`, `view`/`vctx` (camera canvas), `rect`/`rctx` (straight-on canvas), `det`/`dctx` (small work canvas, used by `detect` and `findChess`), `full`/`fctx` | main.js | DOM and canvases |
| `stickers`, `lines`, `cands`, `dots`, `nextId` | main.js | the registry (see Data below) |
| `suspects` | removing.js | circles whose real dot seems gone (red ring), see `checkGone` |
| `VW`, `VH` | main.js | camera image size (from the video, set by `sync()`) |
| `RW`, `RH` | main.js | straight-on wall size in pixels: `RW` = 480, `RH` = 480 / "Wall width / height" field (set by `sync()`) |
| `noteUntil` | main.js | status line keeps a message until this time |
| `H`, `Hinv`, `calPts`, `calibrating`, `chessOn` and the other `chess*` | calibration.js | calibration |
| `PALETTE`, `PAL_BY_NAME`, `disabledColours` | recognition.js | colours to recognise |
| `LEARNED`, `learning` | learning.js | learned colours (name → `{ a, b, n }`, saved in localStorage `tunnel_learned_colours`); the colour being learned right now (null otherwise) |
| `wallWin`, `wallCtx`, `litShape`, `nextShapeAt` | drawing.js | wall window, lit shape |
| `stickerBorn` | drawing.js | when each new sticker was placed (set in `addSticker`), for its light-up glow (`LINES.pulseMs`); deleted when the glow is over |
| `lineBorn`, `lineEnds`, `lineGone` | lines.js | when each line appeared (grow-in animation); where its two stickers are; lines that went away and are shrinking (deleted in `drawRegistry` when done) |
| `wallHistory`, `wallCounts` | counts.js | recent per-colour dot counts and their median (physical stickers on the wall; null when not calibrated) |
| `DB`, `DB_KEY`, `session`, `SESSION_ID`, `paletteJson` | database.js | Supabase connection |

## One frame (`frame()` in main.js)

```
sync()                                   VW/VH from the video, RH from the aspect field
draw video into #view
if calibrated (H):
    rectify()            calibration.js  camera → straight-on wall into #rect (RW x RH)
    learnStep()          learning.js     while learning: measures the clicked sticker (before anything is drawn)
    dots = detect(rect)  recognition.js  round blobs in the palette colours, in wall pixels
    countWall(dots)      counts.js       physical stickers on the wall (median over COUNTS.windowS)
    if learning:         cands = [], pauseGone(now): no stickers added or removed while learning
    else:
      track(now)         main.js         dots that stay still for "Hold still" become stickers → addSticker(),
                                         then followLearned() (learning.js) nudges a learned colour
      checkGone(now)     removing.js     fewer dots than circles of a colour → longest-unseen circles are suspects;
                                         unseen for COUNTS.goneS → removeStickers() (not if > COUNTS.maxGone)
else:
    dots = detect(video) only while clicking 4 corners (clicks snap to dots)
    stepChess(now)       calibration.js  tries to find the chessboard while it is shown
    pauseGone(now)       removing.js     keeps every circle fresh, so nothing is removed while not calibrated
updateShapes(now)        drawing.js      picks/ends the lit shape
drawRegistry(...)        drawing.js      stickers + lines + glow of new stickers on #view and #rect
drawCalibration(vctx)    calibration.js  corner clicks, found squares, wall outline
drawSuspects(rctx)       removing.js     red rings around circles whose dot seems gone
drawLearning(rctx)       learning.js     cyan ring (measuring) and green rings (measured) while learning
drawWallWindow()         drawing.js      projector window: the chessboard, or only the lines (no dots)
status line              learnStatus() (learning.js) while learning
```

`addSticker()` (main.js) → `setLines(calculateConnections())` (lines.js) → `updateCounts()` (counts.js)
→ `saveSticker()` (database.js).
`removeStickers()` (removing.js) → `setLines(calculateConnections())` → `updateCounts()` → `deleteSticker()` (database.js).

## Data

- **dot** (from `detect`, every frame): `[x, y, radius, colourName, a, b]` in pixels of the searched image;
  `a`, `b` = average Lab colour of the blob, only for learned colours (`null` otherwise).
- **candidate** (`cands`): a dot being watched until it has stood still for the hold time.
- **sticker**: `{ id, n: [x, y], colour, lastSeen }` (`lastSeen` = last frame a dot of its colour was on its spot). `n` is **normalised wall coordinates 0..1** when calibrated
  (camera 0..1 otherwise). Convert with `spc(n)` (→ wall pixels), `toPx(n)` (→ camera pixels),
  `fromPx(p)` (camera pixels → n). `setH()` keeps stickers in place when the calibration changes.
- **line**: `[idA, idB]`, two sticker ids. `lineKey(l)` = `"idA-idB"`.
- **colour**: `{ name, hex, category, tolerance, minBright, hue, grey }`. Stickers refer to colours by
  **name**. The list comes from `COLOURS` in config.js first, then from the Supabase `dot_counts` table
  (`loadColours`, every `COLOUR_REFRESH_S` s), which **replaces** it; config.js only adds detection settings
  by name.
- **Detection per pixel** (`detect`): a **learned** colour (`LEARNED[name]`) is matched in Lab (a, b) with
  `learnDist` (hue difference fully, strength difference half) within `learnedLimit(name)`, and the pixel must
  be at least half as colourful as the colour (so the white wall never matches). Learned colours go first;
  if none matches, the **not learned** colours are matched on the hue of their hex (`tolerance`, `minBright`,
  "Colour strength" slider). In both cases the nearest colour wins. A grey hex can be detected once learned.

## Calibration

- `H` maps wall pixels (`RW` x `RH`) → camera pixels; `Hinv` the other way. `findHomography` is a normalised
  DLT (least squares) in calibration.js.
- **Chessboard**: `startChess` opens the wall window with a `CHESS.cols x CHESS.rows` board (odd sizes, so all
  four corners are white). While it is shown, `drawWallWindow` copies the window's width/height into the
  aspect field, so `RH` matches the projector. `stepChess` → `findChess` (adaptive threshold → square blobs →
  `walkGrid`) → `finishChess` → `setH`.
- **4 corners**: `startCorners`, then 4 clicks in #view (`cornerClick`); the user types the wall's
  width/height in the aspect field (`aspectChanged` recalculates H).

## Database (Supabase)

- `dots`: one row per confirmed sticker (`session_id`, `sticker_id`, `color`, `x`, `y` in wall 0..1).
  Everyone may read; only the owner's logged-in user may insert/delete (RLS, see schema.sql).
  A removed sticker's row is deleted by `session_id` + `sticker_id` (`deleteSticker`).
  "Clear stickers and lines" deletes only the rows of this session (`?session_id=eq.SESSION_ID`).
  Closing or reloading the page does the same (`deleteSessionOnClose` on `pagehide`, a `keepalive` fetch with the
  token already in `session`; `startDatabase` refreshes that token every 5 minutes). Not guaranteed on a crash.
- `dot_counts`: one row per colour (`color`, `hex`, `category`, `count`). The app only reads it; a trigger
  changes `count` on every insert/delete in `dots`. `dots.color` is a foreign key to `dot_counts.color`.
- The live table holds the colours the user actually uses; the inserts in dot_counts.sql are outdated
  examples and are only added when missing. Check the live table before assuming which colours exist.
- The app logs in with email + password from supabase.local.js. Never commit that file, never put a
  `sb_secret_…` key in the page (database.js refuses one).

## Conventions

- Code, comments and UI text in **English**. Comments explain *why* and *how*, in plain words: the user is a
  student and reads them to understand the code. Each section starts with a `/* ---------- name ---------- */`
  header comment.
- Settings people may want to change go in `config.js`, with a comment explaining each value.
- Git: `main` always works; new work on `feature/<name>`, `fix/<name>` or `docs/<name>`;
  Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `style:`, `chore:`);
  merge into `main` with `--no-ff`. Only commit, push or merge when the user asks.
- There are no tests and no build. To check a change: `node --check js/<file>.js`, and load the scripts in
  order in Node with stubbed DOM to catch load-order errors. Real verification needs a browser, webcam and
  projector: say clearly when something was not tested that way.
