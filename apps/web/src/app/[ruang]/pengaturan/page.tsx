import { notFound } from 'next/navigation';
import { isPrototype } from '@/server/env';
import { getReminderPrefs } from '@/server/ledger/reminders';
import { authService } from '@/server/auth/next';
import { getAccountClosure, getPaydayInfo, getUserSettings } from '@/server/ledger/settings';
import { ruangContext } from '../_real/context';
import { PengaturanReal } from '../_real/pengaturan';
import { titleFor } from '../route-title';

export const generateMetadata = titleFor('Pengaturan');

/**
 * Menu → Pengaturan hanya ada di mode nyata (prototipe: 404). Gerbang di page (`ruangContext` =
 * `requireDataUser()` → `resolveSpace`). Halaman ini tidak memuat data ruang; isinya form akun
 * dan tautan ke fitur yang sudah ada. Dirender per request, no-store.
 */
export default async function Page({ params }: { params: Promise<{ ruang: string }> }) {
  if (isPrototype()) notFound();
  const ctx = await ruangContext(params);
  const [settings, closure, reminders, payday, overview] = await Promise.all([
    getUserSettings(ctx),
    getAccountClosure(ctx),
    getReminderPrefs(ctx),
    getPaydayInfo(ctx),
    authService().adminOverview(ctx.userId),
  ]);
  return (
    <PengaturanReal
      ruang={ctx.ruang}
      settings={settings}
      closure={closure}
      reminders={reminders}
      payday={payday}
      admin={overview !== null}
    />
  );
}
