/** Kunci pilihan Pengaturan > Pintasan papan ketik (WCAG 2.1.4); nilai `off` mematikan. */
export const SHORTCUT_KEY = 'dompetku-pintasan';

export function shortcutEnabled(): boolean {
  return !document.documentElement.hasAttribute('data-pintasan');
}

/**
 * Disimpan di perangkat ini seperti tema, dan ditulis ke `<html data-pintasan>` yang dibaca
 * `shouldOpenCatat` (skrip kepala mengisinya lebih dulu, `themeBootScript`).
 */
export function setShortcutEnabled(on: boolean): void {
  if (on) document.documentElement.removeAttribute('data-pintasan');
  else document.documentElement.setAttribute('data-pintasan', 'off');
  try {
    if (on) localStorage.removeItem(SHORTCUT_KEY);
    else localStorage.setItem(SHORTCUT_KEY, 'off');
  } catch {
    // Penyimpanan diblokir: pilihan berlaku sampai halaman dimuat ulang.
  }
}
