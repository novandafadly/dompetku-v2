import 'server-only';
import {
  buildAnalysisPrompt,
  buildParsePrompt,
  buildReceiptPrompt,
  DEFAULT_RECEIPT_TIMEOUT_MS,
  RECEIPT_TOTAL_BUDGET_MS,
  LlmProviderError,
  parseAnalysisOutput,
  parseLlmOutput,
  parseReceiptOutput,
  type LlmAnalysisRaw,
  type LlmAnalysisRequest,
  type LlmParseRaw,
  type LlmParseRequest,
  type LlmProvider,
  type LlmReceiptImage,
  type LlmReceiptRaw,
  type LlmReceiptRequest,
} from './provider';

/**
 * Adapter Google Gemini (REST `generateContent` via `fetch`, tanpa SDK eksternal).
 * API key dikirim lewat header `x-goog-api-key` (tidak pernah di URL agar tidak tercatat di log).
 */

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';
const DEFAULT_TIMEOUT_MS = 8_000;
/** Baca nota: model utama berpikir dulu (anggaran terbatas), cadangan dipanggil paling banyak sekali. */
export const DEFAULT_RECEIPT_MODEL = 'gemini-2.5-flash';
export const DEFAULT_RECEIPT_FALLBACK_MODEL = 'gemini-helium';
const RECEIPT_MAX_OUTPUT_TOKENS = 4_096;
const RECEIPT_THINKING_BUDGET = 1_024;
/** Sisa waktu minimum agar percobaan berikutnya masih berguna. */
const MIN_ATTEMPT_MS = 3_000;

export interface GeminiProviderOptions {
  apiKey: string;
  model?: string;
  /** Model baca nota (bawaan `gemini-2.5-flash`); `GEMINI_MODEL` tetap untuk teks. */
  receiptModel?: string;
  /** Model cadangan baca nota (bawaan `gemini-helium`); string kosong atau `none` = tanpa cadangan. */
  receiptFallbackModel?: string;
  baseUrl?: string;
  timeoutMs?: number;
  receiptTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface GeminiResponse {
  candidates?: {
    content?: {
      parts?: { text?: unknown }[];
    };
  }[];
}

type ThinkingStyle = 'budget' | 'level';

/** Keluarga 2.x memakai `thinkingBudget`; model lebih baru (3.x, Helium) memakai `thinkingLevel`. */
function thinkingStyle(model: string): ThinkingStyle {
  return /^gemini-2\./i.test(model) ? 'budget' : 'level';
}

type GenConfig = Record<string, unknown>;

/** Setelan teks (Ketik cepat, Analisis AI): perilaku lama, tanpa thinking untuk 2.x. */
function textConfig(model: string, maxOutputTokens: number): GenConfig {
  return {
    temperature: 0,
    maxOutputTokens,
    responseMimeType: 'application/json',
    ...(/^gemini-2\.5-/i.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
  };
}

/**
 * Setelan baca nota per model. 2.x: suhu rendah dan anggaran thinking terbatas. Model berbasis
 * `thinkingLevel` menolak `thinkingBudget` (400) dan mengabaikan suhu, jadi suhu tidak dikirim.
 * Token thinking ikut dihitung di `maxOutputTokens`, jadi batasnya longgar.
 */
export function receiptConfig(model: string): GenConfig {
  const base = { maxOutputTokens: RECEIPT_MAX_OUTPUT_TOKENS, responseMimeType: 'application/json' };
  return thinkingStyle(model) === 'budget'
    ? { ...base, temperature: 0.1, thinkingConfig: { thinkingBudget: RECEIPT_THINKING_BUDGET } }
    : { ...base, thinkingConfig: { thinkingLevel: 'low' } };
}

export function createGeminiProvider(opts: GeminiProviderOptions): LlmProvider {
  const rawModel = opts.model?.trim();
  const model = rawModel !== undefined && rawModel !== '' ? rawModel : DEFAULT_GEMINI_MODEL;
  const baseUrl = (opts.baseUrl ?? DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const receiptTimeoutMs = opts.receiptTimeoutMs ?? DEFAULT_RECEIPT_TIMEOUT_MS;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const pick = (v: string | undefined, d: string): string => {
    const t = v?.trim();
    return t !== undefined && t !== '' ? t : d;
  };
  const receiptModel = pick(opts.receiptModel, DEFAULT_RECEIPT_MODEL);
  const rawFallback = opts.receiptFallbackModel?.trim();
  const receiptFallback =
    rawFallback === undefined
      ? DEFAULT_RECEIPT_FALLBACK_MODEL
      : rawFallback === '' || rawFallback.toLowerCase() === 'none'
        ? null
        : rawFallback;
  const urlFor = (m: string) => `${baseUrl}/v1beta/models/${encodeURIComponent(m)}:generateContent`;

  async function generateText(
    system: string,
    user: string,
    gen: { model: string; config: GenConfig; timeoutMs: number },
    image?: LlmReceiptImage,
  ): Promise<string> {
    const url = urlFor(gen.model);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, gen.timeoutMs);
    let payload: GeminiResponse;
    try {
      let res: Response;
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': opts.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [
              {
                role: 'user',
                parts:
                  image === undefined
                    ? [{ text: user }]
                    : [
                        { inlineData: { mimeType: image.mime, data: image.base64 } },
                        { text: user },
                      ],
              },
            ],
            generationConfig: gen.config,
          }),
          signal: controller.signal,
        });
      } catch (e) {
        if ((e as { name?: unknown } | null)?.name === 'AbortError') {
          throw new LlmProviderError('gemini', 'timeout');
        }
        throw new LlmProviderError('gemini', 'network');
      }

      if (!res.ok) {
        void res.body?.cancel().catch(() => undefined);
        throw new LlmProviderError('gemini', 'http', res.status);
      }

      try {
        payload = (await res.json()) as GeminiResponse;
      } catch (e) {
        if ((e as { name?: unknown } | null)?.name === 'AbortError') {
          throw new LlmProviderError('gemini', 'timeout');
        }
        throw new LlmProviderError('gemini', 'invalid_response');
      }
    } finally {
      clearTimeout(timer);
    }

    const parts = payload.candidates?.[0]?.content?.parts;
    const text = parts
      ?.map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('')
      .trim();
    if (!text) {
      throw new LlmProviderError('gemini', 'invalid_response');
    }
    return text;
  }

  return {
    name: 'gemini',
    async parseEntry(req: LlmParseRequest): Promise<LlmParseRaw | null> {
      const { system, user } = buildParsePrompt(req);
      const text = await generateText(system, user, {
        model,
        config: textConfig(model, 512),
        timeoutMs,
      });
      return parseLlmOutput('gemini', text);
    },
    async readReceipt(req: LlmReceiptRequest): Promise<LlmReceiptRaw | null> {
      const { system, user } = buildReceiptPrompt(req);
      const deadline = req.deadlineAt ?? Date.now() + RECEIPT_TOTAL_BUDGET_MS;
      const models = receiptFallback === null ? [receiptModel] : [receiptModel, receiptFallback];
      let best: LlmReceiptRaw | null = null;
      let lastError: unknown = null;
      for (const [i, m] of models.entries()) {
        const left = deadline - Date.now();
        if (i > 0 && left < MIN_ATTEMPT_MS) break;
        // Percobaan pertama boleh memakai seluruh jatah per-penyedia; cadangan hanya sisanya.
        const t = Math.max(1, Math.min(receiptTimeoutMs, left));
        try {
          const text = await generateText(
            system,
            user,
            { model: m, config: receiptConfig(m), timeoutMs: t },
            req.image,
          );
          const out = parseReceiptOutput('gemini', text);
          // Jelas bukan nota: tidak perlu model lain. Bila model sebelumnya sudah membaca sebagian,
          // bacaan itu tidak dibuang oleh jawaban "bukan nota" dari percobaan berikutnya.
          if (out === null) return best;
          if (out.amount !== null) return out;
          best ??= out;
        } catch (e) {
          lastError = e;
          // Hanya kode mesin dan model: tanpa isi nota, gambar, atau kunci.
          const code = e instanceof LlmProviderError ? e.code : 'err';
          const status = e instanceof LlmProviderError ? (e.status ?? '-') : '-';
          console.error('[ai receipt] gemini attempt', m, code, status);
        }
      }
      if (best !== null) return best;
      throw lastError instanceof LlmProviderError
        ? lastError
        : new LlmProviderError('gemini', 'invalid_response');
    },
    async analyzeSpending(req: LlmAnalysisRequest): Promise<LlmAnalysisRaw> {
      const { system, user } = buildAnalysisPrompt(req);
      const text = await generateText(system, user, {
        model,
        config: textConfig(model, 768),
        timeoutMs,
      });
      return parseAnalysisOutput('gemini', text);
    },
  };
}
