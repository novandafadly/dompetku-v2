'use client';

import { todayWIB, type IsoDate } from '@dompetku/domain';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** Data halaman dianggap basi bila app tersembunyi lebih lama dari ini (QB-05). */
export const STALE_AFTER_MS = 60_000;

/**
 * Perlu `router.refresh()` saat app kembali terlihat? Ya bila hari WIB sudah berganti sejak halaman
 * dirender (tanggal bawaan dan "hari ini" basi), atau datanya lebih tua dari `STALE_AFTER_MS`.
 * Tidak bila ada dialog/sheet terbuka (isian pengguna tidak boleh hilang) atau perangkat luring.
 */
export function shouldRefreshOnReturn(i: {
  pageToday: IsoDate;
  now: Date;
  loadedAt: number;
  online: boolean;
  dialogOpen: boolean;
}): boolean {
  if (!i.online || i.dialogOpen) return false;
  if (todayWIB(i.now) !== i.pageToday) return true;
  return i.now.getTime() - i.loadedAt > STALE_AFTER_MS;
}

/**
 * Saat tab/app kembali terlihat: segarkan data server bila hari berganti atau datanya basi.
 * `pageToday` = tanggal WIB saat layout dirender di server; berganti sendiri sesudah refresh.
 */
export function useRefreshOnReturn(pageToday: IsoDate | undefined): void {
  const router = useRouter();
  const pathname = usePathname();
  const loadedAt = useRef(0);

  // Navigasi dan refresh membawa data baru (juga saat pertama dimuat): hitung ulang umur data.
  useEffect(() => {
    loadedAt.current = Date.now();
  }, [pageToday, pathname]);

  useEffect(() => {
    if (pageToday === undefined) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const refresh = shouldRefreshOnReturn({
        pageToday,
        now: new Date(),
        loadedAt: loadedAt.current,
        online: navigator.onLine,
        dialogOpen: document.querySelector('[role="dialog"], [role="alertdialog"]') !== null,
      });
      if (!refresh) return;
      loadedAt.current = Date.now();
      router.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [pageToday, router]);
}
