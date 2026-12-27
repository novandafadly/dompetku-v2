import type { ProfileVM } from '@/features/profil/aturan';
import type { Ruang } from '@/features/ledger/types';
import type { Fur } from '@/components/ui/meong-fur';
import { ProfilBackIsland, ProfilFurIsland, ProfilNameIsland } from './profil-islands';

const WIDTH = 'flex flex-col gap-4 tablet:gap-5 laptop:max-w-180 laptop:pt-6';
const CARD = 'flex flex-col gap-3 rounded-2xl border border-hairline bg-surface p-4';

/**
 * Profil mode nyata (Server Component): nama panggilan, email (hanya dibaca), warna Meong. Email
 * hanya dirender untuk pemiliknya: datang dari sesi, tidak pernah dari data ruang atau pasangan.
 */
export function ProfilReal({
  ruang,
  profile,
  email,
  fur,
}: {
  ruang: Ruang;
  profile: ProfileVM;
  email: string;
  fur: Fur;
}) {
  return (
    <section className={WIDTH}>
      <ProfilBackIsland ruang={ruang} />
      <h1 className="text-headline font-extrabold text-text outline-none laptop:text-title-lg">
        Profil
      </h1>
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Nama</h2>
        <ProfilNameIsland initial={profile} />
      </div>
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Email</h2>
        <p data-profil-email="" className="text-body font-semibold break-all text-text">
          {email}
        </p>
        <p className="text-body text-text-soft">
          Dipakai untuk masuk dan menerima email dari DompetKu. Belum bisa diganti di sini.
        </p>
      </div>
      <div className={CARD}>
        <h2 className="text-title font-bold text-text">Warna Meong</h2>
        <ProfilFurIsland initial={fur} />
      </div>
    </section>
  );
}
