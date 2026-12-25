// Semua contoh hanya dalam memori. Nilai awal dari prototipe 25 November 2026.
const el = (id) => document.getElementById(id),
  uang = (n) => 'Rp' + n.toLocaleString('id-ID'),
  ic = (n) =>
    '<span class="ikon" aria-hidden="true" style="--ikon:url(../../../../apps/web/public/meong/glyph/' +
    n +
    '.svg)"></span>',
  gambar = (n, cls = '') =>
    '<img alt="" class="' + cls + '" src="../../../../apps/web/public/meong/' + n + '.svg">',
  tombol = (a, t, k = '', attr = '') =>
    '<button type="button" class="' + k + '" data-aksi="' + a + '" ' + attr + '>' + t + '</button>',
  aman = (t) => {
    // Escape lewat DOM: teks diubah menjadi node teks, lalu dibaca kembali sebagai HTML.
    const simpul = document.createElement('div');
    simpul.textContent = String(t);
    return simpul.innerHTML;
  },
  nama = ['Pribadi', 'Bersama'],
  ruangKunci = ['pribadi', 'bersama'];
const kategori = [
  [
    ['Kopi & Camilan', 'kopi-camilan'],
    ['Makan Siang & Minum', 'makan-siang-minum'],
    ['Transportasi', 'transportasi'],
    ['Belanja', 'belanja'],
    ['Hiburan', 'hiburan'],
    ['Cicilan & Tagihan', 'cicilan-tagihan'],
  ],
  [
    ['Belanja Dapur', 'belanja-dapur'],
    ['Makan di Luar', 'makan-di-luar'],
    ['Sayur & Buah', 'sayur-buah'],
    ['Listrik & Air', 'listrik-air'],
    ['Bensin & Parkir', 'bensin-parkir'],
    ['Internet', 'internet'],
  ],
];
const akun = [
  [
    ['BCA', 12299000, 'dompet-bank'],
    ['Tunai', 971500, 'dompet-tunai'],
  ],
  [['Kas Rumah', 6461500, 'dompet-bank']],
];
const contoh = [
  [
    ['Kopi sore (QRIS)', 'BCA', 22000, 'kopi-camilan', 'Hari ini'],
    ['Warung makan', 'BCA', 70500, 'makan-siang-minum', 'Hari ini'],
    ['Camilan', 'Tunai', 28500, 'kopi-camilan', 'Hari ini'],
    ['Gaji bulanan', 'BCA', -12000000, 'gaji', 'Hari ini'],
    ['Tol & parkir', 'BCA', 51500, 'transportasi', 'Hari ini'],
  ],
  [
    ['Restoran keluarga', 'Kas Rumah', 243000, 'makan-di-luar', '22 Nov'],
    ['Pasar sayur & buah', 'Kas Rumah', 229000, 'sayur-buah', '22 Nov'],
    ['Internet rumah', 'Kas Rumah', 380000, 'internet', '22 Nov'],
    ['Brunch akhir pekan', 'Kas Rumah', 272000, 'makan-di-luar', '21 Nov'],
    ['Minimarket', 'Kas Rumah', 183000, 'belanja-dapur', '21 Nov'],
  ],
];
const detail = el('detail'),
  form = el('formulir'),
  lihat = el('acuan');
let ruang = 0,
  tujuan = 0,
  baru = [[], []],
  waktu,
  keadaanAcuan = 'asal';
const tema = () => document.documentElement.dataset.tema;
const saldo = (r, i) =>
  akun[r][i][1] - baru[r].filter((b) => b[1] === akun[r][i][0]).reduce((a, b) => a + b[2], 0);
const total = (r) => akun[r].reduce((a, _, i) => a + saldo(r, i), 0);
const daftar = () =>
  [...baru[ruang], ...contoh[ruang]].sort(
    (a, b) =>
      ['Hari ini', 'Kemarin', '22 Nov', '21 Nov'].indexOf(a[4]) -
      ['Hari ini', 'Kemarin', '22 Nov', '21 Nov'].indexOf(b[4]),
  );
const pemilih = (r, aksi) =>
  '<div class="pilih" role="group" aria-label="' +
  (aksi === 'ruang' ? 'Ruang aktif' : 'Tujuan transaksi') +
  '">' +
  nama
    .map((n, i) =>
      tombol(aksi + i, (i === r ? ic('check') : '') + n, '', 'aria-pressed="' + (i === r) + '"'),
    )
    .join('') +
  '</div>';
const baris = (k, v) =>
  '<div class="barisNilai"><span>' + k + '</span><b class="uang">' + v + '</b></div>';
const judul = (n, a = '', t = 'Semua') =>
  '<div class="antara judul"><h2>' +
  n +
  '</h2>' +
  (a ? tombol(a, t + ic('caret-right'), 'taut', 'aria-label="' + t + ' · ' + n + '"') : '') +
  '</div>';
function navigasi() {
  el('navigasi').innerHTML = [
    ['beranda', 'Beranda', 'house'],
    ['transaksi', 'Transaksi', 'receipt'],
    ['catat', 'Catat', 'plus'],
    ['dompet', 'Dompet', 'wallet'],
    ['rencana', 'Rencana', 'calendar-check'],
  ]
    .map(([a, t, i]) =>
      tombol(
        a,
        ic(i) + t,
        a === 'catat' ? 'utama hp' : '',
        a === 'beranda' ? 'aria-current="page"' : '',
      ),
    )
    .join('');
  el('tema').innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
    (tema() === 'dark'
      ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>'
      : '<path d="M20 14A8.7 8.7 0 0 1 10 4a9 9 0 1 0 10 10Z"/>') +
    '</svg>';
  el('tema').title = 'Ganti ke tema ' + (tema() === 'dark' ? 'terang' : 'gelap');
  el('tema').setAttribute('aria-label', el('tema').title);
  el('banding').innerHTML = ic('eye') + 'Lihat acuan';
  el('reset').innerHTML = ic('arrow-counter-clockwise') + 'Ulangi demo';
  el('catat').innerHTML = ic('plus') + 'Catat';
}
function periode() {
  return (
    '<div class="putar" title="25–30 November, termasuk hari ini"><svg viewBox="0 0 140 140" aria-hidden="true">' +
    Array.from(
      { length: 30 },
      (_, i) =>
        '<path stroke="' +
        (i < 6 ? 'currentColor' : 'var(--tick)') +
        '" stroke-width="5" stroke-linecap="round" d="M70 5v' +
        (i < 6 ? 16 : 11) +
        '" transform="rotate(' +
        12 * i +
        ' 70 70)"/>',
    ).join('') +
    '</svg><p><b>6</b>hari</p></div>'
  );
}
function utama() {
  const op = total(ruang),
    tag = ruang ? 283000 : 0,
    wajib = ruang ? 0 : 26000,
    sisa = op - tag - wajib;
  const petunjuk = (c, t) => '<i style="background:' + c + '"></i>' + t;
  return (
    '<section class="kartu hero"><div class="antara ringkas"><div class="lencana">' +
    gambar('ruang-' + ruangKunci[ruang]) +
    nama[ruang] +
    '</div><small>November 2026</small></div>' +
    '<div class="angka"><div><h2>Aman dipakai sampai 30 Nov</h2><p class="saldo"><span>Rp</span>' +
    sisa.toLocaleString('id-ID') +
    '</p><p class="harian">≈ <b class="uang">' +
    uang(Math.floor(sisa / 6)) +
    '</b> per hari</p></div>' +
    periode() +
    '</div>' +
    (ruang
      ? tombol(
          'tagihan',
          ic('warning') + '1 tagihan lewat jatuh tempo' + ic('caret-right'),
          'perhatian',
        )
      : '') +
    '<details><summary><span class="buka">Lihat perhitungan</span><span class="tutup">Tutup perhitungan</span>' +
    ic('caret-down') +
    '</summary><div class="rincian"><div class="meter" aria-hidden="true"><i style="flex:' +
    sisa +
    ';background:var(--ruang)"></i><i class="garis" style="flex:' +
    tag +
    '"></i><i style="flex:' +
    wajib +
    ';background:var(--buruk)"></i></div>' +
    baris('Saldo operasional', uang(op)) +
    baris(petunjuk('var(--warn)', 'Tagihan s.d. 30 Nov'), (tag ? '−' : '') + uang(tag)) +
    baris(petunjuk('var(--buruk)', 'Sisa anggaran wajib'), (wajib ? '−' : '') + uang(wajib)) +
    baris(petunjuk('var(--ruang)', 'Aman dipakai'), uang(sisa)) +
    '<p class="kecil">Dibagi 6 hari, termasuk hari ini. Nilai per hari dibulatkan ke bawah.</p></div></details></section>'
  );
}
function aktivitas(lengkap = false) {
  return daftar()
    .slice(0, lengkap ? undefined : 5)
    .map(
      ([t, d, n, g, h, label]) =>
        '<div class="daftar">' +
        gambar(g) +
        '<div class="lebar"><b>' +
        aman(t) +
        '</b><small>' +
        (lengkap && label ? label + ' · ' : '') +
        d +
        ' · ' +
        h +
        '</small></div><b class="uang ' +
        (n < 0 ? 'positif' : '') +
        '">' +
        (n < 0 ? '+' : '−') +
        uang(Math.abs(n)) +
        '</b></div>',
    )
    .join('');
}
function dompet() {
  return akun[ruang]
    .map(
      ([d, , g], i) =>
        '<div class="daftar">' +
        gambar(g) +
        '<div class="lebar"><b>' +
        d +
        '</b><small>' +
        (g === 'dompet-bank' ? 'Bank' : 'Uang tunai') +
        '</small></div><b class="uang">' +
        uang(saldo(ruang, i)) +
        '</b></div>',
    )
    .join('');
}
function tagihan() {
  return ruang
    ? [
        [14, 'Iuran kebersihan RT', 'Lewat 11 hari', 150000],
        [28, 'Air PDAM', '3 hari lagi', 133000],
      ]
        .map(
          ([d, t, h, n]) =>
            '<div class="daftar"><div class="tanggal ' +
            (d < 25 ? 'bahaya' : '') +
            '"><b>' +
            d +
            '</b>NOV</div><div class="lebar"><b>' +
            t +
            '</b><small class="' +
            (d < 25 ? 'bahaya' : '') +
            '">' +
            h +
            '</small></div><b class="uang">' +
            uang(n) +
            '</b></div>',
        )
        .join('')
    : '<div class="kosong">' +
        gambar('meong-tidur') +
        '<div><b>Tidak ada tagihan</b><p class="kecil">Tak ada yang jatuh tempo dalam 7 hari ke depan.</p></div></div>';
}
function anggaran() {
  let makan =
    1098000 + baru[1].filter((a) => a[3] === 'makan-di-luar').reduce((a, b) => a + b[2], 0);
  return (
    ruang
      ? [
          ['Makan di Luar', 'makan-di-luar', makan, 1000000],
          ['Sewa Rumah', 'sewa-rumah', 4500000, 4500000],
        ]
      : [['Langganan', 'langganan', 154000, 180000]]
  )
    .map(([n, g, a, b]) => {
      const pct = Math.floor((a * 100) / b),
        warna = pct >= 100 ? 'var(--buruk)' : 'var(--warn)';
      return (
        '<div class="anggaran"><div class="antara">' +
        gambar(g, 'ubin') +
        '<div class="lebar"><b>' +
        n +
        '</b><small>' +
        (a > b ? 'Lewat ' + uang(a - b) : 'Sisa ' + uang(b - a)) +
        '</small></div><strong style="color:' +
        warna +
        '">' +
        pct +
        '%</strong></div><div class="meter"><i style="background:' +
        warna +
        ';width:' +
        Math.min(100, pct) +
        '%"></i></div><small>' +
        uang(a) +
        ' dari ' +
        uang(b) +
        '</small></div>'
      );
    })
    .join('');
}
function tampil() {
  document.body.classList.toggle('bersama', !!ruang);
  el('ganti').innerHTML = pemilih(ruang, 'ruang');
  let isiTagihan =
      '<section class="kartu ' +
      (ruang ? 'prioritas' : 'sekunder') +
      '">' +
      judul('Tagihan 7 hari', ruang ? 'tagihan' : '', 'Rincian') +
      tagihan() +
      '</section>',
    isiAnggaran =
      '<section class="kartu ' +
      (ruang ? 'sekunder' : 'prioritas') +
      '">' +
      judul(ruang ? 'Batas anggaran' : 'Anggaran hampir habis', 'rencana', 'Rincian') +
      anggaran() +
      '</section>';
  el('halaman').innerHTML =
    '<div class="kolom">' +
    utama() +
    '<section class="kartu terakhir">' +
    judul('Transaksi terakhir', 'transaksi') +
    aktivitas() +
    '</section></div><div class="kolom">' +
    (ruang ? isiTagihan + isiAnggaran : isiAnggaran + isiTagihan) +
    '<section class="kartu dompet">' +
    judul('Dompet operasional', 'dompet', 'Rincian') +
    dompet() +
    '</section></div>';
}
function kepala(id, n) {
  return (
    '<div class="antara kepala"><h2 id="' +
    id +
    '">' +
    n +
    '</h2>' +
    tombol('tutup', ic('x'), 'lingkar', 'aria-label="Tutup"') +
    '</div>'
  );
}
function buka(n, isi) {
  detail.innerHTML = '<div class="dalam">' + kepala('judulDetail', n) + isi + '</div>';
  detail.showModal();
  detail.scrollTop = 0;
}
function gantiTujuan(r) {
  tujuan = r;
  form.classList.toggle('bersama', !!r);
  form.style.setProperty('--ruang', r ? 'var(--ungu)' : 'var(--aksen)');
  form.style.setProperty('--tag', r ? 'var(--tanda2)' : 'var(--tanda)');
  form.style.setProperty('--isi', r ? '#c7baff' : 'var(--lime)');
  el('tujuan').innerHTML = pemilih(r, 'tujuan');
  el('siapa').innerHTML =
    ic(r ? 'users-three' : 'user') +
    (r ? 'Kamu dan pasangan melihat catatan ini.' : 'Hanya kamu yang melihat catatan ini.');
  el('opsi').innerHTML = kategori[r]
    .map(
      ([n, g], i) =>
        '<label><input name="kategori" type="radio" value="' +
        i +
        '">' +
        gambar(g) +
        n +
        ic('check') +
        '</label>',
    )
    .join('');
  el('dompet').innerHTML = akun[r]
    .map(([d], i) => '<option value="' + i + '">' + d + '</option>')
    .join('');
  el('simpan').textContent = 'Simpan ke ' + nama[r];
  el('pesan').textContent = '';
}
function catat() {
  form.innerHTML =
    '<form novalidate><div class="dalam">' +
    kepala('judulCatat', 'Catat pengeluaran') +
    '<div id="tujuan"></div><div id="siapa" class="satu privasi" aria-live="polite"></div>' +
    '<label for="nominal">Nominal</label><div class="nom">Rp<input autofocus inputmode="numeric" placeholder="0" autocomplete="off" id="nominal" maxlength="15"></div>' +
    '<fieldset><legend>Kategori</legend><div id="opsi" class="opsi"></div></fieldset>' +
    '<div class="kolom2"><label>Dompet<select id="dompet"></select></label><label>Tanggal<select id="tanggal"><option>Hari ini</option><option>Kemarin</option></select></label></div>' +
    '<label>Keterangan <span class="redup">(opsional)</span><input class="kotak" maxlength="55" id="ket" placeholder="Misalnya, kopi pagi"></label></div>' +
    '<div class="bawah"><p class="bahaya" id="pesan" role="alert"></p><button id="simpan" type="submit" class="utama penuh"></button></div></form>';
  gantiTujuan(ruang);
  form.showModal();
  form.scrollTop = 0;
  el('nominal').focus({ preventScroll: true });
  el('nominal').oninput = (e) => {
    el('pesan').textContent = '';
    const f = e.target,
      t = f.value;
    if (
      /^[0-9.]+$/.test(t) &&
      (!t.includes('.') ||
        (e.inputType === 'insertText' && e.data !== '.') ||
        e.inputType?.startsWith('delete') ||
        /^[0-9]{1,3}(?:[.][0-9]{3})+$/.test(t))
    ) {
      const akhir = t.slice(f.selectionStart).replaceAll('.', '').length;
      const v = t.replaceAll('.', '');
      f.value = v ? Number(v).toLocaleString('id-ID') : '';
      let pos = f.value.length,
        n = akhir;
      while (n && pos > 0) {
        pos--;
        if (f.value[pos] !== '.') n--;
      }
      f.setSelectionRange(pos, pos);
    }
  };
  form.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const data = new FormData(e.target),
      teks = el('nominal').value.trim().toLowerCase().replace(/\s/g, '');
    let n = 0;
    if (/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(teks)) n = Number(teks.replaceAll('.', ''));
    else if (/^\d+(rb|k)$/.test(teks)) n = parseInt(teks, 10) * 1000;
    else if (/^\d+(,\d{1,3})?jt$/.test(teks)) {
      const [j, k = ''] = teks.slice(0, -2).split(',');
      n = Number(j) * 1000000 + Number(k.padEnd(6, '0'));
    }
    const i = Number(el('dompet').value),
      gagal = (t) => {
        el('pesan').textContent = t;
      };
    if (!Number.isSafeInteger(n) || n < 1)
      return gagal('Isi nominal positif, misalnya 35000 atau 35rb.');
    if (n > saldo(tujuan, i) || n > total(tujuan) - (tujuan ? 283000 : 26000))
      return gagal('Untuk simulasi ini, gunakan nominal dalam saldo dompet dan batas aman.');
    if (!data.has('kategori')) return gagal('Pilih kategori untuk ruang ' + nama[tujuan] + '.');
    const [label, g] = kategori[tujuan][Number(data.get('kategori'))];
    const x = [
      el('ket').value.trim() || label,
      akun[tujuan][i][0],
      n,
      g,
      el('tanggal').value,
      label,
    ];
    ruang = tujuan;
    baru[ruang].unshift(x);
    form.close();
    tampil();
    window.scrollTo(0, 0);
    pesan('Tersimpan di ' + nama[ruang], x, ruang);
  };
}
function pesan(teks, x, r) {
  clearTimeout(waktu);
  el('toast').textContent = teks;
  if (x) {
    let b = document.createElement('button');
    b.textContent = 'Urungkan';
    b.onclick = () => {
      baru[r] = baru[r].filter((a) => a !== x);
      tampil();
      pesan('Pencatatan diurungkan');
    };
    el('toast').append(b);
  }
  waktu = setTimeout(() => el('toast').replaceChildren(), x ? 6000 : 2800);
}
function acuanLayar() {
  const lebar = innerWidth <= 820 ? 390 : 1280;
  lihat.innerHTML =
    kepala('judulAcuan', 'Acuan · ' + nama[ruang] + ' · ' + lebar + ' px') +
    '<img alt="Tangkapan layar awal prototipe ' +
    nama[ruang] +
    '" id="foto" src="acuan/' +
    keadaanAcuan +
    '-' +
    ruangKunci[ruang] +
    '-' +
    lebar +
    '-' +
    tema() +
    '.png">' +
    '<div class="alat">' +
    ['Beranda', 'Catat']
      .map((t, i) =>
        tombol(
          'foto' + i,
          t,
          '',
          'aria-pressed="' + (keadaanAcuan === (i ? 'catat' : 'asal')) + '"',
        ),
      )
      .join('') +
    tombol('tutup', 'Ke usulan ' + ic('arrow-right'), 'taut') +
    '</div>';
  if (!lihat.open) lihat.showModal();
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-aksi]');
  if (!btn) return;
  const a = btn.dataset.aksi;
  const namaDetail = (t) => t + ' · ' + nama[ruang];
  if (a === 'tutup') btn.closest('dialog').close();
  if (a === 'beranda') window.scrollTo(0, 0);
  if (a === 'tema') {
    document.documentElement.dataset.tema = tema() === 'dark' ? 'light' : 'dark';
    navigasi();
  }
  if (a === 'acuan') {
    keadaanAcuan = 'asal';
    acuanLayar();
  }
  if (a.startsWith('foto')) {
    keadaanAcuan = a === 'foto0' ? 'asal' : 'catat';
    acuanLayar();
    lihat.querySelector('[aria-pressed=true]').focus();
  }
  if (a === 'catat') catat();
  if (a === 'transaksi')
    buka(
      namaDetail('Transaksi'),
      '<p class="kecil">Lima contoh awal dan semua pengeluaran yang kamu tambahkan di demo ini.</p>' +
        aktivitas(true),
    );
  if (a === 'dompet')
    buka(
      namaDetail('Dompet'),
      '<h3>Operasional</h3>' +
        dompet() +
        '<div class="pisah">' +
        baris('Total operasional', uang(total(ruang))) +
        '</div><h3>Tabungan</h3>' +
        baris(ruang ? 'Tabungan Liburan' : 'Dana Darurat', uang(ruang ? 10500000 : 30000000)) +
        '<p class="kecil">Tabungan tidak masuk ke angka Aman dipakai.</p>',
    );
  if (a === 'rencana')
    buka(
      namaDetail('Rencana'),
      '<h3>Anggaran yang perlu diperhatikan</h3>' +
        anggaran() +
        '<h3>Tagihan 7 hari</h3>' +
        tagihan(),
    );
  if (a === 'tagihan')
    buka(
      namaDetail('Tagihan'),
      tagihan() +
        '<div class="pisah">' +
        baris('Total sampai 30 Nov', 'Rp283.000') +
        '</div><p class="kecil">Kedua tagihan sudah dikurangkan dari saldo untuk menghitung angka Aman dipakai. Tidak ada pembayaran dari demo ini.</p>',
    );
  if (a === 'reset')
    buka(
      'Ulangi demo?',
      '<p>Hapus pengeluaran simulasi di kedua ruang dan kembali ke contoh awal.</p><br><div class="antara">' +
        tombol('tutup', 'Batal') +
        tombol('ulang', 'Ulangi demo', 'utama') +
        '</div>',
    );
  if (a === 'ulang') {
    detail.close();
    baru = [[], []];
    ruang = 0;
    tampil();
    window.scrollTo(0, 0);
    pesan('Kembali ke data awal');
  }
  if (a.startsWith('ruang')) {
    ruang = Number(a.at(-1));
    tampil();
    el('ganti').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
  }
  if (a.startsWith('tujuan') && Number(a.at(-1)) !== tujuan) {
    gantiTujuan(Number(a.at(-1)));
    el('tujuan').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
  }
});
document.addEventListener('keydown', (e) => {
  if (
    e.key.toLowerCase() === 'c' &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    !document.querySelector('dialog[open]') &&
    !e.repeat
  ) {
    e.preventDefault();
    catat();
  }
});
navigasi();
tampil();
