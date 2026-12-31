import { describe, expect, it } from 'vitest';
import { revolverFrame } from '../client/src/components/RevolverModal.js';
import { showdownTiming } from '../shared/timing.js';

describe('showdown clock', () => {
  it.each([1, 2, 6, 9, 12, 13])('reserves a reading window after all %i pulls', (count) => {
    const { shotMs, verdictMs, durationMs } = showdownTiming(count, Math.min(6, count));
    const frame = (elapsedMs: number) => revolverFrame(count, shotMs, verdictMs, elapsedMs);
    expect(durationMs).toBeLessThanOrEqual(18_000);
    expect(durationMs - shotMs * count).toBeGreaterThanOrEqual(4200);

    for (let index = 0; index < count; index++) {
      const start = index * shotMs;
      expect(frame(start)).toEqual({ index, verdict: false, offset: 0, nextMs: verdictMs });
      expect(frame(start + verdictMs - 1)).toMatchObject({ index, verdict: false, nextMs: 1 });
      expect(frame(start + verdictMs)).toMatchObject({ index, verdict: true, nextMs: shotMs - verdictMs });
      expect(frame(start + shotMs - 1)).toMatchObject({ index, verdict: true, nextMs: 1 });
    }
    expect(frame(shotMs * count)).toBeNull();
    expect(frame(durationMs)).toBeNull();
  });

  it('shows the report immediately if nobody fired', () => {
    expect(revolverFrame(0, 0, 0, 0)).toBeNull();
  });
});
