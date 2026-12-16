// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
vi.mock('pg', () => ({
  default: {
    Pool: class {
      query = query;
    },
  },
}));

async function load() {
  vi.resetModules();
  return import('./route');
}

describe('GET /api/health', () => {
  beforeEach(() => {
    query.mockReset();
    vi.stubEnv('BUILD_SHA', 'abcdef1');
    vi.stubEnv('DATABASE_URL', '');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('tanpa DATABASE_URL: 200 dan tidak menyentuh DB', async () => {
    const { GET } = await load();
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', sha: 'abcdef1' });
    expect(query).not.toHaveBeenCalled();
  });

  it('DB sehat: 200', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://x@localhost/db');
    query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
    const { GET } = await load();
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ status: 'ok', sha: 'abcdef1' });
    expect(query).toHaveBeenCalledWith('select 1');
  });

  it('DB gagal: 503 tanpa detail galat', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://x@localhost/db');
    query.mockRejectedValue(new Error('password authentication failed for user "rahasia"'));
    const { GET } = await load();
    const res = await GET();
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toContain('rahasia');
    expect(JSON.parse(text)).toEqual({ status: 'error', sha: 'abcdef1' });
  });
});
