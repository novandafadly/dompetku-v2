'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Tombol kembali (HP, gestur kembali, Alt+Panah kiri) menutup lapisan teratas saja: sheet, menu,
 * dialog konfirmasi. Kembali lagi baru pindah halaman.
 *
 * Cara kerja: tiap lapisan yang terbuka mendorong satu entri riwayat berisi `history.state` milik
 * Next ditambah penanda kedalaman (`__dkLayer`), tanpa mengubah URL. `popstate` yang mendarat di
 * kedalaman lebih rendah menutup lapisan di atasnya, dari yang teratas. Lapisan yang ditutup cara
 * lain (X, Esc, Simpan) membuang entrinya dengan `history.back()` bila entri itu masih yang aktif.
 */
const KEY = '__dkLayer';

/**
 * Jeda sebelum entri lapisan yang ditutup cara lain dibuang. Navigasi yang dipicu penutupan (tautan
 * di dalam menu, Simpan yang pindah halaman) mendorong entrinya sendiri sebentar lagi; `history.back()`
 * yang berpapasan dengannya membatalkan navigasi itu. Navigasi yang sudah mendorong entri sebelum
 * jeda habis meninggalkan entri sisa, yang dilewati otomatis oleh `onPopState`.
 */
const SETTLE_MS = 150;

interface Layer {
  depth: number;
  /** Dipanggil saat tombol kembali menutup lapisan ini. */
  onBack: () => void;
  isOpen: () => boolean;
  /** Kembali hanya pindah halaman dalam lapisan: lapisan tetap terbuka, entrinya langsung dipasang lagi. */
  stays: () => boolean;
}

const stack: Layer[] = [];
let installed = false;

function depthOf(state: unknown): number {
  if (typeof state !== 'object' || state === null) return 0;
  const v = (state as Record<string, unknown>)[KEY];
  return typeof v === 'number' ? v : 0;
}

function stateWith(depth: number): Record<string, unknown> {
  const cur: unknown = window.history.state;
  const base = typeof cur === 'object' && cur !== null ? (cur as Record<string, unknown>) : {};
  const rest = Object.fromEntries(Object.entries(base).filter(([k]) => k !== KEY));
  return depth === 0 ? rest : { ...rest, [KEY]: depth };
}

function pushLayerEntry(depth: number) {
  window.history.pushState(stateWith(depth), '');
}

function onPopState() {
  const d = depthOf(window.history.state);
  // Lapisan yang entrinya terlewati ditutup, yang teratas dulu.
  for (let layer = stack.at(-1); layer !== undefined && layer.depth > d; layer = stack.at(-1)) {
    stack.pop();
    layer.onBack();
    if (layer.stays()) {
      stack.push(layer);
      pushLayerEntry(layer.depth);
      break;
    }
    // Penutupan ditahan (mis. sedang menyimpan) atau hanya pindah halaman dalam sheet: entrinya
    // dipasang lagi supaya kembali berikutnya tetap tidak meninggalkan halaman.
    setTimeout(() => {
      if (!layer.isOpen() || stack.some((l) => l === layer)) return;
      if (depthOf(window.history.state) !== d) return;
      stack.push(layer);
      pushLayerEntry(layer.depth);
    }, 30);
  }
  // Entri sisa tanpa lapisan hidup (lapisan ditutup sebelum navigasi lain): dilewati.
  if (d > 0 && stack.length === 0) window.history.back();
}

function install() {
  if (installed) return;
  installed = true;
  const replace = window.history.replaceState.bind(window.history);
  window.addEventListener('popstate', onPopState);
  // Next menyetel ulang `history.state` di entri yang sama (mis. sesudah `router.refresh()`); penanda
  // lapisan ikut dipertahankan selama entri itu masih entri lapisan.
  window.history.replaceState = (data: unknown, unused: string, url?: string | URL | null) => {
    const cur = depthOf(window.history.state);
    const next: unknown =
      cur > 0 && depthOf(data) === 0 && typeof data === 'object' && data !== null
        ? { ...data, [KEY]: cur }
        : data;
    replace(next, unused, url);
  };
  // Muat ulang saat lapisan terbuka: entri berpenanda tinggal tanpa lapisan hidup. Penanda dibuang
  // di tempat begitu lapisan pertama dipasang, jadi maju atau kembali ke entri itu tidak membawa
  // sheet hantu. Satu kali kembali ekstra di halaman yang sama setelah muat ulang tidak terhindarkan
  // tanpa memuat modul ini di JS awal.
  if (depthOf(window.history.state) > 0) replace(stateWith(0), '');
}

/**
 * Pasang pada komponen lapisan. `onBack` dipanggil saat tombol kembali menutup lapisan ini; bila
 * lapisan masih terbuka sesudahnya, entri riwayatnya dipasang lagi. `stays`: kembali hanya pindah
 * halaman dalam lapisan, jadi entrinya dipasang lagi seketika (tanpa menunggu render).
 */
export function useBackClose(open: boolean, onBack: () => void, stays = false) {
  const onBackRef = useRef(onBack);
  const staysRef = useRef(stays);
  const openRef = useRef(open);
  // Segera saat commit (bukan sesudah paint): tombol kembali tepat sesudah render melihat props terbaru.
  useLayoutEffect(() => {
    onBackRef.current = onBack;
    staysRef.current = stays;
    openRef.current = open;
  });
  useEffect(() => {
    install();
  }, []);
  useEffect(() => {
    if (!open) return;
    const layer: Layer = {
      depth: stack.length + 1,
      onBack: () => {
        onBackRef.current();
      },
      isOpen: () => openRef.current,
      stays: () => staysRef.current,
    };
    stack.push(layer);
    pushLayerEntry(layer.depth);
    return () => {
      const i = stack.indexOf(layer);
      if (i < 0) return; // sudah dicabut oleh tombol kembali
      stack.splice(i, 1);
      // Ditutup cara lain: buang entrinya bila masih entri aktif dan tidak ada lapisan baru di
      // kedalaman yang sama. Navigasi yang sedang berjalan (Simpan pindah halaman) tidak
      // dibatalkan: bila ia sudah mendorong entri, entri sisa dilewati oleh `onPopState`.
      setTimeout(() => {
        if (stack.some((l) => l.depth === layer.depth)) return;
        if (depthOf(window.history.state) !== layer.depth) return;
        window.history.back();
      }, SETTLE_MS);
    };
  }, [open]);
}
