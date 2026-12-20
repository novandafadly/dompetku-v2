/**
 * Tombol SSR bisa diketuk sebelum React memasang pendengar klik. Simpan satu niat
 * buka, tanpa nominal atau data formulir. Hanya berlaku di dokumen dan rute awal.
 * CatatProvider mengambilnya sekali, sekaligus melepas pendengar sebelum interaksi
 * berikutnya ditangani React. Tidak menyiarkan ulang klik ke elemen lain.
 */
declare global {
  interface Window {
    __ambilCatat?: () => boolean;
  }
}

export const catatBootScript = `(() => {
  const awal = location.pathname;
  if (!/^\\/(pribadi|bersama)\\//.test(awal)) return;
  let buka = false;
  function ketuk(e) {
    if (e.target instanceof Element && e.target.closest('button[data-catat-trigger]')) {
      buka = true;
      e.stopPropagation();
    }
  }
  window.addEventListener('click', ketuk, true);
  window.__ambilCatat = () => {
    window.removeEventListener('click', ketuk, true);
    delete window.__ambilCatat;
    return buka && awal === location.pathname;
  };
})();`;
