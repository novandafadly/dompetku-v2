import { useEffect, useState } from 'react';

/**
 * Teks untuk wilayah `aria-live`: baru berubah setelah pengguna berhenti mengetik, supaya pembaca
 * layar tidak membacakan tiap ketikan. Nilai awal tidak diumumkan (sudah ada di halaman).
 */
export function useTertunda(teks: string, ms = 800): string {
  const [tertunda, setTertunda] = useState(teks);
  useEffect(() => {
    const id = setTimeout(() => {
      setTertunda(teks);
    }, ms);
    return () => {
      clearTimeout(id);
    };
  }, [teks, ms]);
  return tertunda;
}
