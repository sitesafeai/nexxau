// Server-side checks for rule settings. The browser form limits these too, but the
// server must not trust what it receives: a rule saved with confidence -5, 99 or "abc"
// would silently never fire.

// YOLO_CONFIDENCE on Railway is 0.25: nothing below it ever reaches /api/yolo/ingest,
// so a rule threshold below that floor could never trigger. Keep these in sync.
export const MIN_RULE_CONFIDENCE = 0.25;
export const MAX_RULE_CONFIDENCE = 0.99;

export function clampConfidence(value: unknown, fallback: number): number {
  let n = typeof value === 'string' ? parseFloat(value) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n)) n = fallback;
  if (n > 1 && n <= 100) n = n / 100; // someone sent a percentage (e.g. 60 instead of 0.6)
  return Math.min(MAX_RULE_CONFIDENCE, Math.max(MIN_RULE_CONFIDENCE, n));
}
