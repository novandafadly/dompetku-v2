'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Tombol kembali (HP, gestur kembali, Alt+Panah kiri) menutup lapisan teratas saja: sheet, menu,
 * dialog konfirmasi. Kembali lagi baru pindah halaman.
 *
 * Cara kerja: tiap lapisan yang terbuka mendorong satu entri riwayat berisi `history.state` milik
 * Next ditambah penanda kedalaman (`__dkLayer`), tanpa mengubah URL. `popstate` yang mendarat di
 * kedalaman lebih rendah menutup lapisan di atasnya, dari yang teratas. Lapisan yang ditutup cara
 * lain (X, Esc, Simpan) meninggalkan entrinya sebagai entri mati: tidak pernah dibuang dengan
 * `history.back()`, karena itu bisa membatalkan navigasi Next yang tertunda (respons server lambat).
 * Entri mati dilewati saat orang menekan kembali dan dipakai lagi oleh lapisan berikutnya.
 */
const KEY = '__dkLayer';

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
let rawPush: History['pushState'] | null = null;
/**
 * Entri lapisan yang sudah ditutup cara lain tetapi masih entri aktif (menunggu dibuang). Kembali
 * dari entri itu melompati satu entri lagi, jadi satu tekanan kembali tetap meninggalkan halaman.
 */
let dead: { depth: number } | null = null;
/** Sedang melompati entri sisa dan entri halaman di bawahnya sesudah kembali dari entri lapisan mati. */
let skipping = false;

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
  (rawPush ?? window.history.pushState.bind(window.history))(stateWith(depth), '');
}

function onPopState() {
  const d = depthOf(window.history.state);
  if (dead !== null) {
    const was = dead;
    dead = null;
    // Kembali dari entri mati. Bila masih ada lapisan hidup di bawahnya (dialog di atas sheet
    // ditutup dengan Batal), mendarat di entri lapisan itu sendiri tidak menutupnya: lompat satu
    // entri lagi supaya lapisan teratas yang hidup tertutup, bukan halaman ditinggalkan.
    const top = stack.at(-1);
    if (d < was.depth && (top === undefined || d >= top.depth)) {
      skipping = top === undefined && d > 0;
      window.history.back();
      return;
    }
  }
  if (skipping) {
    // Entri mati lain dilewati; begitu mendarat di entri halaman asli, satu langkah lagi: entri
    // itu hanyalah halaman yang sama dengan entri mati yang baru ditinggalkan.
    if (!(d > 0 && stack.length === 0)) skipping = false;
    window.history.back();
    return;
  }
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
  rawPush = window.history.pushState.bind(window.history);
  const push = rawPush;
  window.history.pushState = (data: unknown, unused: string, url?: string | URL | null) => {
    dead = null; // entri mati tertinggal di bawah halaman baru; `onPopState` melewatinya
    push(data, unused, url);
  };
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
    if (dead !== null && depthOf(window.history.state) === dead.depth) {
      // Entri lapisan yang baru ditutup masih entri aktif: dipakai lagi, tidak menambah entri.
      dead = null;
      if (depthOf(window.history.state) !== layer.depth) {
        window.history.replaceState(stateWith(layer.depth), '');
      }
    } else {
      pushLayerEntry(layer.depth);
    }
    return () => {
      const i = stack.indexOf(layer);
      if (i < 0) return; // sudah dicabut oleh tombol kembali
      stack.splice(i, 1);
      // Ditutup cara lain: entrinya tinggal sebagai entri mati bila masih yang aktif. Tidak ada
      // `history.back()` di sini: navigasi Next yang tertunda akan ikut terbuang.
      if (depthOf(window.history.state) === layer.depth) dead = { depth: layer.depth };
    };
  }, [open]);
}
