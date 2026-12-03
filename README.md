# Dot Tunnel – Dot wall homography

Browser prototype for my bachelor thesis. A webcam films a wall with coloured sticker dots.
The app flattens the wall with a **homography** (wall seen straight-on), detects the stickers
(blue, pink, yellow), and connects them with lines. Anything that moves, such as
pupils or hands, is ignored because a dot has to stay still for a while before it counts as a sticker.

No build step: plain HTML, CSS and JavaScript. The only library is **OpenCV.js 4.10.0** (about 10 MB),
loaded from docs.opencv.org and used only to recognise the round dots. The first load therefore needs
an internet connection and takes a few seconds; detection starts once the status says "OpenCV loaded".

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

## Usage

1. **Start webcam.**
2. Calibrate the wall, using one of two methods:
   - **Calibrate with chessboard**: opens a wall window that shows a chessboard. Put it fullscreen
     on the projector (double-click). The app finds the board and calculates the homography automatically.
   - **Calibrate wall (4 corners)**: click the top-left, top-right, bottom-right and bottom-left
     corner dot in the camera view. Clicks snap to the nearest detected dot.
3. Place stickers on the wall. Once a dot has stayed still for the time set in *Hold still for (s)*,
   it becomes a permanent sticker. After every new sticker, the lines are recalculated
   (see *Lines* below).
4. Below the status line, a counter shows how many confirmed stickers there are per colour
   (blue, pink, yellow) and in total. Candidates that are still being checked are not counted.
5. **Copy** exports the stickers, lines and counts per colour as JSON (coordinates 0..1 in wall space).

The controls set the recognition method (filled dots or Hough circles), minimum and maximum radius
(in wall pixels), roundness, Hough sensitivity, colour strength and hold time.

### Dot recognition (OpenCV)

`detect()` works in three steps:
1. **Colour masks.** For every active colour from the `dot_counts` table, OpenCV marks the pixels with
   that colour (`inRange` in HSV around the colour's hue, at least *colour strength* saturated), then
   cleans the mask (`open` removes specks, `close` fills small gaps such as a glare spot or a projected
   line over the sticker). A sticker stands out by its colour, even when it is as bright as the wall.
2. **Recognition.**
   - *Filled dots (contours, recommended)*: `findContours` in each mask. A contour is only a dot when
     it passes **all** circle tests: radius between min and max, roundness (`4π·area / perimeter²`),
     fill of its smallest enclosing circle, solidity (area / convex hull area: no dents or merged
     dots) and the axis ratio of the best-fitting ellipse (not stretched).
   - *Circles / rings (Hough)*: `HoughCircles` on the grey image.
3. **Colour and surroundings.** The inner 60 % of the circle must be at least 60 % one database colour;
   that colour is saved. The ring around the circle (1.5–2.3 × the radius) may be at most 25 % that
   colour, otherwise it is a piece of coloured wall or a reflection, not a sticker.

The limits are in `SHAPE`, `INSIDE` and `RING` above `detect()` in main.js; they are strict on the
straight-on wall and looser on the tilted camera image (used only for snapping calibration clicks).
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

Setup:
1. Supabase → **Authentication → Users → Add user → Create new user**: email + password, auto-confirm on.
2. Supabase → **Authentication → Sign In / Providers**: switch off *Allow new users to sign up*.
3. Supabase → **Project Settings → Data API**: make sure the `public` schema is exposed.
4. Supabase → **SQL Editor**: paste [supabase/schema.sql](supabase/schema.sql), replace `YOUR-EMAIL`
   with the user's email, and run it. Then run [supabase/dot_counts.sql](supabase/dot_counts.sql).
5. Copy `js/supabase.example.js` to `js/supabase.local.js` and fill in the project URL, the
   **publishable** key, and the user's email + password. This file is in `.gitignore`.
6. Reload the page. The status line briefly says *Logged in to the database.*

If `supabase.local.js` is missing or not filled in, the app works as before and saves nothing.
A `sb_secret_…` key is refused on purpose: secret keys bypass all security rules.

**Clear stickers and lines** also deletes **all** rows in `dots` (from every session).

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
| `LINES.growMs` | Duration of the grow-in animation of a new line, in ms (0 = off) |

### Lines

`calculateConnections()` recalculates all lines whenever a sticker is added:
1. Make every pair of stickers and sort the pairs from short to long distance (in wall pixels).
2. Walk through the pairs and connect a pair when **both** stickers have fewer than `LINES.max`
   lines and **at least one** has fewer than `LINES.min`.

Short connections always go first, so stickers connect to their near neighbours. Because the whole
set is recalculated, an existing line can move when a new sticker lands closer.

New lines grow in from the older sticker to the newer one (`setLines()` remembers when each line
appeared; `drawRegistry()` draws it partly until `LINES.growMs` has passed). Lines that already
existed are not animated again.

## Architecture

```
dot tunnel/
├── tunnel.html     UI: controls, two canvases, homography output
├── css/style.css   Layout and theme
└── js/
    ├── config.js            Fallback colours, chessboard size, line settings (global constants)
    ├── supabase.example.js  Template for the Supabase settings
    ├── supabase.local.js    Your Supabase URL, key and login (not in git)
    └── main.js              All application logic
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

### Modules in `main.js`

| Part | Functions | Role |
|---|---|---|
| Colour helpers | `hueOf`, `hueDist`, `hexToRgb` | Convert colours to hue and compare hues for colour classification |
| Colour list | `setPalette`, `buildColourControls`, `loadColours` | Active colours (from Supabase `dot_counts` or config.js); builds a checkbox and a counter per colour |
| Matrix maths | `mul`, `inv`, `apply`, `normT`, `findHomography` | 3×3 matrices and a normalised DLT homography from point pairs |
| Coordinate spaces | `toPx`, `fromPx`, `spc`, `setH` | Convert between normalised wall coordinates (0..1) and pixels; recalibrating keeps stickers in place |
| Detection | `detect`, `colourMask`, `findDots`, `findHough`, `share` | OpenCV colour masks per database colour, contours that pass every circle test, colour inside and ring check |
| Tracking | `track`, `addSticker` | A candidate has to stay still for *hold* seconds before it becomes a sticker |
| Lines | `calculateConnections` | Shortest-pairs-first connection with a min/max number of lines per sticker |
| Chessboard calibration | `chessGeom`, `chessCells`, `drawChess`, `findChess`, `walkGrid`, `startChess`, `finishChess` | Adaptive threshold → square blobs → grid walk → point pairs → homography |
| Manual calibration | click handler on `#view` | Four corner clicks → homography |
| Wall window | `openWallWindow`, `drawWallWindow` | Second window for the projector: the chessboard, then only the lines (no dots, the real stickers are already on the wall) |
| Rendering | `drawRegistry` | Draws stickers and lines on any canvas |
| Database | `getToken`, `dbRequest`, `saveSticker`, `clearDatabase` | Logs in as your Supabase user, sends one row per new sticker in the background (non-blocking), empties the table on clear |
| Counting | `countPerColour`, `updateCounts` | Counts confirmed stickers per colour; only updated when the registry changes, not every frame |

**Coordinate convention:** stickers are stored in normalised wall coordinates (0..1), so they stay
correct when the calibration or window size changes. `H` maps wall to camera, and `Hinv` maps camera to wall.

## Git workflow

- `main` always holds a working version.
- New work happens on a branch: `feature/<name>`, `fix/<name>` or `docs/<name>`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/):
  `feat:`, `fix:`, `refactor:`, `docs:`, `style:`, `chore:`.
- Branches are merged into `main` with `--no-ff`, so every feature stays visible in the history.
