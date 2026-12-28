// Server-side client for PaymentAgent, which collects and pays out Uganda Mobile Money (MTN, Airtel) in UGX.
// The platform never talks to the provider behind it and never holds its key. Amounts are whole UGX.
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface PaymentAgentConfig {
  baseUrl: string;
  apiKey: string;
  webhookSecret: string;
  /** Injected in tests. */
  fetch?: typeof fetch;
}

export type PaStatus = 'pending' | 'paid' | 'failed';

export interface PaRecord {
  id: string;
  reference: string;
  status: PaStatus;
  failureCode: string | null;
  amount: number;
  fee: number | null;
  /** Collections: what the customer is asked to pay (amount + fee). */
  amountCharged?: number | null;
  /** Payouts: what the recipient gets (amount - fee). */
  amountReceived?: number | null;
  currency: string;
  mode?: 'test' | 'live';
}

/**
 * record: PaymentAgent saved the payment (201, 200 repeat, 202 no answer yet, 502 refused).
 * error: nothing to record. retry=true means "try again later with the SAME reference".
 */
export type PaResult =
  | { kind: 'record'; http: number; record: PaRecord }
  | { kind: 'error'; http: number; code: string; retry: boolean };

/** Errors after which the same reference may be sent again (nothing was sent, or it is still starting). */
const RETRYABLE = new Set(['in_progress', 'rate_limited', 'unavailable', 'insufficient_funds', 'network']);

export const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;

/** Uganda mobile numbers (07..., 2567..., +2567...) to +2567XXXXXXXX; null when it is not one. */
export const normaliseUgPhone = (raw: string): string | null => {
  const digits = raw.replace(/[\s()-]/g, '');
  const m = /^(?:\+?256|0)(7\d{8})$/.exec(digits);
  return m ? `+256${m[1]}` : null;
};

/** For logs and screens: never the full number. */
export const maskPhone = (phone: string): string => `•••${phone.slice(-4)}`;

/** Checks X-PaymentAgent-Signature (sha256=<hex of HMAC-SHA256(raw body)>) in constant time. */
export const verifySignature = (rawBody: Buffer, header: unknown, secret: string): boolean => {
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(typeof header === 'string' ? header : '');
  return given.length === expected.length && timingSafeEqual(given, expected);
};

export class PaymentAgent {
  private readonly send: typeof fetch;
  private readonly base: string;
  /** The key decides the mode: a test key only ever sees test payments. */
  readonly mode: 'test' | 'live';

  constructor(private readonly cfg: PaymentAgentConfig) {
    this.send = cfg.fetch ?? fetch;
    this.base = cfg.baseUrl.replace(/\/+$/, '');
    this.mode = cfg.apiKey.startsWith('pa_live_') ? 'live' : 'test';
  }

  get webhookSecret(): string {
    return this.cfg.webhookSecret;
  }

  createCollection(body: { amount: number; phone: string; reference: string; payerName?: string; narration?: string }): Promise<PaResult> {
    return this.call('POST', '/api/v1/collections', 'collection', body);
  }
  getCollection(id: string): Promise<PaResult> {
    return this.call('GET', `/api/v1/collections/${encodeURIComponent(id)}`, 'collection');
  }
  createPayout(body: { amount: number; phone: string; reference: string; recipientName?: string; narration?: string }): Promise<PaResult> {
    return this.call('POST', '/api/v1/payouts', 'payout', body);
  }
  getPayout(id: string): Promise<PaResult> {
    return this.call('GET', `/api/v1/payouts/${encodeURIComponent(id)}`, 'payout');
  }

  private async call(method: 'GET' | 'POST', path: string, key: 'collection' | 'payout', body?: object): Promise<PaResult> {
    let res: Response;
    let data: Record<string, unknown> | null = null;
    try {
      res = await this.send(`${this.base}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.cfg.apiKey}`, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        // A GET also answers webhooks, which must reply within 10 s.
        signal: AbortSignal.timeout(method === 'GET' ? 8_000 : 20_000),
      });
      data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    } catch {
      // Timeout or network error: we cannot know whether it arrived, so the same reference is sent again later.
      return { kind: 'error', http: 0, code: 'network', retry: true };
    }
    const record = data?.[key] as PaRecord | undefined;
    if (record && typeof record === 'object' && typeof record.id === 'string') {
      // 202 (no answer from the provider yet) is pending, whatever the body says.
      const status: PaStatus = res.status === 202 ? 'pending' : record.status;
      return { kind: 'record', http: res.status, record: { ...record, status } };
    }
    const code = String((data?.error as { code?: unknown } | undefined)?.code ?? `http_${res.status}`);
    return { kind: 'error', http: res.status, code, retry: RETRYABLE.has(code) || res.status === 429 || res.status >= 500 };
  }
}

export const DEFAULT_PAYMENTAGENT_URL = 'https://paymentagent--ridelinkx.us-east4.hosted.app';
const KEY = /^pa_(live|test)_[A-Za-z0-9_-]{20,}$/;

/**
 * Reads PAYMENTAGENT_API_KEY and PAYMENTAGENT_WEBHOOK_SECRET (and optional PAYMENTAGENT_BASE_URL).
 * Neither set: Mobile Money is off. One set without the other, or a malformed value: refuse to start.
 * In production a test key is refused, so play payments can never be mistaken for real money.
 */
export const paymentAgentFromEnv = (env: NodeJS.ProcessEnv): PaymentAgentConfig | undefined => {
  const apiKey = env.PAYMENTAGENT_API_KEY;
  const webhookSecret = env.PAYMENTAGENT_WEBHOOK_SECRET;
  if (!apiKey && !webhookSecret) return undefined;
  if (!apiKey || !KEY.test(apiKey)) throw new Error('PAYMENTAGENT_API_KEY must look like pa_live_... or pa_test_...');
  if (!webhookSecret || !/^whsec_[A-Za-z0-9_-]{20,}$/.test(webhookSecret)) throw new Error('PAYMENTAGENT_WEBHOOK_SECRET must look like whsec_...');
  // A test key is allowed only where NODE_ENV says development or test, or when a staging deploy opts in.
  // An unset or misspelled NODE_ENV counts as production.
  const devOrTest = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  if (apiKey.startsWith('pa_test_') && !devOrTest && env.PAYMENTAGENT_ALLOW_TEST_KEY !== 'true') {
    throw new Error('A PaymentAgent test key is refused unless NODE_ENV is development or test, or PAYMENTAGENT_ALLOW_TEST_KEY=true');
  }
  return { baseUrl: env.PAYMENTAGENT_BASE_URL || DEFAULT_PAYMENTAGENT_URL, apiKey, webhookSecret };
};
