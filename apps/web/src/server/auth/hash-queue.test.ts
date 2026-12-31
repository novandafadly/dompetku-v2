import { describe, expect, it } from 'vitest';
import { QueueBusyError, WorkQueue } from './hash-queue';

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => {
    open = r;
  });
  return { promise, open };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 5));

describe('WorkQueue', () => {
  it('menjalankan paling banyak `concurrency` sekaligus, sisanya menunggu giliran (FIFO)', async () => {
    const q = new WorkQueue({ concurrency: 2, maxWaiting: 5, maxWaitMs: 1000 });
    const gates = [gate(), gate(), gate(), gate()];
    const started: number[] = [];
    const jobs = gates.map((g, i) =>
      q.run(async () => {
        started.push(i);
        await g.promise;
        return i;
      }),
    );
    await tick();
    expect(started).toEqual([0, 1]);
    expect(q.active).toBe(2);
    expect(q.pending).toBe(2);
    gates[0]?.open();
    await tick();
    expect(started).toEqual([0, 1, 2]);
    gates[1]?.open();
    gates[2]?.open();
    gates[3]?.open();
    expect(await Promise.all(jobs)).toEqual([0, 1, 2, 3]);
    expect(q.active).toBe(0);
    expect(q.pending).toBe(0);
  });

  it('antrean penuh: yang berikutnya langsung ditolak, yang sudah menunggu tetap dilayani', async () => {
    const q = new WorkQueue({ concurrency: 1, maxWaiting: 1, maxWaitMs: 1000 });
    const hold = gate();
    const first = q.run(() => hold.promise);
    const second = q.run(() => Promise.resolve('kedua'));
    await tick();
    await expect(q.run(() => Promise.resolve('ketiga'))).rejects.toBeInstanceOf(QueueBusyError);
    hold.open();
    await first;
    expect(await second).toBe('kedua');
  });

  it('menunggu lewat batas waktu: ditolak, slot tidak bocor, antrean tetap bisa dipakai', async () => {
    const q = new WorkQueue({ concurrency: 1, maxWaiting: 3, maxWaitMs: 30 });
    const hold = gate();
    const first = q.run(() => hold.promise);
    await expect(q.run(() => Promise.resolve(1))).rejects.toThrow(/timeout/);
    expect(q.pending).toBe(0);
    hold.open();
    await first;
    expect(q.active).toBe(0);
    expect(await q.run(() => Promise.resolve('lagi'))).toBe('lagi');
  });

  it('pekerjaan yang melempar galat melepas slot', async () => {
    const q = new WorkQueue({ concurrency: 1, maxWaiting: 1, maxWaitMs: 100 });
    await expect(q.run(() => Promise.reject(new Error('gagal')))).rejects.toThrow('gagal');
    expect(q.active).toBe(0);
    expect(await q.run(() => Promise.resolve('ok'))).toBe('ok');
  });
});
