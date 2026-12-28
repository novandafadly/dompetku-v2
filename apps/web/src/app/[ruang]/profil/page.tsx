import { notFound } from 'next/navigation';
import { requireDataUser } from '@/server/auth/next';
import { isPrototype } from '@/server/env';
import { getProfile, getUserSettings } from '@/server/ledger/settings';
import { ruangContext } from '../_real/context';
import { ProfilReal } from '../_real/profil';
import { titleFor } from '../route-title';

export const generateMetadata = titleFor('Profil');

/**
 * Menu → Profil hanya ada di mode nyata (prototipe: 404). Tingkat akun: nama panggilan, email,
 * warna Meong. Gerbang di page (`ruangContext` = `requireDataUser()` → `resolveSpace`); email
 * datang dari sesi pemanggil sendiri. Dirender per request, no-store.
 */
export default async function Page({ params }: { params: Promise<{ ruang: string }> }) {
  if (isPrototype()) notFound();
  const ctx = await ruangContext(params);
  const [session, profile, settings] = await Promise.all([
    requireDataUser(),
    getProfile(ctx),
    getUserSettings(ctx),
  ]);
  if (session === null || profile === null) notFound();
  return (
    <ProfilReal ruang={ctx.ruang} profile={profile} email={session.email} fur={settings.fur} />
  );
}
