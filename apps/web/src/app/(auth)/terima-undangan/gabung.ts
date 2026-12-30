'use server';

import { createHash } from 'node:crypto';
import type { Route } from 'next';
import { redirect, unstable_rethrow } from 'next/navigation';
import { authService, requireDataUser } from '@/server/auth/next';
import { joinPartner } from '@/server/ledger/keluar';

/**
 * Akun yang sudah ada menerima undangan pasangan (0175). Sesi penuh wajib; email sesi harus sama
 * dengan email undangan (dicek SQL: token tidak ada, email lain, kedaluwarsa = galat yang sama).
 * Gagal apa pun = pesan yang sama tanpa membocorkan keadaan akun lain.
 */
export async function gabungDenganAkunForm(formData: FormData): Promise<void> {
  const raw = formData.get('token');
  const token = typeof raw === 'string' ? raw.trim() : '';
  const state = await requireDataUser(true);
  if (state === null || token === '') redirect('/masuk');
  let ok = false;
  try {
    await joinPartner(
      { pools: authService().pools, userId: state.userId },
      createHash('sha256').update(token, 'utf8').digest(),
    );
    ok = true;
  } catch (e) {
    unstable_rethrow(e);
  }
  if (ok) redirect('/bersama/beranda' as Route);
  redirect(`/terima-undangan?t=${encodeURIComponent(token)}&status=tidak-bisa` as Route);
}
