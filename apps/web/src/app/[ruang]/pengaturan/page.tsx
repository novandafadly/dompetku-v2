import { notFound } from 'next/navigation';
import { isPrototype } from '@/server/env';
import { getReminderPrefs } from '@/server/ledger/reminders';
import { authService, requestHeaders } from '@/server/auth/next';
import { getAccountClosure, getPaydayInfo, getUserSettings } from '@/server/ledger/settings';
import { getLeaveOverview, listArchives } from '@/server/ledger/keluar';
import { resolveSpace, SpaceNotFoundError } from '@/server/ledger/space';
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
  // Bersama yang masih berdua (keluar) dan jumlah arsip. Tanpa Bersama terbuka: tanpa kartu keluar.
  const sec = await authService().securityOverview(await requestHeaders());
  const archives = await listArchives(ctx);
  const leave = await resolveSpace(ctx.pools, ctx.userId, 'bersama')
    .then((s) => getLeaveOverview({ pools: ctx.pools, userId: ctx.userId, spaceId: s.spaceId }))
    .then((o) => (o.paired ? o : undefined))
    .catch((e: unknown) => {
      if (e instanceof SpaceNotFoundError) return undefined;
      throw e;
    });
  return (
    <PengaturanReal
      ruang={ctx.ruang}
      settings={settings}
      closure={closure}
      reminders={reminders}
      payday={payday}
      admin={overview !== null}
      leave={leave}
      archiveCount={archives.length}
      security={
        sec
          ? {
              ...sec,
              passkeys: sec.passkeys.map((p) => ({
                ...p,
                createdAt: p.createdAt?.toISOString() ?? null,
              })),
            }
          : undefined
      }
    />
  );
}
