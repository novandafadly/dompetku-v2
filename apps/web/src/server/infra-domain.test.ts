import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readServerEnv } from './env';

// Konfigurasi edge dan contoh env harus sepaham dengan alamat utama sakuvo.id
// (docs/ops/runbook-pindah-domain.md). Hanya pembacaan teks: nginx/Caddy tidak dijalankan di sini.
const infra = resolve(__dirname, '../../../../infra');
const read = (p: string) => readFileSync(resolve(infra, p), 'utf8');

/** Isi satu blok `server { ... }` pertama yang memuat `needle`. */
function serverBlocks(conf: string): string[] {
  return conf.split(/^server \{$/m).slice(1);
}

describe('web.env.example', () => {
  it('BETTER_AUTH_URL, AUTH_RP_ID, AUTH_EMAIL_FROM memakai sakuvo.id; SAKUVO_BETA_URL kosong', () => {
    const lines = Object.fromEntries(
      read('db-vm/deploy/web.env.example')
        .split('\n')
        .filter((l) => /^[A-Z_]+=/.test(l))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
    const env = readServerEnv({
      DATABASE_URL: 'postgres://dompetku_web@db/dompetku',
      BETTER_AUTH_SECRET: 'x'.repeat(32),
      RESEND_API_KEY: 're_x',
      NODE_ENV: 'production',
      BETTER_AUTH_URL: lines.BETTER_AUTH_URL,
      AUTH_RP_ID: lines.AUTH_RP_ID,
      AUTH_EMAIL_FROM: lines.AUTH_EMAIL_FROM,
    });
    expect(env.baseURL).toBe('https://sakuvo.id');
    expect(env.rpID).toBe('sakuvo.id');
    expect(env.emailFrom).toBe('Sakuvo <hello@sakuvo.id>');
    expect(lines.SAKUVO_BETA_URL).toBe('');
  });
});

describe('gw Caddyfile', () => {
  const caddy = read('db-vm/gw/Caddyfile');

  it('hanya menerima sakuvo.id dan alamat lama (transisi); host lain 421', () => {
    expect(caddy).toMatch(/@wrong_host not host sakuvo\.id dompet\.novandafadly\.com\n/);
    expect(caddy).toMatch(/handle @wrong_host \{\n\s+respond 421/);
  });

  it('/api/wa tetap 404 sebelum handle ke web', () => {
    const wa = caddy.indexOf('@wa path /api/wa /api/wa/*');
    const web = caddy.indexOf('reverse_proxy web:3000');
    expect(wa).toBeGreaterThan(-1);
    expect(web).toBeGreaterThan(wa);
    expect(caddy).toMatch(/handle @wa \{\n\s+respond 404/);
  });
});

describe('nginx dompetku.conf', () => {
  const conf = read('app-vm/nginx/dompetku.conf');
  const blocks = serverBlocks(conf);
  const byName = (name: string) =>
    blocks.filter((b) => new RegExp(`server_name ${name.replace(/\./g, '\\.')};`).test(b));

  it('port 80: ketiga nama, acme-challenge untuk sertifikat, lalu 301 ke https', () => {
    const http = blocks.find((b) => b.includes('listen 80;'));
    expect(http).toContain('server_name sakuvo.id www.sakuvo.id dompet.novandafadly.com;');
    expect(http).toContain('location /.well-known/acme-challenge/');
    expect(http).toContain('return 301 https://$host$request_uri;');
  });

  it('sakuvo.id diteruskan ke gw lewat mTLS dengan Host asli, header forward ditulis ulang', () => {
    const [main] = byName('sakuvo.id');
    expect(main).toContain('proxy_pass https://10.0.1.68:8443;');
    expect(main).toContain('proxy_set_header Host $host;');
    expect(main).toContain('client_max_body_size 2m;');
    expect(main).toContain('proxy_ssl_verify on;');
    expect(main).toContain('proxy_ssl_protocols TLSv1.3;');
    expect(main).toContain('proxy_set_header X-Forwarded-Host "";');
    expect(main).toContain('/etc/letsencrypt/live/sakuvo.id/fullchain.pem');
    expect(main).toContain('add_header Strict-Transport-Security "max-age=31536000" always;');
  });

  it('www dan alamat lama dialihkan ke sakuvo.id dengan jalur dan query tetap (302)', () => {
    for (const name of ['www.sakuvo.id', 'dompet.novandafadly.com']) {
      const [b] = byName(name);
      expect(b, name).toBeDefined();
      expect(b).toContain('return 302 https://sakuvo.id$request_uri;');
      expect(b).not.toContain('proxy_pass');
    }
    expect(byName('www.sakuvo.id')[0]).toContain('/etc/letsencrypt/live/sakuvo.id/fullchain.pem');
    expect(byName('dompet.novandafadly.com')[0]).toContain(
      '/etc/letsencrypt/live/dompet.novandafadly.com/fullchain.pem',
    );
  });

  it('host asing di port 443 ditolak 421 dan tidak pernah diteruskan', () => {
    const def = blocks.find((b) => b.includes('default_server'));
    expect(def).toBeDefined();
    expect(def).toContain('return 421;');
    expect(def).not.toContain('proxy_pass');
    expect(conf.match(/proxy_pass/g)).toHaveLength(1);
  });

  it('log tanpa query dipakai di semua blok (token undangan dan reset ada di query)', () => {
    for (const b of blocks)
      expect(b).toContain('access_log /var/log/nginx/dompetku.access.log dompetku_tanpa_query;');
  });

  it('berkas sementara penerbit sertifikat hanya melayani acme-challenge', () => {
    const tmp = read('app-vm/nginx/sakuvo-acme-sementara.conf');
    expect(tmp).toContain('server_name sakuvo.id www.sakuvo.id;');
    expect(tmp).toContain('location /.well-known/acme-challenge/');
    expect(tmp).not.toContain('proxy_pass');
    expect(tmp).not.toContain('listen 443');
  });
});
