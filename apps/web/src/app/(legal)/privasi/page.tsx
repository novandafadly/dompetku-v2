import type { Metadata } from 'next';
import { LegalPage, List, P, Section, Todo } from '@/features/legal/legal-page';

export const metadata: Metadata = { title: 'Kebijakan Privasi · DompetKu' };

/**
 * Kebijakan Privasi: isi mengikuti perilaku nyata aplikasi (migrasi 0001-0155, docs/ops).
 * Setiap perubahan fitur yang menyentuh data pribadi wajib memperbarui halaman ini.
 */
export default function Page() {
  return (
    <LegalPage title="Kebijakan Privasi" updated="30 Desember 2026">
      <Section title="1. Siapa kami">
        <P>
          DompetKu adalah aplikasi pencatat keuangan pribadi dan bersama (pasangan atau keluarga).
          Pengendali data pribadi: <Todo>ISI PEMILIK: nama pemilik atau badan usaha</Todo>, alamat{' '}
          <Todo>ISI PEMILIK: alamat</Todo>, kontak <Todo>ISI PEMILIK: email kontak privasi</Todo>.
        </P>
      </Section>
      <Section title="2. Data yang kami proses">
        <List
          items={[
            'Daftar tunggu beta Sakuvo: kami menggunakan email untuk kode konfirmasi, kabar dan undangan beta sesuai persetujuanmu. Saat kamu meminta kode, kami menyimpan sidik alamat dan kode, halaman asal, serta pilihan Sendiri atau Berdua untuk membatasi pengiriman dan menyiapkan undangan. Kode berlaku 30 menit. Sidik dibuang paling lambat sehari sesudah satu jam lewat.',
            'Setelah konfirmasi kami menyimpan alamat email, pilihan Sendiri atau Berdua, halaman asal, waktu persetujuan dan konfirmasi serta versi persetujuan. Alamat dihapus paling lambat 6 bulan sesudah konfirmasi terakhir, atau lebih awal bila kamu berhenti atau alamat itu sudah dipakai membuat akun. Mendaftar ulang memakai pilihan terbaru dan memulai ulang masa 6 bulan. Untuk menarik persetujuan, pilih Berhenti di /beta lalu konfirmasikan kode. Alamat dihapus dari daftar tunggu tanpa mengubah akun aplikasi.',
            'Akun: nama panggilan (bisa kamu ganti sendiri di Menu > Profil; pasangan di ruang Bersama melihatnya), alamat email, kata sandi (disimpan sebagai hash, tidak pernah sebagai teks), kunci sandi (passkey), rahasia autentikasi dua langkah, dan kode pemulihan (disimpan sebagai hash).',
            'Data keuangan yang kamu catat: transaksi (jumlah, tanggal, kategori, catatan), dompet dan saldo, tagihan, anggaran, tujuan tabungan, utang dan piutang beserta nama kontak yang kamu tulis, patungan, trip, aset dan saham, serta foto struk bila kamu mengunggahnya. Foto digambar ulang di browsermu sebelum dikirim, jadi lokasi GPS dan jenis ponsel di dalam foto tidak ikut tersimpan.',
            'Undangan: alamat email yang diundang (pengelola layanan untuk uji coba terbatas, atau pasanganmu ke ruang Bersama) disimpan bersama tanda tautan undangan dalam bentuk hash, dengan masa berlaku (7 hari untuk undangan akun, 72 jam untuk undangan pasangan); tautan hanya bisa dipakai sekali. Pengelola layanan melihat email, pilihan Sendiri/Berdua, dan status undangan, tidak melihat data keuangan siapa pun lewat layar itu. Undangan yang tidak dipakai (kedaluwarsa atau dicabut) kehilangan alamat emailnya 30 hari sesudahnya, dan alamat emailmu di undangan ikut diganti saat akunmu dihapus.',
            'Data ruang bersama: isi ruang Bersama terlihat oleh anggota ruang itu (misalnya pasanganmu). Nama panggilanmu tampil pada catatan yang kamu buat.',
            'Bersama yang berakhir: bila salah satu dari kalian keluar (atau meminta hapus akun), Bersama lama dibekukan menjadi arsip yang tetap bisa dibaca dan diekspor oleh kalian berdua, tidak bisa diubah, dan masing-masing mendapat Bersama baru yang kosong. Pasangan diberi tahu lewat email dan Beranda, hanya siapa yang mengakhiri dan tanggalnya. Arsip dihapus setelah kedua orang menghapus akunnya; sebelum itu nama orang yang sudah menghapus akun tampil sebagai Pengguna terhapus.',
            'Review berdua di ruang Bersama: kesepakatan setoran (angka per orang dan catatan pendek yang kamu tulis) dilihat dan bisa disetujui pasanganmu, lalu disimpan sebagai data ruang bersama. Review ini hanya membaca ruang Bersama; saldo, pemasukan, dan belanja di ruang Pribadimu tidak ikut. Bila salah satu dari kalian memakai mode Sendiri, layar review memberi tahu bahwa mode itu penyebab Review berdua belum tampil, tanpa menyebut siapa.',
            'Nomor WhatsApp, hanya bila kamu menghubungkannya untuk mencatat dan bertanya lewat WhatsApp. Database DompetKu tidak menyimpan isi pesan: yang tersimpan hanya pengenal pesan (di-hash) dan status pemrosesan, dihapus otomatis setelah 14 hari. Perangkat lunak OpenWA di server yang sama, yang menjembatani WhatsApp, menyimpan teks pesan yang kamu kirim dan balasan bot selama 7 hari sebelum dihapus otomatis. Balasan perintah saldo dan aman, yang memuat angka saldo, lewat jalur yang sama dan ikut tersimpan 7 hari. Foto, suara, video, dan dokumen yang kamu kirim ke bot tidak dibaca dan tidak dicatat DompetKu (bot hanya membalas bahwa itu belum bisa dibaca), tetapi OpenWA dapat ikut menyimpannya sementara.',
            'Pengingat tagihan lewat WhatsApp, hanya bila kamu menyalakannya sendiri di Menu > WhatsApp (bawaannya mati). Pesannya memuat nama tagihan, jenis ruang (Pribadi atau Bersama), dan tanggal jatuh tempo, serta nominal bila kamu tidak mematikan pilihan "Tampilkan nominal tagihan"; nama tagihan tetap terlihat walau nominal disembunyikan. Pesan dikirim lewat OpenWA, perangkat lunak tidak resmi yang menyimpan teks pesan 7 hari. Database DompetKu hanya menyimpan antrean pengiriman tanpa isi pesan (status, tanggal, kode galat), dihapus setelah 30 hari. Ajakan mencatat, juga hanya bila kamu menyalakannya sendiri (bawaannya mati): satu pesan pukul 19.30 WIB yang memuat tanggal catatan terakhirmu dan tidak memuat nominal atau nama tagihan, dikirim sekali sampai kamu mencatat lagi. Matikan kapan saja di Menu > WhatsApp atau dengan membalas stop; memutus atau mengganti nomor juga mematikannya.',
            'Data teknis keamanan: alamat IP dan jenis peramban pada peristiwa masuk, keluar, dan perubahan keamanan (log audit, dihapus setelah 1 tahun), serta sesi masuk aktif.',
            'Metrik pemakaian tanpa nominal: jumlah ketukan dan durasi saat mencatat, untuk memperbaiki aplikasi.',
          ]}
        />
      </Section>
      <Section title="3. Untuk apa data dipakai">
        <P>
          Menjalankan fitur yang kamu pakai (mencatat, melaporkan, mengingatkan tagihan, berbagi
          dengan pasangan), mengamankan akun, mencegah penyalahgunaan, dan memenuhi kewajiban hukum.
          Kami tidak menjual data, tidak menampilkan iklan, dan tidak memakai pelacak iklan atau
          analitik pihak ketiga.
        </P>
        <P>
          Dasar pemrosesan: pelaksanaan layanan yang kamu minta, persetujuanmu (misalnya fitur AI
          dan WhatsApp yang kamu aktifkan sendiri), dan kepentingan sah untuk keamanan.
        </P>
      </Section>
      <Section title="4. Pihak ketiga dan fitur opsional">
        <List
          items={[
            'Hosting: server aplikasi dan basis data berjalan di infrastruktur Oracle Cloud (OCI), cadangan di Object Storage OCI wilayah Batam, Indonesia.',
            'Email: pengiriman email verifikasi, pemulihan dan daftar tunggu beta lewat Resend. Resend menerima alamat email tujuan dan isi email transaksional.',
            'Pemeriksaan kata sandi bocor: saat membuat kata sandi, 5 karakter awal hash SHA-1 dikirim ke layanan Have I Been Pwned (k-anonymity); kata sandi tidak pernah dikirim.',
            'Catat lewat WhatsApp: memakai perangkat lunak OpenWA yang tidak resmi dari WhatsApp. Pesanmu dan balasan bot, termasuk angka saldo yang kamu tanyakan, melewati WhatsApp dan server kami. Fitur ini opsional, dan akun WhatsApp pemakai maupun bot dapat dibatasi oleh WhatsApp. Gunakan atas kesadaran risiko itu.',
            'Fitur AI (Ketik cepat, Baca struk dari foto, dan Analisis AI), hanya bila kamu memakainya dan dinyalakan pemilik: teks yang kamu ketik untuk Ketik cepat, foto struk yang kamu pilih untuk Baca struk (hanya saat kamu menekan tombol Baca struk; foto digambar ulang di browsermu tanpa data lokasi atau metadata kamera, lalu dikirim sekali ke penyedia dan tidak disimpan oleh kami untuk keperluan itu; selain gambar, hanya tanggal hari ini dan nama kategori pengeluaran ruang itu yang menyertainya), atau angka ringkasan periode (total pemasukan, pengeluaran, dan kategori teratas, tanpa catatan transaksi, nama kontak, atau nama dompet) untuk Analisis AI, dikirim ke penyedia model (Google Gemini atau Anthropic Claude) untuk diproses. Hasil selalu perlu kamu konfirmasi sebelum tersimpan.',
            'Foto struk yang kamu tempelkan ke transaksi disimpan terenkripsi di basis data kami. Memilih foto saja tidak mengirimnya ke penyedia AI; foto baru dikirim ke Google Gemini atau Anthropic Claude saat kamu menekan Baca struk, dan hasilnya hanya mengisi formulir sampai kamu menyimpan. Penyedia AI memproses foto itu menurut ketentuan mereka sendiri.',
          ]}
        />
      </Section>
      <Section title="5. Penyimpanan, keamanan, dan cadangan">
        <P>
          Koneksi memakai HTTPS. Foto struk dienkripsi (AES-256-GCM). Akses basis data dibatasi per
          pengguna di tingkat basis data, dan akses administrator tercatat. Cadangan basis data
          terenkripsi disimpan di Object Storage OCI: cadangan harian dipertahankan sekitar 35 hari
          dan cadangan bulanan sekitar 400 hari.
        </P>
        <P>
          Kamu dapat memakai aplikasi sebagai PWA; halaman yang pernah dibuka dapat di-cache di
          perangkatmu untuk dibaca tanpa jaringan, dan cache itu dibersihkan saat kamu keluar.
        </P>
      </Section>
      <Section title="6. Penghapusan akun">
        <P>
          Di Pengaturan, kamu dapat meminta penghapusan akun. Akun masuk masa tenggang 30 hari,
          semua sesi dan nomor WhatsApp diputus, dan kamu bisa membatalkannya dengan masuk lagi.
          Sesudah 30 hari, seluruh isi ruang Pribadimu dihapus, kredensial dan data pemakaianmu
          dibuang, dan email serta namamu dianonimkan.
        </P>
        <P>
          Catatan yang kamu buat di ruang Bersama tetap ada untuk anggota lain dan tampil sebagai
          Pengguna terhapus. Salinan di cadangan sistem tidak dihapus satu per satu; salinan itu
          hilang sendiri sesuai masa simpan cadangan di atas (paling lama sekitar 400 hari). Akun
          pemilik aplikasi tidak dapat dihapus lewat Pengaturan.
        </P>
      </Section>
      <Section title="7. Hak-hakmu (UU Pelindungan Data Pribadi)">
        <P>
          Kamu berhak mengakses dan memperoleh salinan datamu (ekspor CSV atau PDF dari halaman
          Laporan), memperbaiki data yang keliru, menghapus data, menarik persetujuan, mengajukan
          keberatan atas pemrosesan tertentu, dan mengajukan pengaduan. Kirim permintaan ke{' '}
          <Todo>ISI PEMILIK: email kontak privasi</Todo>; kami menanggapi dalam{' '}
          <Todo>ISI PEMILIK: batas waktu respons</Todo>.
        </P>
      </Section>
      <Section title="8. Anak-anak">
        <P>
          Aplikasi ini ditujukan untuk orang dewasa. Kami tidak sengaja memproses data anak tanpa
          persetujuan orang tua atau wali.
        </P>
      </Section>
      <Section title="9. Pemberitahuan insiden">
        <P>
          Bila terjadi kegagalan pelindungan data yang berisiko bagimu, kami memberi tahu kamu dan
          pihak berwenang sesuai ketentuan yang berlaku.
        </P>
      </Section>
      <Section title="10. Perubahan kebijakan">
        <P>
          Perubahan penting diumumkan di aplikasi atau lewat email sebelum berlaku. Tanggal di atas
          menunjukkan versi terbaru.
        </P>
      </Section>
    </LegalPage>
  );
}
