/* ---------- STICKER COLOURS ----------
   The colours to recognise (name + hex) come from the Supabase table "dot_counts" (see supabase/dot_counts.sql).
   Add or change a colour there: the app picks it up by itself. The list below is only the fallback
   when there is no database connection.
   A sticker is found because it differs from the wall, then gets the colour whose HUE is closest
   (the camera washes colours out, but keeps the hue). So colours need clearly different hues;
   white, grey and black can't be told apart from the wall. */
const COLOURS = [
    { name: 'purple', hex: '#7A5CFF' },
    { name: 'pink', hex: '#FF6FB5' },
    { name: 'yellowgreen', hex: '#D6F57A' },
    { name: 'teal', hex: '#AEEDE2' },
];
// How often the app checks the database for new or changed colours (seconds).
const COLOUR_REFRESH_S = 10;

/* ---------- CHESSBOARD CALIBRATION ----------
   cols x rows = number of squares shown in the wall window during "Calibrate with chessboard".
   The board fills the whole window. Keep both numbers odd, so all four corner squares are white
   (that is how the board's orientation is found). More squares = more points = more accurate,
   as long as the camera can still see each square clearly. */
const CHESS = { cols: 15, rows: 9 };

/* ---------- LINES BETWEEN STICKERS ----------
   min = every sticker gets at least this many lines (if there are enough stickers)
   max = no sticker ever gets more than this many lines
   growMs = how long a new line takes to grow from one sticker to the other (milliseconds, 0 = no animation) */
const LINES = { min: 2, max: 7, growMs: 600 };
