import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusHeadingAt, focusTitle } from './focus-title';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('timer fokus sesudah environment dibongkar', () => {
  it('focusHeadingAt berhenti tanpa galat bila window sudah tidak ada', () => {
    vi.useFakeTimers();
    focusHeadingAt('/pribadi/dompet');
    vi.stubGlobal('window', undefined);
    expect(() => vi.advanceTimersByTime(200)).not.toThrow();
    // Pemantau sudah berhenti: tidak ada timer tersisa.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('focusTitle tidak melempar bila document sudah tidak ada', () => {
    vi.useFakeTimers();
    focusTitle('judul');
    vi.stubGlobal('document', undefined);
    expect(() => vi.advanceTimersByTime(10)).not.toThrow();
  });
});
