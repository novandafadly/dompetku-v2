import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shouldRefreshOnReturn, STALE_AFTER_MS, useRefreshOnReturn } from './use-refresh-on-return';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
  usePathname: () => '/pribadi/beranda',
}));

// 2026-12-25 23:59 WIB = 16:59 UTC; 2026-12-26 00:01 WIB = 17:01 UTC.
const BEFORE_MIDNIGHT = new Date('2026-12-25T16:59:00Z');
const AFTER_MIDNIGHT = new Date('2026-12-25T17:01:00Z');
const base = {
  pageToday: '2026-12-25' as const,
  now: BEFORE_MIDNIGHT,
  loadedAt: BEFORE_MIDNIGHT.getTime() - 5_000,
  online: true,
  dialogOpen: false,
};

describe('shouldRefreshOnReturn', () => {
  it('data segar di hari yang sama: tidak', () => {
    expect(shouldRefreshOnReturn(base)).toBe(false);
  });
  it('hari WIB berganti: ya', () => {
    expect(shouldRefreshOnReturn({ ...base, now: AFTER_MIDNIGHT })).toBe(true);
  });
  it('data lebih tua dari 60 detik: ya', () => {
    expect(
      shouldRefreshOnReturn({ ...base, loadedAt: BEFORE_MIDNIGHT.getTime() - STALE_AFTER_MS - 1 }),
    ).toBe(true);
  });
  it('luring atau sheet terbuka: tidak, walau hari berganti', () => {
    expect(shouldRefreshOnReturn({ ...base, now: AFTER_MIDNIGHT, online: false })).toBe(false);
    expect(shouldRefreshOnReturn({ ...base, now: AFTER_MIDNIGHT, dialogOpen: true })).toBe(false);
  });
});

describe('useRefreshOnReturn', () => {
  afterEach(() => {
    vi.useRealTimers();
    refresh.mockClear();
    document.body.innerHTML = '';
  });

  const show = () => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('kembali terlihat sesudah tengah malam memanggil router.refresh', () => {
    vi.useFakeTimers({ now: BEFORE_MIDNIGHT });
    renderHook(() => {
      useRefreshOnReturn('2026-12-25');
    });
    vi.setSystemTime(AFTER_MIDNIGHT);
    show();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('tidak menyegarkan saat dialog terbuka', () => {
    vi.useFakeTimers({ now: BEFORE_MIDNIGHT });
    renderHook(() => {
      useRefreshOnReturn('2026-12-25');
    });
    document.body.innerHTML = '<div role="dialog"></div>';
    vi.setSystemTime(AFTER_MIDNIGHT);
    show();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('tanpa pageToday (prototipe) tidak memasang apa pun', () => {
    vi.useFakeTimers({ now: BEFORE_MIDNIGHT });
    renderHook(() => {
      useRefreshOnReturn(undefined);
    });
    vi.setSystemTime(AFTER_MIDNIGHT);
    show();
    expect(refresh).not.toHaveBeenCalled();
  });
});
