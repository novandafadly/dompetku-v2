import 'server-only';
import { amanStatus } from '@/features/beranda/aman-status';
import { withLedger } from './retry';
import type { LedgerCtx } from './write';

interface Hitungan {
  ada_dompet: boolean;
  sebelum: number;
  sesudah: number;
  per_hari: number;
  kurang: number;
  hari: number;
  sampai: string;
  avg_daily: number;
  overdue_bills: number;
}

/** Satu snapshot saat tombol ditekan. Harga tambahan tidak mengurangi cadangan wajib. */
export async function simulasiBeli(ctx: LedgerCtx, harga: number) {
  return withLedger(ctx.pools, ctx.userId, ctx.spaceId, async (c) => {
    const { rows } = await c.query<Hitungan>(
      `with simulasi as (
         select s.total as sebelum, s.total - $2::bigint as sesudah,
                s.days_left as hari, s.until as sampai
           from api.safe_to_spend(p_space_id => $1) s
       )
       select sim.*, greatest(sim.sesudah, 0::bigint) / sim.hari as per_hari,
              greatest(-sim.sesudah, 0::bigint) as kurang,
              p.avg_daily, p.overdue_bills,
              exists(select 1 from app.accounts a
                      where a.space_id = $1 and a.pocket = 'operasional'
                        and a.archived_at is null) as ada_dompet
         from simulasi sim cross join api.spend_pace(p_space_id => $1) p`,
      [ctx.spaceId, harga],
    );
    const r = rows[0];
    if (!r) throw new Error('Hasil simulasi kosong');
    if (!r.ada_dompet) return null;
    const { reason } = amanStatus(
      { aman: r.sesudah, perDay: r.per_hari },
      { avgDaily: r.avg_daily, overdueBills: r.overdue_bills },
    );
    return {
      sebelum: r.sebelum,
      sesudah: r.sesudah,
      perHari: r.per_hari,
      kurang: r.kurang,
      hari: r.hari,
      sampai: r.sampai,
      // Defisit dan tunggakan bisa terjadi bersamaan. Tampilkan keduanya di hasil.
      reason: r.overdue_bills > 0 ? { kind: 'overdue' as const, count: r.overdue_bills } : reason,
    };
  });
}
