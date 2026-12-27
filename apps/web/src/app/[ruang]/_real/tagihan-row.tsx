import { formatRupiah } from '@dompetku/domain';
import { rowDivider, focusRing } from '@/components/ui/styles';
import { BillAmountColumn, BillBodyView } from '@/features/rencana/bill-row-view';
import { rowAction, type BillItem } from '@/features/rencana/bills';
import { BillBodyIsland, PayIsland, UnskipIsland } from './rencana-islands';

// Badan baris tagihan: ubin + nama + sub; kolom kanan (nominal + Bayar) di luar tombol.
export const BILL_BODY = `flex min-h-18 min-w-0 flex-[1_1_15rem] items-center gap-3 py-2.5 pr-2 pl-4 text-left hover-pointer:bg-hover active:bg-hover ${focusRing}`;

export function BillRowItem({ item }: { item: BillItem }) {
  const { occ, bill } = item;
  const action = rowAction(occ);
  const amount = occ?.amount ?? bill.amount;
  return (
    <li className={rowDivider} data-due={occ?.dueOn}>
      <div className="-mx-4 flex flex-wrap items-start">
        <BillBodyIsland billId={bill.billId} occurrenceId={occ?.occurrenceId} className={BILL_BODY}>
          <BillBodyView item={item} caret />
        </BillBodyIsland>
        <BillAmountColumn amount={occ?.skipped === true ? null : amount}>
          {occ !== null && action === 'bayar' ? (
            <PayIsland
              occurrenceId={occ.occurrenceId}
              billName={bill.name}
              amountText={formatRupiah(occ.amount)}
            />
          ) : null}
          {occ !== null && action === 'batalkan' ? (
            <UnskipIsland occurrenceId={occ.occurrenceId} billName={bill.name} />
          ) : null}
        </BillAmountColumn>
      </div>
    </li>
  );
}
