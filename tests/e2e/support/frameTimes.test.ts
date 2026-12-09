import { describe, expect, it } from 'vitest';
import { medianOf, summarizeFrameTimes } from './frameTimes';

describe('summarizeFrameTimes', () => {
  it('gives the median, the 95th percentile and the worst frame', () => {
    const frames = [...Array.from({ length: 94 }, () => 16.7), 20, 30, 40, 50, 60, 70];

    const summary = summarizeFrameTimes(frames);

    expect(summary.medianMs).toBeCloseTo(16.7);
    expect(summary.p95Ms).toBe(20);
    expect(summary.worstMs).toBe(70);
    expect(summary.frames).toBe(100);
  });

  it('counts each display refresh a frame missed as one dropped frame', () => {
    const frames = [16.7, 16.9, 33.4, 50.1, 20];

    expect(summarizeFrameTimes(frames).droppedFrames).toBe(3);
  });

  it('reports nothing for no frames', () => {
    expect(summarizeFrameTimes([])).toEqual({
      frames: 0,
      medianMs: 0,
      p95Ms: 0,
      worstMs: 0,
      droppedFrames: 0,
    });
  });
});

describe('medianOf', () => {
  it('takes the middle value of an odd count', () => {
    expect(medianOf([30, 10, 20])).toBe(20);
  });
});
