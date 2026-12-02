/* ---------- STICKER COLOURS (fallback) ----------
   The colours normally come from the Supabase table "colours" (see supabase/colours.sql).
   Change them there: the app picks up new or changed colours by itself.
   The list below is only used when there is no database connection.
   hex       = the sticker colour
   tolerance = how far the hue may deviate (in degrees, larger = more forgiving)
   minBright = minimum brightness 0..1 (higher = ignore darker pixels)
   Detection works on hue, so a colour needs to be clearly coloured: white, grey and black can't be detected. */
const COLOURS = [
    { name: 'blue', hex: '#0040FF', category: null, tolerance: 30, minBright: .25 },
    { name: 'pink', hex: '#FF008A', category: null, tolerance: 23, minBright: .45 },
    { name: 'yellow', hex: '#D9B900', category: null, tolerance: 23, minBright: .45 },
];
// How often the app checks the database for changed colours (seconds).
const COLOUR_REFRESH_S = 10;

/* ---------- CHESSBOARD CALIBRATION ----------
   cols x rows = number of squares shown in the wall window during "Calibrate with chessboard".
   The board fills the whole window. Keep both numbers odd, so all four corner squares are white
   (that is how the board's orientation is found). More squares = more points = more accurate,
   as long as the camera can still see each square clearly. */
const CHESS = { cols: 15, rows: 9 };

/* ---------- LINES BETWEEN STICKERS ----------
   min = every sticker gets at least this many lines (if there are enough stickers)
   max = no sticker ever gets more than this many lines */
const LINES = { min: 2, max: 3 };
