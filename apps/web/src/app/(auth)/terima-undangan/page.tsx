import type { Route } from 'next';
import { Button } from '@/components/ui/button';
import { CheckCircleIcon } from '@/components/ui/icons/check-circle';
import { EyeIcon } from '@/components/ui/icons/eye';
import { EyeSlashIcon } from '@/components/ui/icons/eye-slash';
import { UsersThreeFillIcon } from '@/components/ui/icons/users-three-fill';
import { heroCard } from '@/components/ui/styles';
import { AuthText, AuthTitle } from '@/features/auth/auth-frame';
import { LinkButton } from '@/features/auth/link-button';
import { declineInvitationAction, resumeInvitationAction } from '@/server/auth/actions';
import { gabungDenganAkunForm } from './gabung';
import { authService, currentSession, requestHeaders } from '@/server/auth/next';
import { isPrototype } from '@/server/env';
import { INVALID_INVITE, InvalidLink, TOO_MANY_INVITE_TRIES } from '../_components/invalid-link';
import { param, type SearchParams } from '../_components/params';
import { TerimaUndanganPrototype } from '../_prototype/terima-undangan';

export default async function TerimaUndanganPage({ searchParams }: { searchParams: SearchParams }) {
  if (isPrototype()) return <TerimaUndanganPrototype />;
  const status = await param(searchParams, 'status');
  if (status === 'terlalu-sering') return <InvalidLink {...TOO_MANY_INVITE_TRIES} />;
  if (status === 'ditolak')
    return (
      <section role="status" className={`flex flex-col items-start gap-3 p-5 ${heroCard}`}>
        <span
          aria-hidden="true"
          className="flex size-12 items-center justify-center rounded-toast bg-surface-2 text-text-soft"
        >
          <CheckCircleIcon size={26} />
        </span>
        <h1 className="text-headline font-extrabold text-text">Undangan ditolak</h1>
        <p className="text-label font-medium text-pretty text-text-soft">
          Tautannya tidak berlaku lagi dan tidak ada akun yang dibuat. Pengundang akan melihat
          status Ditolak.
        </p>
      </section>
    );
  const token = await param(searchParams, 't');
  const gagal = status === 'tidak-bisa';
  // Intip undangan dibatasi per IP (20 per 10 menit): menebak token lewat halaman ini mahal.
  if (!(await authService().allowed('rl-undangan', await requestHeaders(), 20, 10 * 60)))
    return <InvalidLink {...TOO_MANY_INVITE_TRIES} />;
  const invite = await authService().peekInvitation(token);
  if (!invite) return <InvalidLink {...INVALID_INVITE} />;
  // JB-01: akun untuk email ini sudah dibuat dari tautan lama dan sedang masuk, belum selesai
  // diamankan: lanjutkan dengan tautan ini, bukan "Buat akun" (akan ditolak: akun sudah ada).
  const me = await currentSession();
  const resume =
    me !== null &&
    !me.provisioned &&
    me.emailVerified &&
    me.email.trim().toLowerCase() === invite.email.trim().toLowerCase();
  // 0175: akun yang sudah ada dan email-nya sama dengan undangan bergabung tanpa membuat akun baru.
  const join =
    me !== null &&
    me.provisioned &&
    me.email.trim().toLowerCase() === invite.email.trim().toLowerCase();
  return (
    <>
      <div aria-hidden="true" className="flex items-center gap-3">
        <span className="flex size-14 items-center justify-center rounded-full border border-border bg-bersama-tint text-bersama">
          <UsersThreeFillIcon size={26} weight="fill" />
        </span>
      </div>
      <AuthTitle>Kamu diundang ke ruang Bersama</AuthTitle>
      <AuthText>Undangan untuk {invite.email}. Akun dibuat dengan email ini.</AuthText>
      <ul className="flex flex-col gap-3 rounded-xl border border-hairline bg-surface p-4 text-body font-medium text-text-soft">
        <li className="flex items-start gap-2.5">
          <EyeIcon size={20} className="mt-0.5 shrink-0 text-bersama" />
          <span>Terlihat berdua: dompet, transaksi, dan rencana Bersama.</span>
        </li>
        <li className="flex items-start gap-2.5">
          <EyeSlashIcon size={20} className="mt-0.5 shrink-0 text-accent-text" />
          <span>Tidak pernah terlihat: isi ruang Pribadi masing-masing.</span>
        </li>
      </ul>
      {gagal ? (
        <p role="alert" className="text-body font-medium text-danger">
          Undangan ini tidak bisa diterima dengan akunmu sekarang. Kalau kamu masih tergabung di
          Bersama, keluar dulu dari Pengaturan, lalu buka tautan ini lagi.
        </p>
      ) : null}
      {join ? (
        <form action={gabungDenganAkunForm}>
          <input type="hidden" name="token" value={token} />
          <Button type="submit" size="lg" className="w-full">
            Gabung dengan akunku
          </Button>
        </form>
      ) : resume ? (
        <form action={resumeInvitationAction}>
          <input type="hidden" name="token" value={token} />
          <Button type="submit" size="lg" className="w-full">
            Lanjutkan mengamankan akun
          </Button>
        </form>
      ) : (
        <LinkButton href={`/buat-akun?t=${encodeURIComponent(token)}` as Route} size="lg">
          Terima undangan
        </LinkButton>
      )}
      <form action={declineInvitationAction}>
        <input type="hidden" name="token" value={token} />
        <Button type="submit" variant="text" className="w-full">
          Tolak undangan
        </Button>
      </form>
    </>
  );
}
