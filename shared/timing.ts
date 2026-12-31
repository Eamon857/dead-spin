// Milliseconds on the server's SHOWDOWN clock. Leave a reading window even
// when every seat pulls twice. Late viewers can locate the current shot.
export function showdownTiming(pulls: number, accusations: number) {
  const readMs = Math.min(6000, 4200 + Math.max(0, accusations - 1) * 450);
  const shotMs = pulls ? Math.min(3450, Math.floor((18_000 - readMs) / pulls)) : 0;
  const verdictMs = Math.round(shotMs * 0.50);
  return { shotMs, verdictMs, durationMs: pulls * shotMs + readMs };
}

export function showdownDuration(pulls: number, accusations: number) {
  return showdownTiming(pulls, accusations).durationMs;
}
