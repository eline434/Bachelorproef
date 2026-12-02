/* ---------- STICKER COLOURS: edit here ----------
   rgb       = the sticker colour (R, G, B from 0 to 255)
   tolerance = how far the hue may deviate (in degrees, larger = more forgiving)
   minBright = minimum brightness 0..1 (higher = ignore darker pixels) */
const COLOURS = {
   blue: { rgb: [0, 64, 255], tolerance: 30, minBright: .25 },
   pink: { rgb: [255, 0, 138], tolerance: 23, minBright: .45 },
   yellow: { rgb: [217, 185, 0], tolerance: 23, minBright: .45 },
};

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
