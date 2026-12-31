# Serah-terima: Keamanan masuk (CY-01, CY-04, CY-05)

Branch `claude/keamanan-masuk`. Tanpa migrasi, tanpa env baru, tanpa langkah VM. Merge = deploy biasa.

## Yang berubah

| Butir | Perubahan | Berkas utama |
| --- | --- | --- |
| CY-04 | Jenis batas `passkey-gagal` (per IP, hanya kegagalan), tanpa audit untuk permintaan yang ditolak jeda | `throttle.ts`, `service.ts` (`passkeySignIn`) |
| CY-05 | Antrean argon2 (`hash-queue.ts`), `crypto.argon2` bila ada | `hash-queue.ts`, `recovery-codes.ts`, `service.ts` (`recoverySignIn`) |
| CY-01 | Keamanan akun di Pengaturan, penghapusan atomik, pulih → wajib kode baru, tawaran hapus cara masuk lama | `factors.ts`, `service.ts`, `policy.ts`, `actions.ts`, `pengaturan-client.tsx`, `amankan-real.tsx` |

## Tes

- Unit: `hash-queue.test.ts`, `recovery-codes.test.ts` (setara native vs JS di Node 24).
- Integrasi: `src/server/auth/__int__/keamanan.int.test.ts` (24 tes, termasuk balapan dua penghapusan faktor terakhir, 12 putaran).
- e2e: `tests/e2e-auth/auth.spec.ts`, tes "pulih lalu autentikator baru".
- Bukti negatif: tanpa `FOR UPDATE` tes balapan gagal; tanpa pemeriksaan sisa faktor 4 tes gagal; tanpa `recoveryPending` di kebijakan 2 tes gagal.

## Langkah pemilik

Tidak ada. Setelah deploy, orang yang hanya punya satu faktor tidak akan bisa menghapusnya; itu disengaja.
