/** Race time in seconds → "mm:ss.t", e.g. 83.42 → "01:23.4". */
export function formatRaceTime(seconds: number): string {
  const tenths = Math.floor(seconds * 10 + 1e-6);
  const m = Math.floor(tenths / 600);
  const s = Math.floor((tenths % 600) / 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}
