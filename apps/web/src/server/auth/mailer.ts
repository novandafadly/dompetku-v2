/**
 * Email transaksional lewat Resend (keputusan pemilik #5). Teks polos saja: tanpa HTML, tanpa
 * pelacak. Kunci API dari env (RESEND_API_KEY), tidak pernah di repo.
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(mail: Mail): Promise<void> {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: this.from,
        to: [mail.to],
        subject: mail.subject,
        text: mail.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // Isi respons tidak dicatat: bisa memuat alamat penerima.
    if (!res.ok) throw new Error(`Resend menolak email (HTTP ${String(res.status)})`);
  }
}

/** Pengganti di dev/tes: email tidak dikirim; tautan ditulis ke log server lokal. */
export class LogMailer implements Mailer {
  readonly sent: Mail[] = [];
  constructor(private readonly log = false) {}

  send(mail: Mail): Promise<void> {
    this.sent.push(mail);
    if (this.log) console.info(`[email tidak dikirim] ${mail.subject}\n${mail.text}`);
    return Promise.resolve();
  }
}

/** Hanya tes e2e auth (AUTH_EMAIL_FILE): satu JSON per baris, dibaca Playwright. */
export class FileMailer implements Mailer {
  constructor(private readonly path: string) {}

  async send(mail: Mail): Promise<void> {
    const { appendFile } = await import('node:fs/promises');
    await appendFile(this.path, `${JSON.stringify(mail)}\n`, { mode: 0o600 });
  }
}

const FOOTER = '\n\nSakuvo, aplikasi keuangan pribadi dan bersama.';

export const mails = {
  invitation(to: string, inviter: string, url: string): Mail {
    return {
      to,
      subject: `${inviter} mengundangmu ke Sakuvo`,
      text:
        `${inviter} mengundangmu ke ruang Bersama di Sakuvo.\n\n` +
        `Buka tautan ini dalam 72 jam:\n${url}\n\n` +
        'Tautan hanya bisa dipakai sekali. Jangan teruskan email ini ke orang lain. ' +
        `Kalau kamu tidak mengenal ${inviter}, abaikan email ini.` +
        FOOTER,
    };
  },
  betaInvitation(to: string, url: string, seats: 1 | 2): Mail {
    return {
      to,
      subject: 'Undangan membuat akun Sakuvo',
      text:
        'Kamu diundang membuat akun Sakuvo (uji coba terbatas).\n\n' +
        `Buka tautan ini dalam 7 hari:\n${url}\n\n` +
        (seats === 2
          ? 'Undangan ini menyisakan tempat untuk satu pasangan; kamu bisa mengundangnya setelah akunmu jadi. '
          : 'Undangan ini untuk satu akun. ') +
        'Tautan hanya bisa dipakai sekali. Jangan teruskan email ini ke orang lain. ' +
        'Kalau kamu tidak merasa diundang, abaikan email ini.' +
        FOOTER,
    };
  },
  /** Pemberitahuan pisah Bersama: hanya siapa dan kapan, tanpa isi keuangan. */
  separation(to: string, by: string, dateLabel: string): Mail {
    return {
      to,
      subject: 'Bersama di Sakuvo berpisah',
      text:
        `${by} mengakhiri Bersama denganmu di Sakuvo pada ${dateLabel}.\n\n` +
        'Bersama yang lama sekarang menjadi arsip yang bisa kamu baca dan ekspor, tetapi tidak bisa ' +
        'diubah. Kamu mendapat Bersama baru yang kosong, dan catatan Pribadimu tidak berubah.' +
        FOOTER,
    };
  },
  resetPassword(to: string, url: string): Mail {
    return {
      to,
      subject: 'Atur ulang kata sandi Sakuvo',
      text:
        'Ada permintaan atur ulang kata sandi untuk akun Sakuvo dengan email ini.\n\n' +
        `Tautan berlaku 30 menit:\n${url}\n\n` +
        'Setelah kata sandi diganti, semua perangkat dikeluarkan. Passkey dan aplikasi ' +
        'autentikator tetap aktif.\n\n' +
        'Bukan kamu yang meminta? Abaikan email ini; kata sandimu tidak berubah.' +
        FOOTER,
    };
  },
  verifyEmail(to: string, url: string): Mail {
    return {
      to,
      subject: 'Konfirmasi email Sakuvo',
      text:
        'Konfirmasi email ini untuk akun Sakuvo-mu.\n\n' +
        `Tautan berlaku 24 jam:\n${url}\n\n` +
        'Bukan kamu yang mendaftar? Abaikan email ini.' +
        FOOTER,
    };
  },
  recoveryCodeUsed(to: string): Mail {
    return {
      to,
      subject: 'Kode pemulihan Sakuvo baru saja dipakai',
      text:
        'Seseorang baru saja masuk ke akun Sakuvo-mu dengan kode pemulihan. ' +
        'Semua perangkat lain sudah dikeluarkan.\n\n' +
        'Kalau itu kamu, lanjutkan mendaftarkan passkey atau aplikasi autentikator baru.\n\n' +
        'Kalau bukan kamu, atur ulang kata sandi sekarang dari halaman Masuk dan beri tahu ' +
        'pasanganmu.' +
        FOOTER,
    };
  },
  /** Perubahan cara masuk dari Pengaturan: menyebut apa yang berubah dan apa yang dilakukan bila bukan pemiliknya. */
  factorRemoved(to: string, what: 'passkey' | 'autentikator'): Mail {
    return {
      to,
      subject: `${what === 'passkey' ? 'Passkey' : 'Aplikasi autentikator'} dihapus dari akun Sakuvo`,
      text:
        `${what === 'passkey' ? 'Satu passkey' : 'Aplikasi autentikator'} baru saja dihapus dari akun Sakuvo-mu.\n\n` +
        'Kalau itu kamu, tidak ada yang perlu dilakukan.\n\n' +
        'Kalau bukan kamu, atur ulang kata sandi sekarang dari halaman Masuk, lalu periksa cara masuk ' +
        'di Pengaturan dan keluarkan perangkat lain.' +
        FOOTER,
    };
  },
  factorAdded(to: string, what: 'passkey' | 'autentikator'): Mail {
    const label = what === 'passkey' ? 'Passkey baru' : 'Aplikasi autentikator';
    return {
      to,
      subject: `${label} ditambahkan ke akun Sakuvo`,
      text:
        `${label} baru saja ditambahkan ke akun Sakuvo-mu.\n\n` +
        'Kalau itu kamu, tidak ada yang perlu dilakukan.\n\n' +
        'Kalau bukan kamu, atur ulang kata sandi sekarang dari halaman Masuk, hapus cara masuk yang ' +
        'tidak kamu kenal di Pengaturan, dan keluarkan perangkat lain.' +
        FOOTER,
    };
  },
  recoveryCodesRegenerated(to: string): Mail {
    return {
      to,
      subject: 'Kode pemulihan Sakuvo dibuat ulang',
      text:
        'Kode pemulihan akun Sakuvo-mu baru saja dibuat ulang. Semua kode yang lama sudah hangus.\n\n' +
        'Kalau itu kamu, simpan kode baru di tempat aman.\n\n' +
        'Kalau bukan kamu, atur ulang kata sandi sekarang dari halaman Masuk dan keluarkan perangkat lain.' +
        FOOTER,
    };
  },
  otherSessionsRevoked(to: string): Mail {
    return {
      to,
      subject: 'Semua perangkat lain dikeluarkan dari akun Sakuvo',
      text:
        'Semua perangkat lain baru saja dikeluarkan dari akun Sakuvo-mu, dan nomor WhatsApp yang ' +
        'terhubung diputus.\n\n' +
        'Kalau itu kamu, tidak ada yang perlu dilakukan; masuk lagi di perangkat yang kamu pakai.\n\n' +
        'Kalau bukan kamu, atur ulang kata sandi sekarang dari halaman Masuk.' +
        FOOTER,
    };
  },
  passwordPaused(to: string): Mail {
    return {
      to,
      subject: 'Masuk dengan kata sandi dijeda 1 jam',
      text:
        'Ada 20 percobaan kata sandi yang salah untuk akun Sakuvo-mu. Masuk dengan kata ' +
        'sandi dijeda 1 jam.\n\n' +
        'Passkey dan kode pemulihan tetap bisa dipakai. Kalau bukan kamu yang mencoba, ' +
        'ganti kata sandi setelah masuk.' +
        FOOTER,
    };
  },
};
