# Dot Tunnel – Dot wall homography

Browser prototype for my bachelor thesis. A webcam films a wall with coloured sticker dots.
The app flattens the wall with a **homography** (wall seen straight-on), detects the stickers
(blue, pink, yellow), and connects them with lines. Anything that moves, such as
pupils or hands, is ignored because a dot has to stay still for a while before it counts as a sticker.

No build step, no dependencies: plain HTML, CSS and JavaScript.

## Installation

1. Clone the repository:
   ```bash
   git clone <repo-url>
   cd "dot tunnel"
   ```
2. Serve the folder from `localhost` (browsers only allow webcam access on `localhost` or HTTPS):
   ```bash
   # pick one
   python3 -m http.server 8000
   npx serve .
   ```
   VS Code's *Live Server* extension also works.
3. Open <http://localhost:8000/tunnel.html> in Chrome or Edge and allow camera access.
4. Optional: to save the stickers in a database, **make your own Supabase database** first. It is not
   included in the repository, and without it the app works but saves nothing. See
   [Database](#database-supabase-optional) below.

## Usage

1. **Start webcam.**
2. Calibrate the wall, using one of two methods:
   - **Calibrate with chessboard**: opens a wall window that shows a chessboard. Put it fullscreen
     on the projector (double-click). The app finds the board and calculates the homography automatically.
   - **Calibrate wall (4 corners)**: click the top-left, top-right, bottom-right and bottom-left
     corner dot in the camera view. Clicks snap to the nearest detected dot.
3. Optional but recommended: **learn the colours**. The printed stickers never look exactly like their
   hex code on the webcam. Press **Learn** next to a colour, click a few stickers of that colour in the
   straight-on view (cyan ring = measuring, green ring = done), spread over the wall, then press **Done**.
   A ✓ appears after the name. Learned colours are saved in this browser; learn again when the camera, the
   light or the wall changes. **Forget learned colours** goes back to the hex codes. While learning, no
   stickers are added or removed.
4. Place stickers on the wall. Once a dot has stayed still for the time set in *Hold still for (s)*,
   it becomes a permanent sticker. After every new sticker, the lines are recalculated
   (see *Lines* below).
5. Below the status line, a counter shows how many confirmed stickers there are per colour
   (blue, pink, yellow) and in total. Candidates that are still being checked are not counted.
6. **Copy** exports the stickers, lines and counts per colour as JSON (coordinates 0..1 in wall space).

The sliders set colour strength, minimum and maximum dot size, and hold time.
**Un-calibrate** and **Clear stickers and lines** reset the state.

## Database (Supabase, optional)

Every confirmed sticker is saved as **one row** in the Supabase table `dots`
(colour, position, time, session). Another project can subscribe to new rows with Supabase Realtime
and immediately knows the colour of each new dot.

The colours to recognise are in the table `dot_counts`: one row per colour with `color` (name),
`hex`, `category` and `count`. The app loads the colours from it at start and checks every
`COLOUR_REFRESH_S` seconds, so a new colour or a changed hex is picked up without touching the code.
The app never writes to `dot_counts`: a database trigger raises `count` for every new row in `dots`
(and lowers it when dots are deleted), so two dots at the same moment can't overwrite each other.

**Who may do what:** everyone (the website, publishable key) may only **read**. Only your own
Supabase user may **add and delete** dots; the tunnel app logs in as that user.
Colours are added and changed in the Supabase dashboard.

Setup: the repository does **not** contain a database or its login. Everyone who wants the stickers saved
makes their own (free) Supabase project once, with these steps, or uses the URL, key and login of an
existing project from its owner.
1. Make an account on [supabase.com](https://supabase.com) and create a **new project** (any name and
   region; remember the database password Supabase asks for, although the app doesn't need it).
2. Supabase → **Authentication → Users → Add user → Create new user**: email + password, auto-confirm on.
3. Supabase → **Authentication → Sign In / Providers**: switch off *Allow new users to sign up*.
4. Supabase → **Project Settings → Data API**: make sure the `public` schema is exposed.
5. Supabase → **SQL Editor**: paste [supabase/schema.sql](supabase/schema.sql), replace `YOUR-EMAIL`
   with the user's email, and run it. Then run [supabase/dot_counts.sql](supabase/dot_counts.sql).
6. Supabase → **Table Editor → dot_counts**: put in the colours of your own stickers, one row per colour
   (`color` = name, `hex`, `category`). dot_counts.sql only adds three example colours (blue, pink,
   yellow): change or delete them to match your stickers.
7. Copy `js/supabase.example.js` to `js/supabase.local.js` and fill in the project URL, the
   **publishable** key, and the user's email + password. This file is in `.gitignore`.
8. Reload the page. The status line briefly says *Logged in to the database.*

If `supabase.local.js` is missing or not filled in, the app works as before and saves nothing.
A `sb_secret_…` key is refused on purpose: secret keys bypass all security rules.

**Clear stickers and lines** also deletes the rows in `dots` of this session only (the dots saved since
this page was opened). Rows from other sessions stay.
**Closing or reloading the page** deletes the rows of that session too, so the table only holds the dots of
pages that are open. This can't work when the browser crashes or the internet is gone: those rows stay.

Listening from another project (supabase-js):
```js
supabase.channel('dots')
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dots' },
      ({ new: dot }) => console.log('new dot:', dot.color))
  .subscribe();
```

## Configuration

[js/config.js](js/config.js) holds the settings you are most likely to change:

| Setting | Meaning |
|---|---|
| `COLOURS` | Detection settings per colour name (tolerance, minBright), and the fallback colours when there's no database connection. The colours themselves come from the Supabase `dot_counts` table |
| `COLOUR_DEFAULTS` | Detection settings for a database colour that isn't in `COLOURS` |
| `COLOUR_REFRESH_S` | How often (seconds) the app checks the database for changed colours |
| `CHESS.cols` / `CHESS.rows` | Chessboard size in squares (keep both odd) |
| `LINES.min` / `LINES.max` | Minimum and maximum number of lines per sticker |
| `LINES.growMs` | Duration of the grow-in animation of a new line, and of the shrink animation of a line that goes away, in ms (0 = off) |
| `LINES.width` | Thickness of the lines (the dark edge around them is twice as wide) |
| `LINES.pulseMs` | How long a new sticker lights up (soft white glow, also on the projector), in ms (0 = off) |
| `LEARN` | Learning colours: frames measured per clicked sticker, search radius around the click, how far a sticker may be from its learned colour (`minLimit`, `strengthPart`, `maxRoom`), and `follow` (how strongly a learned colour follows the light, 0 = off) |
| `SHAPES` | How often a shape lights up (`minGapS`–`maxGapS` seconds apart) |
| `GLOW` | How a shape lights up: brightness of the light inside (`alpha`) and how long it lasts (`ms`) |

### Lines

`calculateConnections()` recalculates all lines whenever a sticker is added:
1. Make every pair of stickers and sort the pairs from short to long distance (in wall pixels).
2. Walk through the pairs and connect a pair when **both** stickers have fewer than `LINES.max`
   lines and **at least one** has fewer than `LINES.min`.
3. If the stickers still form separate groups (for example two clusters far apart), connect the
   groups with their shortest possible line until everything is **one web**. Stickers with room go
   first; only if there is no other way may a sticker get one line more than `LINES.max`.

Short connections always go first, so stickers connect to their near neighbours. Because the whole
set is recalculated, an existing line can move when a new sticker lands closer.

New lines grow in from the older sticker to the newer one (`setLines()` remembers when each line
appeared; `drawRegistry()` draws it partly until `LINES.growMs` has passed), with a soft start and a
soft stop and a small light on the growing end that fades as the line arrives. Lines that go away
(a sticker removed, a new sticker changing the set, "Clear") shrink back the same way over `LINES.growMs`
(`lineGone`), towards the sticker that stays. Lines that already
existed are not animated again.

### Shapes that light up

Now and then one closed shape in the line web lights up for `GLOW.ms`: its sides are traced with a
bright line, one after another, then a faint light fills the shape and everything fades out. The
lines themselves don't change. After it fades, the next one follows after a random
pause between `SHAPES.minGapS` and `SHAPES.maxGapS` seconds.

`findShapes()` looks for:
- **triangles**: three stickers that are all connected to each other;
- **four-sided shapes**: four stickers in a ring, with no diagonal inside (that would be two
  triangles) and no crossing sides (a "bow tie").

Only fully grown lines count, so a shape never lights up half-drawn. `updateShapes()` picks a random
shape once per frame when it's time; `drawGlow()` draws it in both the screen views and the wall window.

## Architecture

```
dot tunnel/
├── tunnel.html     UI: controls, two canvases, homography output
├── css/style.css   Layout and theme
└── js/
    ├── config.js            Fallback colours, chessboard size, line settings (global constants)
    ├── supabase.example.js  Template for the Supabase settings
    ├── supabase.local.js    Your Supabase URL, key and login (not in git)
    ├── recognition.js       Which colours to look for, and finding the sticker dots (detect)
    ├── learning.js          Learning what each colour really looks like on the camera (Learn buttons)
    ├── drawing.js           Drawing stickers, lines, shapes and the wall window
    ├── calibration.js       Everything for the calibration: homography, chessboard, 4 corner clicks
    ├── lines.js             Which stickers are connected: shortest pairs first, min/max lines per sticker, one web
    ├── counts.js            Counting: physical stickers on the wall vs digital circles, per colour
    ├── removing.js          Removing circles whose real sticker was taken off (screen + database)
    ├── database.js          Every connection with Supabase: login, saving and deleting stickers, loading colours
    └── main.js              State, frame loop, tracking, lines, colours, buttons
supabase/
├── schema.sql      dots table, security rules, realtime
└── dot_counts.sql  colours with hex, category and count; trigger that keeps count up to date
```

### Pipeline (one frame, `frame()` in main.js)

```
webcam ──► camera canvas (#view)
              │
              │  H⁻¹ (camera → wall)
              ▼
        rectified wall (#rect) ──► detect() ──► track() ──► stickers + lines
                                   colour blobs   hold-still     (permanent registry)
                                   + circle test  filter
```

### Modules

`recognition.js`, `learning.js`, `drawing.js`, `calibration.js`, `database.js`, `lines.js`, `counts.js` and `removing.js` are loaded before `main.js`. They only define functions (and their own
state): the functions use the shared state in `main.js` (stickers, lines, canvases) when `main.js` calls them.

| File | Part | Functions | Role |
|---|---|---|---|
| recognition.js | Colour helpers | `hueOf`, `hueDist` | Convert colours to hue and compare hues for colour classification |
| recognition.js | Detection | `detect` | Finds blobs in any active colour and keeps only round ones (aspect ratio + fill ≈ π/4). Learned colours are matched in Lab (a, b), the others on the hue of their hex |
| learning.js | Learning colours | `loadLearned`, `startLearning`, `learnClick`, `learnStep`, `finishLearning`, `forgetLearned`, `followLearned`, `drawLearning` | Measures clicked stickers in Lab (a, b), averages them into a learned colour (saved in localStorage), and lets it follow slow changes in the light |
| learning.js | Matching | `rgbToAb`, `learnDist`, `learnLimit`, `learnedLimit` | Colour maths and how far a pixel may be from a learned colour |
| drawing.js | Rendering | `drawRegistry`, `stickerBorn` | Draws stickers and lines on any canvas, and a glow around a sticker that was just placed |
| drawing.js | Wall window | `openWallWindow`, `drawWallWindow` | Second window for the projector: the chessboard, then only the lines (no dots, the real stickers are already on the wall) |
| drawing.js | Shapes | `findShapes`, `updateShapes`, `drawGlow` | Now and then lights up a triangle or four-sided shape in the line web |
| main.js | Helpers | `$`, `hexToRgb` | Element lookup, hex colour to RGB |
| recognition.js | Colour list | `setPalette`, `buildColourControls` | Active colours (from Supabase `dot_counts` or config.js); builds a checkbox and a Learn button per colour |
| calibration.js | Matrix maths | `mul`, `inv`, `apply`, `normT`, `findHomography` | 3×3 matrices and a normalised DLT homography from point pairs |
| calibration.js | Calibration state | `H`, `Hinv`, `calPts`, `calibrating`, `setH` | The homography (wall → camera); changing it keeps stickers in place |
| calibration.js | Straight-on wall | `rectify` | Uses H to copy the wall from the camera image into the straight-on view |
| calibration.js | Chessboard | `chessGeom`, `chessCells`, `drawChess`, `findChess`, `walkGrid`, `startChess`, `stopChess`, `finishChess`, `stepChess` | Draws the board in the wall window, finds it in the camera image (adaptive threshold → square blobs → grid walk → point pairs) and turns that into H |
| calibration.js | 4 corners | `startCorners`, `cornerClick`, `resetCalibration`, `aspectChanged` | Four corner clicks (snapping to detected dots) → H |
| calibration.js | Calibration overlay | `drawCalibration` | Found squares, corner clicks and the wall outline on the camera view |
| main.js | Coordinate spaces | `sync`, `toPx`, `fromPx`, `spc` | Convert between normalised wall coordinates (0..1) and pixels |
| main.js | Tracking | `track`, `addSticker` | A candidate has to stay still for *hold* seconds before it becomes a sticker |
| removing.js | Removing | `checkGone`, `removeStickers`, `pauseGone`, `drawSuspects` | When the wall shows fewer dots of a colour than there are circles, the longest-unseen circles of that colour get a red ring; after `COUNTS.goneS` s unseen they are removed (screen + database). Nothing is removed when more than `COUNTS.maxGone` seem gone at once (someone in front of the wall) |
| lines.js | Lines | `calculateConnections`, `setLines` | Shortest-pairs-first connection with a min/max number of lines per sticker, always one connected web |
| main.js | Frame loop | `frame` | Calls `rectify`, `detect` and `track` (or `stepChess` while not calibrated), then all the drawing |
| database.js | Database | `startDatabase`, `getToken`, `dbRequest`, `saveSticker`, `deleteSticker`, `clearDatabase`, `deleteSessionOnClose`, `loadColours` | Logs in as your Supabase user, sends one row per new sticker in the background (non-blocking), deletes the row of a removed sticker, deletes the rows of this session on clear and when the page closes, loads the colours from `dot_counts` |
| counts.js | Counting | `buildCountChips`, `countWall`, `countPerColour`, `updateCounts` | Per colour: physical stickers seen on the wall (median over the last `COUNTS.windowS` s) and digital circles (confirmed stickers); an orange border when they differ. The page is only touched when a number changes |

**Coordinate convention:** stickers are stored in normalised wall coordinates (0..1), so they stay
correct when the calibration or window size changes. `H` maps wall to camera, and `Hinv` maps camera to wall.

## Git workflow

- `main` always holds a working version.
- New work happens on a branch: `feature/<name>`, `fix/<name>` or `docs/<name>`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/):
  `feat:`, `fix:`, `refactor:`, `docs:`, `style:`, `chore:`.
- Branches are merged into `main` with `--no-ff`, so every feature stays visible in the history.
