import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { EnvelopeSimpleIcon } from '@/components/ui/icons/envelope-simple';
import { UsersThreeFillIcon } from '@/components/ui/icons/users-three-fill';
import { AuthText, AuthTitle } from '@/features/auth/auth-frame';
import { LinkButton } from '@/features/auth/link-button';
import { resumeBetaAction } from '@/server/auth/actions';
import { authService, currentSession, requestHeaders } from '@/server/auth/next';
import { isPrototype } from '@/server/env';
import { INVALID_BETA, InvalidLink, TOO_MANY_INVITE_TRIES } from '../_components/invalid-link';
import { param, type SearchParams } from '../_components/params';

/**
 * Landing undangan beta: hanya mengintip (tidak mengubah data). Semua keadaan tautan yang buruk
 * (salah, kedaluwarsa, dicabut, terpakai, email terdaftar atau tidak) memakai layar yang sama.
 */
export default async function GabungPage({ searchParams }: { searchParams: SearchParams }) {
  if (isPrototype()) notFound();
  const status = await param(searchParams, 'status');
  if (status === 'terlalu-sering') return <InvalidLink {...TOO_MANY_INVITE_TRIES} />;
  const token = await param(searchParams, 't');
  if (!(await authService().allowed('rl-undangan', await requestHeaders(), 20, 10 * 60)))
    return <InvalidLink {...TOO_MANY_INVITE_TRIES} />;
  const invite = await authService().peekBeta(token);
  if (!invite) return <InvalidLink {...INVALID_BETA} />;
  if (!invite.signupOpen)
    return (
      <>
        <AuthTitle>Pendaftaran sedang ditutup</AuthTitle>
        <AuthText>
          Undanganmu tetap tersimpan sampai kedaluwarsa. Buka tautan yang sama lagi nanti.
        </AuthText>
      </>
    );
  const me = await currentSession();
  const resume =
    me !== null &&
    !me.provisioned &&
    me.emailVerified &&
    me.email.trim().toLowerCase() === invite.email.trim().toLowerCase();
  return (
    <>
      <div aria-hidden="true" className="flex items-center gap-3">
        <span className="flex size-14 items-center justify-center rounded-full border border-border bg-bersama-tint text-bersama">
          <UsersThreeFillIcon size={26} weight="fill" />
        </span>
      </div>
      <AuthTitle>Kamu diundang membuat akun DompetKu</AuthTitle>
      <AuthText>
        <EnvelopeSimpleIcon size={18} className="mr-1.5 inline align-text-bottom" />
        Undangan untuk {invite.email}. Akun dibuat dengan email ini.
      </AuthText>
      <AuthText>
        Kamu akan membuat akun, mengamankannya, lalu memilih memakai DompetKu sendiri atau berdua
        dengan pasangan.
      </AuthText>
      {resume ? (
        <form action={resumeBetaAction}>
          <input type="hidden" name="t" value={token} />
          <Button type="submit" size="lg" className="w-full">
            Lanjutkan mengamankan akun
          </Button>
        </form>
      ) : (
        <LinkButton href={`/buat-akun?g=${encodeURIComponent(token)}` as Route} size="lg">
          Buat akun
        </LinkButton>
      )}
    </>
  );
}
