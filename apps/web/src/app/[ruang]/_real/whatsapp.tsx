import { ErrorState, EmptyState } from '@/components/ui/state';
import type { Ruang } from '@/features/ledger/types';
import { WA_TITLE_ID } from '@/features/wa/ids';
import type { WaLinkStatus } from '@/server/wa/link';
import type { WaReminderState } from '@/server/wa/reminders';
import { RetryIsland } from './transaksi-islands';
import { WhatsappBackIsland, WhatsappManagerIsland } from './whatsapp-islands';

/** Lebar isi seperti Kategori: satu kolom, laptop maks 720. */
const WA_WIDTH = 'flex flex-col gap-3 tablet:gap-4 laptop:max-w-180 laptop:pt-6';

function WaHeader({ ruang }: { ruang: Ruang }) {
  return (
    <>
      <WhatsappBackIsland ruang={ruang} />
      <h1
        id={WA_TITLE_ID}
        tabIndex={-1}
        className="text-headline font-extrabold text-text outline-none laptop:text-title-lg"
      >
        WhatsApp
      </h1>
    </>
  );
}

/**
 * WhatsApp mode nyata (Server Component). Fitur mati = keadaan tenang tanpa tombol Hubungkan;
 * selain itu pulau klien menerima status yang nomornya sudah disamarkan di server.
 */
export function WhatsappReal({
  ruang,
  status,
  reminders,
}: {
  ruang: Ruang;
  status: WaLinkStatus;
  reminders: WaReminderState | null;
}) {
  return (
    <section className={WA_WIDTH}>
      <WaHeader ruang={ruang} />
      {status.state === 'nobot' ? (
        <EmptyState
          art="fitur-whatsapp"
          title="Nomor bot belum diatur."
          description="Hubungi pemilik DompetKu untuk mengisinya, lalu kembali ke sini."
        />
      ) : status.state === 'off' ? (
        <EmptyState
          art="fitur-whatsapp"
          title="Catat lewat WhatsApp belum aktif."
          description="Fitur ini belum dinyalakan di server DompetKu. Setelah dinyalakan, nomormu bisa dihubungkan dari sini."
        />
      ) : (
        <WhatsappManagerIsland status={status} reminders={reminders} />
      )}
    </section>
  );
}

/** Gagal muat (galat loader ditangkap page): salinan tetap + Coba lagi. */
export function WhatsappFailed({ ruang }: { ruang: Ruang }) {
  return (
    <section className={WA_WIDTH}>
      <WaHeader ruang={ruang} />
      <ErrorState
        title="Status WhatsApp belum bisa dimuat."
        description="Periksa koneksi lalu coba lagi."
        actions={<RetryIsland />}
      />
    </section>
  );
}
