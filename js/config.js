/* ---------- STICKER COLOURS ----------
   The colours to recognise (name + hex) come from the Supabase table "dot_counts" (see supabase/dot_counts.sql).
   Add or change a colour there: the app picks it up by itself.
   The list below is used for two things:
   1. fallback colours when there is no database connection
   2. detection settings per colour name (also for colours from the database):
      tolerance = how far the hue may deviate (in degrees, larger = more forgiving)
      minBright = minimum brightness 0..1 (higher = ignore darker pixels)
   A colour from the database that isn't listed here uses COLOUR_DEFAULTS.
   Detection works on hue, so a colour needs to be clearly coloured: white, grey and black can't be detected. */
const COLOURS = [
   { name: 'blue', hex: '#0040FF', tolerance: 30, minBright: .25 },
   { name: 'pink', hex: '#FF008A', tolerance: 23, minBright: .45 },
   { name: 'yellow', hex: '#D9B900', tolerance: 23, minBright: .45 },
];
const COLOUR_DEFAULTS = { tolerance: 25, minBright: .35 };
// How often the app checks the database for new or changed colours (seconds).
const COLOUR_REFRESH_S = 10;

/* ---------- LEARNING COLOURS ----------
   Press "Learn" next to a colour, click a few of its stickers in the straight-on view, press "Done".
   (See learning.js for how it works.) Colour values are in Lab a/b units: 0 = grey,
   about 15 = a pale colour, 60+ = a very strong colour.
   frames       = how many frames each clicked sticker is measured (more = a steadier average)
   clickRadius  = how far around the click (wall pixels) to look for the sticker
   minChroma    = a pixel must be at least this colourful to count (the white wall is about 0..5)
   minLimit     = how far a sticker may be from its learned colour and still match: at least this...
   strengthPart = ...or this part of the colour's strength, if that is more (strong colours vary more)
   maxRoom      = a colour with no other learned colour nearby may accept up to this much
   follow       = every confirmed sticker pulls its learned colour this part of the way towards what the
                  camera sees now, so the colour follows slow changes in the light (0 = off) */
const LEARN = { frames: 20, clickRadius: 10, minChroma: 6, minLimit: 12, strengthPart: .35, maxRoom: 18, follow: .15 };

/* ---------- CHESSBOARD CALIBRATION ----------
   cols x rows = number of squares shown in the wall window during "Calibrate with chessboard".
   The board fills the whole window. Keep both numbers odd, so all four corner squares are white
   (that is how the board's orientation is found). More squares = more points = more accurate,
   as long as the camera can still see each square clearly. */
const CHESS = { cols: 15, rows: 9 };

/* ---------- LINES BETWEEN STICKERS ----------
   min = every sticker gets at least this many lines (if there are enough stickers)
   max = no sticker ever gets more than this many lines
   growMs = how long a new line takes to grow from one sticker to the other (milliseconds, 0 = no animation)
   pulseMs = how long a new sticker lights up: a soft white glow that swells and fades (milliseconds, 0 = off)
   width = thickness of the white line in pixels of the straight-on view (was 2.5); the dark edge around it is
           twice as wide. In the wall window it grows with the window size. */
const LINES = { min: 2, max: 7, growMs: 600, pulseMs: 1200, width: 1.2 };

/* ---------- SHAPES THAT LIGHT UP ----------
   Now and then a closed shape in the web of lines (a triangle or a four-sided shape) lights up softly,
   fades in and fades out again. Only shapes whose lines are fully grown are picked.
   minGapS / maxGapS = random pause between two shapes (seconds)
   showMs = how long one shape stays lit, fade in + fade out included (milliseconds)
   Only the inside of the shape lights up; the lines themselves don't change.
   glow = brightness of the glow along the inside of the edges (0..1)
   glowSize = how far the glow reaches into the shape (part of the distance from the middle to the nearest edge)
   fill = brightness of the soft light filling the whole shape (0..1, 0 = only the edge glow)
   colour = colour of the light
   wall = different look for the wall window (projector). Anything listed here replaces the value above
          for the wall window only; anything left out stays the same as on the screen views. */
const SHAPES = {
   minGapS: 1, maxGapS: 6, showMs: 3000,
   glow: .8, glowSize: .7, fill: .12, colour: '#ffffff',
   wall: { glow: .5, glowSize: .5, fill: .05 },
};

/* ---------- COUNTING AND REMOVING ----------
   windowS = the "on wall" number (physical stickers the camera sees) is smoothed over the last windowS
             seconds: it only changes when the new number lasts more than half that time.
             Bigger = steadier but slower.
   goneS   = when there are fewer dots on the wall than circles, a circle whose dot is not seen for this many
             seconds is removed (from the screen and the database). Bigger = safer against someone briefly
             standing in front of a dot, but slower to react.
   maxGone = if more circles than this seem gone at the same time, nothing is removed: it is more likely
             that a person is blocking the camera than that many stickers were taken off at once. */
const COUNTS = { windowS: 1, goneS: 3, maxGone: 3 };
