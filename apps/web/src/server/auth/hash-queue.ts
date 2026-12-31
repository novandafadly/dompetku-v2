/**
 * Antrean pendek untuk kerja CPU berat (verifikasi argon2 kode pemulihan, 10 hash per percobaan).
 * Bukan "satu saja, sisanya ditolak": penyerang yang membanjiri jalur ini tidak boleh menutupnya
 * untuk orang lain. Maka `concurrency` pekerjaan berjalan bersamaan, sisanya menunggu paling
 * lama `maxWaitMs` dan paling banyak `maxWaiting` yang menunggu; yang melewati batas ditolak
 * dengan QueueBusyError (pemanggil menjawab "sibuk" tanpa menghitungnya sebagai percobaan gagal).
 */

export class QueueBusyError extends Error {
  constructor(reason: 'full' | 'timeout') {
    super(`antrean hash sibuk: ${reason}`);
    this.name = 'QueueBusyError';
  }
}

export interface QueueOptions {
  concurrency: number;
  maxWaiting: number;
  maxWaitMs: number;
}

interface Waiter {
  start: () => void;
  timer: NodeJS.Timeout;
}

export class WorkQueue {
  private running = 0;
  private readonly waiting: Waiter[] = [];

  constructor(private readonly opts: QueueOptions) {}

  get pending(): number {
    return this.waiting.length;
  }

  get active(): number {
    return this.running;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.opts.concurrency) await this.wait();
    else this.running += 1;
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  /** Menunggu giliran; slot diserahkan langsung oleh release() (running tidak turun-naik). */
  private wait(): Promise<void> {
    if (this.waiting.length >= this.opts.maxWaiting)
      return Promise.reject(new QueueBusyError('full'));
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        start: resolve,
        timer: setTimeout(() => {
          const i = this.waiting.indexOf(waiter);
          if (i >= 0) this.waiting.splice(i, 1);
          reject(new QueueBusyError('timeout'));
        }, this.opts.maxWaitMs),
      };
      this.waiting.push(waiter);
    });
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) {
      clearTimeout(next.timer);
      next.start();
    } else {
      this.running -= 1;
    }
  }
}

/** Satu antrean per proses untuk verifikasi kode pemulihan. */
export const recoveryQueue = new WorkQueue({ concurrency: 2, maxWaiting: 8, maxWaitMs: 3000 });
