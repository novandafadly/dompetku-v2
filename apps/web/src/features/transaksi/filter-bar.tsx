import type { Route } from 'next';
import Link from 'next/link';
import { buttonClass } from '@/components/ui/button';
import { FieldLabel, fieldShell } from '@/components/ui/field';
import { CaretDownIcon } from '@/components/ui/icons/caret-down';
import { MagnifyingGlassIcon } from '@/components/ui/icons/magnifying-glass';
import type { AccountVM, CategoryVM } from '@/features/ledger/types';
import { isFilterActive, SEARCH_MAX, type TransaksiFilter } from '@/server/ledger/transaksi-filter';

const SELECT =
  'h-12 w-full min-w-0 appearance-none truncate rounded-lg border border-border bg-bg pr-9 pl-3.5 text-body font-medium text-text hover-pointer:bg-hover';

/**
 * Cari dan filter Transaksi mode nyata (Server Component, tanpa JS klien): formulir GET ke halaman
 * yang sama, jadi hasilnya bisa ditautkan dan tombol Kembali bekerja. Teks cari mencocokkan
 * keterangan, kategori, dan nama dompet; kategori dan dompet memilih satu; rentang tanggal
 * menggantikan batas bulan untuk daftar. Panel filter terbuka bila salah satunya aktif.
 * Komponen prototipe `filters.tsx` (state klien atas data demo) sengaja tidak dipakai: ia
 * menambah JS muat awal dan memfilter di klien, sedangkan di sini penyaringan terjadi di SQL.
 */
export function FilterBar({
  action,
  filter,
  month,
  hidden,
  categories,
  accounts,
  today,
  clearHref,
}: {
  action: Route;
  filter: TransaksiFilter;
  /** `?bulan=` yang ikut terkirim (kosong = bulan berjalan, tidak ditulis). */
  month: string | undefined;
  /** Parameter tersimpan lain (mis. `theme`) yang ikut terkirim. */
  hidden: [string, string][];
  categories: CategoryVM[];
  accounts: AccountVM[];
  today: string;
  clearHref: Route;
}) {
  const advanced =
    filter.categoryId !== undefined ||
    filter.accountId !== undefined ||
    filter.from !== undefined ||
    filter.to !== undefined;
  const expense = categories.filter((c) => c.type === 'expense');
  const income = categories.filter((c) => c.type === 'income');
  const label = (c: CategoryVM) => (c.parentId === null ? c.name : `– ${c.name}`);
  return (
    <form
      method="get"
      action={action}
      role="search"
      aria-label="Cari transaksi"
      className="flex flex-col gap-3"
    >
      {month === undefined ? null : <input type="hidden" name="bulan" value={month} />}
      {hidden.map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="flex gap-2">
        <div className={`${fieldShell(false, 'sm')} min-w-0 flex-1 px-3.5`}>
          <MagnifyingGlassIcon size={18} className="shrink-0 text-text-muted" />
          <label htmlFor="trx-q" className="sr-only">
            Cari transaksi
          </label>
          <input
            id="trx-q"
            name="q"
            type="search"
            maxLength={SEARCH_MAX}
            defaultValue={filter.q ?? ''}
            placeholder="Cari keterangan, kategori, dompet"
            className="min-w-0 flex-1 bg-transparent text-body font-medium text-text outline-none placeholder:text-text-muted"
          />
        </div>
        <button type="submit" className={buttonClass('primary', 'sm')}>
          Cari
        </button>
      </div>
      <details open={advanced} className="rounded-lg border border-hairline bg-surface px-3.5 py-2">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between text-label font-bold text-text">
          Filter
          <CaretDownIcon size={16} weight="bold" className="text-text-soft" />
        </summary>
        <div className="flex flex-col gap-3 pt-2 pb-2">
          <div className="grid gap-3 tablet:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <FieldLabel htmlFor="trx-kategori">Kategori</FieldLabel>
              <select
                id="trx-kategori"
                name="kategori"
                defaultValue={filter.categoryId ?? ''}
                className={SELECT}
              >
                <option value="">Semua kategori</option>
                {expense.length > 0 ? (
                  <optgroup label="Pengeluaran">
                    {expense.map((c) => (
                      <option key={c.id} value={c.id}>
                        {label(c)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {income.length > 0 ? (
                  <optgroup label="Pemasukan">
                    {income.map((c) => (
                      <option key={c.id} value={c.id}>
                        {label(c)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <FieldLabel htmlFor="trx-dompet">Dompet</FieldLabel>
              <select
                id="trx-dompet"
                name="dompet"
                defaultValue={filter.accountId ?? ''}
                className={SELECT}
              >
                <option value="">Semua dompet</option>
                {accounts
                  .filter((a) => a.pocket !== 'patungan')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.archived ? ' (diarsipkan)' : ''}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <FieldLabel htmlFor="trx-dari">Dari tanggal</FieldLabel>
              <div className={`${fieldShell(false)} px-3.5`}>
                <input
                  id="trx-dari"
                  name="dari"
                  type="date"
                  min="2000-01-01"
                  max={today}
                  defaultValue={filter.from ?? ''}
                  className="min-h-11 w-full min-w-0 bg-transparent text-label font-medium text-text outline-none"
                />
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <FieldLabel htmlFor="trx-sampai">Sampai tanggal</FieldLabel>
              <div className={`${fieldShell(false)} px-3.5`}>
                <input
                  id="trx-sampai"
                  name="sampai"
                  type="date"
                  min="2000-01-01"
                  max={today}
                  defaultValue={filter.to ?? ''}
                  className="min-h-11 w-full min-w-0 bg-transparent text-label font-medium text-text outline-none"
                />
              </div>
            </div>
          </div>
          <p className="text-meta font-medium text-text-muted">
            Rentang tanggal menggantikan pilihan bulan untuk daftar; ringkasan tetap per bulan.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={buttonClass('secondary', 'sm')}>
              Terapkan
            </button>
          </div>
        </div>
      </details>
      {isFilterActive(filter) ? (
        <Link href={clearHref} className={`${buttonClass('text', 'sm')} self-start`} scroll={false}>
          Atur ulang
        </Link>
      ) : null}
    </form>
  );
}
