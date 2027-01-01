import type { Metadata } from 'next';
import { LegalPage, List, P, Section } from '@/features/legal/legal-page';

export const metadata: Metadata = { title: 'Syarat Layanan · Sakuvo' };

export default function Page() {
  return (
    <LegalPage title="Syarat Layanan" updated="1 Januari 2027">
      <Section title="1. Tentang layanan">
        <P>
          Sakuvo adalah aplikasi pencatat keuangan pribadi dan bersama yang dikelola pengelola
          Sakuvo, disebut “Sakuvo” atau “kami” di halaman ini. Dengan membuat akun atau memakai
          aplikasi, kamu menyetujui syarat ini dan Kebijakan Privasi.
        </P>
      </Section>
      <Section title="2. Akun">
        <List
          items={[
            'Kamu bertanggung jawab atas kerahasiaan kata sandi, kunci sandi, dan kode pemulihanmu, serta atas aktivitas di akunmu.',
            'Pendaftaran saat ini hanya lewat undangan. Beri tahu kami bila akunmu diakses pihak lain tanpa izin.',
            'Informasi yang kamu berikan harus benar dan terbaru.',
          ]}
        />
      </Section>
      <Section title="3. Cara memakai">
        <P>Kamu setuju tidak:</P>
        <List
          items={[
            'memakai aplikasi untuk melanggar hukum atau hak orang lain, termasuk pencucian uang dan penipuan;',
            'mencoba menembus keamanan, mengakses data pengguna lain, atau membebani layanan secara berlebihan;',
            'mengunggah konten berbahaya atau yang bukan hakmu pada lampiran struk.',
          ]}
        />
      </Section>
      <Section title="4. Isi ruang Bersama">
        <P>
          Ruang Bersama dibagi dengan anggota lain yang kamu undang. Anggota ruang dapat melihat dan
          mengubah isi ruang itu sesuai fitur aplikasi. Pilih anggota dengan hati-hati. Catatan yang
          kamu buat di Bersama tetap ada bila kamu menghapus akun.
        </P>
      </Section>
      <Section title="5. Bukan nasihat keuangan">
        <P>
          Sakuvo membantu mencatat dan melihat ringkasan. Angka seperti sisa aman, saran, dan
          analisis AI hanyalah alat bantu, bukan nasihat keuangan, pajak, atau hukum. Hasil AI dapat
          keliru; periksa sebelum kamu mengandalkannya. Harga saham yang kamu isi atau ambil dari
          sumber lain tidak dijamin akurat.
        </P>
      </Section>
      <Section title="6. Fitur WhatsApp">
        <P>
          Fitur catat lewat WhatsApp memakai perangkat lunak pihak ketiga yang tidak resmi. Layanan
          ini dapat berhenti sewaktu-waktu, dan akun WhatsApp yang terlibat dapat dibatasi oleh
          WhatsApp. Kami tidak bertanggung jawab atas pembatasan itu.
        </P>
        <P>
          Pengingat tagihan dan ajakan mencatat lewat WhatsApp hanya dikirim bila kamu menyalakannya
          sendiri, dan bisa dimatikan kapan saja. Pengingat adalah bantuan, bukan jaminan: pesan
          bisa terlambat, tidak sampai, atau terkirim lebih dari sekali, jadi tetap periksa
          tagihanmu di aplikasi.
        </P>
      </Section>
      <Section title="7. Ketersediaan dan data">
        <P>
          Kami berusaha menjaga layanan tetap berjalan dan datamu aman, tetapi tidak menjamin
          layanan tanpa gangguan. Kami menyimpan cadangan berkala. Kamu dapat mengekspor datamu
          kapan saja dari halaman Laporan; simpan salinanmu sendiri untuk catatan penting. Sakuvo
          masih dalam tahap beta dan tidak menjamin layanan selalu aktif: layanan bisa terganggu
          atau berhenti sewaktu-waktu.
        </P>
      </Section>
      <Section title="8. Biaya">
        <P>
          Selama beta, Sakuvo gratis dan tidak ada pengembalian dana karena kamu tidak membayar apa
          pun. Bila kelak ada biaya, kami umumkan lebih dulu sesuai bagian 11.
        </P>
      </Section>
      <Section title="9. Penghentian">
        <P>
          Kamu dapat menghapus akunmu kapan saja di Pengaturan (dengan masa tenggang 30 hari seperti
          dijelaskan di Kebijakan Privasi). Kami dapat menangguhkan atau menutup akun yang melanggar
          syarat ini atau membahayakan layanan atau pengguna lain.
        </P>
      </Section>
      <Section title="10. Batas tanggung jawab">
        <P>
          Sepanjang diizinkan hukum, layanan disediakan apa adanya, tanpa jaminan selalu aktif atau
          bebas kesalahan. Sakuvo adalah alat pencatat, bukan nasihat keuangan, pajak, atau hukum,
          dan keputusan keuanganmu tetap tanggung jawabmu. Kami tidak bertanggung jawab atas
          kerugian tidak langsung atau keputusan yang kamu ambil berdasarkan angka di aplikasi.
        </P>
      </Section>
      <Section title="11. Perubahan, hukum, dan kontak">
        <P>
          Kami dapat memperbarui syarat ini; perubahan penting diumumkan sebelum berlaku. Hukum yang
          berlaku: hukum Republik Indonesia. Bila ada perselisihan, kita selesaikan dulu dengan
          musyawarah. Pertanyaan dan keluhan: hello@sakuvo.id; kami membalas dalam 3x24 jam.
        </P>
      </Section>
    </LegalPage>
  );
}
