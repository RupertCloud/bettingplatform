// Mobile Money through a fake PaymentAgent: deposits credit CASH only on "paid", payouts finish on the result,
// webhooks are signed and idempotent, and a lost webhook is finished by the check-in job.
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPool, TEST_DATABASE_URL, type Pool } from '@bp/common';
import type { Notification } from '@bp/identity';
import { buildGateway, buildOps, normaliseUgPhone, paymentAgentFromEnv, SERVICES, type Gateway, type Ops } from '../src/index.js';

const PASSWORD = 'correct horse battery staple';
const SECRET = `whsec_${randomBytes(32).toString('base64url')}`;
const API_KEY = `pa_test_${randomBytes(9).toString('base64url')}_${randomBytes(32).toString('base64url')}`;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const tok = (n: string) => `${n}-${randomBytes(24).toString('hex')}`;
const TOKENS = { compliance: tok('comp'), finance: tok('fin'), finance2: tok('fin2') };
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

type Kind = 'collection' | 'payout';
interface Rec { id: string; reference: string; status: string; failureCode: string | null; amount: number; fee: number; currency: string; mode: string; amountCharged?: number }

/** In-memory PaymentAgent. `next` queues one scripted answer for the next POST. */
class FakePaymentAgent {
  posts: { kind: Kind; body: Record<string, unknown> }[] = [];
  gets: string[] = [];
  records = new Map<string, Rec & { kind: Kind }>();
  next: ((kind: Kind, body: Record<string, unknown>) => [number, unknown]) | null = null;
  /** Scripted answers for every GET while set (for example a 404 or 401 during a re-check). */
  getError: [number, unknown] | null = null;

  fetch = (async (url: string, init: RequestInit) => {
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${API_KEY}`);
    const u = new URL(url);
    const kind: Kind = u.pathname.includes('/payouts') ? 'payout' : 'collection';
    if (init.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      this.posts.push({ kind, body });
      const scripted = this.next;
      this.next = null;
      if (scripted) {
        const [status, json] = scripted(kind, body);
        return new Response(JSON.stringify(json), { status });
      }
      const existing = this.records.get(`${kind}:${body.reference}`);
      if (existing) return new Response(JSON.stringify({ ok: true, [kind]: existing }), { status: 200 });
      return new Response(JSON.stringify({ ok: true, [kind]: this.create(kind, body, 'pending') }), { status: 201 });
    }
    const id = u.pathname.split('/').pop()!;
    this.gets.push(id);
    if (this.getError) return new Response(JSON.stringify(this.getError[1]), { status: this.getError[0] });
    const rec = [...this.records.values()].find((r) => r.id === id);
    return rec ? new Response(JSON.stringify({ ok: true, [kind]: rec }), { status: 200 }) : new Response(JSON.stringify({ error: { code: 'not_found' } }), { status: 404 });
  }) as unknown as typeof fetch;

  create(kind: Kind, body: Record<string, unknown>, status: string, failureCode: string | null = null): Rec & { kind: Kind } {
    const rec = {
      kind, id: randomBytes(6).toString('hex'), reference: String(body.reference), status, failureCode, amount: Number(body.amount),
      fee: 500, currency: 'UGX', mode: 'test', ...(kind === 'collection' ? { amountCharged: Number(body.amount) + 500 } : {}),
    };
    this.records.set(`${kind}:${rec.reference}`, rec);
    return rec;
  }
  set(kind: Kind, reference: string, status: string, failureCode: string | null = null): Rec {
    const r = this.records.get(`${kind}:${reference}`)!;
    r.status = status;
    r.failureCode = failureCode;
    return r;
  }
}

const fake = new FakePaymentAgent();
const mail: Notification[] = [];
let gw: Gateway;
let ops: Ops;
let db: Pool;
let wdb: Pool;
let prefix: string;

beforeAll(async () => {
  prefix = `pay_t${randomBytes(4).toString('hex')}_`;
  const mfaKey = randomBytes(32);
  const paymentAgent = { baseUrl: 'https://pa.test', apiKey: API_KEY, webhookSecret: SECRET, fetch: fake.fetch };
  gw = await buildGateway({
    databaseUrl: TEST_DATABASE_URL, demo: false, allowedOrigins: [], trustProxy: false, schemaPrefix: prefix, mfaKey, paymentAgent,
    notify: async (n) => { mail.push(n); },
  });
  ops = await buildOps({
    databaseUrl: TEST_DATABASE_URL, schemaPrefix: prefix, mfaKey, jobs: false, paymentAgent,
    staffTokens: [
      { tokenSha256: sha(TOKENS.compliance), staffId: 'comp-1', roles: ['compliance'] },
      { tokenSha256: sha(TOKENS.finance), staffId: 'fin-1', roles: ['finance'] },
      { tokenSha256: sha(TOKENS.finance2), staffId: 'fin-2', roles: ['finance'] },
    ],
  });
  db = createPool(TEST_DATABASE_URL, gw.schemas.identity);
  wdb = createPool(TEST_DATABASE_URL, gw.schemas.wallet);
  // A Uganda rules set, as compliance would approve it. Without one, RG refuses UGX deposits.
  const rgdb = createPool(TEST_DATABASE_URL, gw.schemas.rg);
  await rgdb.query(
    `INSERT INTO rules_versions (jurisdiction, version, rules, effective_from, author, created_at, status, approved_by, approved_at)
     VALUES ('UG', 1, $1, '2000-01-01T00:00:00Z', 'test', '2000-01-01T00:00:00Z', 'APPROVED', 'test-approval', '2000-01-01T00:00:00Z')`,
    [JSON.stringify({
      currency: 'UGX', minAge: 18, realityCheckMinutes: 60, limitIncreaseCoolingHours: 24, mandatoryDepositLimitPrompt: true,
      creditCardBan: true, affordabilityNetDepositThreshold: '2000000', withdrawalReversalAllowed: false,
      timeOutOptions: ['24h', '7d', '42d'], selfExclusionOptions: ['6m', '1y', '5y', 'permanent'], utcOffsetMinutes: 180,
    })],
  );
  await rgdb.end();
});
afterAll(async () => {
  await ops?.app.close();
  await gw?.app.close();
  for (const s of SERVICES) await db.query(`DROP SCHEMA IF EXISTS ${prefix}${s} CASCADE`);
  await db.end();
  await wdb.end();
});
beforeEach(() => {
  fake.next = null;
  fake.getError = null;
});

let seq = 0;
const player = async (currency: 'UGX' | 'XAF' = 'UGX') => {
  const n = `${Date.now().toString(36)}${++seq}`;
  const email = `u${n}@example.ug`;
  await gw.app.inject({
    method: 'POST', url: '/v1/auth/register',
    payload: {
      email, username: `u${n}`, password: PASSWORD, legalName: 'Pay Player', dateOfBirth: '1990-05-17', nationality: 'UG',
      address: { line1: '1 Kampala Rd', city: 'Kampala' }, country: currency === 'UGX' ? 'UG' : 'CM', jurisdiction: currency === 'UGX' ? 'UG' : 'CM', currency,
      termsVersion: '2026-01', acceptedPrivacyNotice: true, ageDeclaration: true,
    },
  });
  const link = mail.find((m) => m.kind === 'EMAIL_VERIFICATION' && m.email === email) as { token: string; playerId: string };
  await gw.app.inject({ method: 'POST', url: '/v1/auth/email/verify', payload: { token: link.token } });
  await ops.app.inject({ method: 'PATCH', url: `/v1/staff/players/${link.playerId}/kyc`, headers: bearer(TOKENS.compliance), payload: { level: 'FULL', reason: 'Documents checked' } });
  const login = await gw.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { identifier: email, password: PASSWORD } });
  return { playerId: link.playerId, access: login.json<{ accessToken: string }>().accessToken };
};

const cash = async (access: string) =>
  (await gw.app.inject({ method: 'GET', url: '/v1/wallet/balances?currency=UGX', headers: bearer(access) })).json<{ balances: { CASH: string; PENDING_WITHDRAWAL: string } }>().balances;

const deposit = (access: string, amount: string, requestId = randomUUID(), phone = '0772 123 001') =>
  gw.app.inject({ method: 'POST', url: '/v1/wallet/deposits', headers: bearer(access), payload: { amount, phone, requestId } });

const webhook = (event: string, data: unknown, secret = SECRET) => {
  const raw = JSON.stringify({ event, mode: 'test', data });
  const sig = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  return gw.app.inject({
    method: 'POST', url: '/v1/payments/paymentagent-webhook',
    headers: { 'content-type': 'application/json', 'x-paymentagent-signature': sig, 'x-paymentagent-mode': 'test' }, payload: raw,
  });
};

const refOf = async (depositId: string) =>
  (await wdb.query<{ reference: string }>('SELECT reference FROM deposits WHERE id = $1', [depositId])).rows[0]!.reference;

describe('Mobile Money deposits', () => {
  it('201: pending until a signed webhook says paid; a repeat webhook and a repeat request credit once', async () => {
    const p = await player();
    const requestId = randomUUID();
    const res = await deposit(p.access, '20000', requestId);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: 'PENDING', amount: '20000', amountCharged: '20500', currency: 'UGX', phone: '•••3001' });
    const id = res.json<{ depositId: string }>().depositId;
    const ref = await refOf(id);
    expect(ref).toMatch(/^DEP-[0-9a-f]{16}$/);
    expect(fake.posts.at(-1)!.body).toMatchObject({ amount: 20000, phone: '+256772123001', reference: ref });
    expect((await cash(p.access)).CASH).toBe('0');

    // Double click: same deposit, no second prompt.
    const posts = fake.posts.length;
    const again = await deposit(p.access, '20000', requestId);
    expect(again.statusCode).toBe(200);
    expect(again.json<{ depositId: string }>().depositId).toBe(id);
    expect(fake.posts.length).toBe(posts);

    // A forged webhook changes nothing.
    const paid = fake.set('collection', ref, 'paid');
    expect((await webhook('collection.updated', paid, 'whsec_wrong')).statusCode).toBe(401);
    expect((await cash(p.access)).CASH).toBe('0');

    expect((await webhook('collection.updated', paid)).statusCode).toBe(200);
    expect((await webhook('collection.updated', paid)).statusCode).toBe(200);
    expect((await cash(p.access)).CASH).toBe('20000');
    const view = await gw.app.inject({ method: 'GET', url: `/v1/wallet/deposits/${id}`, headers: bearer(p.access) });
    expect(view.json()).toMatchObject({ status: 'PAID' });
    // The full number is gone once the deposit is finished.
    expect((await wdb.query('SELECT phone FROM deposits WHERE id = $1', [id])).rows[0]).toEqual({ phone: null });
  });

  it('202 ambiguous: stays pending; the check-in job finds it paid', async () => {
    const p = await player();
    fake.next = (kind, body) => [202, { ok: false, [kind]: fake.create(kind, body, 'pending') }];
    const res = await deposit(p.access, '5000');
    expect(res.json()).toMatchObject({ status: 'PENDING' });
    const ref = await refOf(res.json<{ depositId: string }>().depositId);
    fake.set('collection', ref, 'paid');
    // A lost webhook: the job picks it up once it is a minute old.
    await wdb.query("UPDATE deposits SET created_at = created_at - interval '2 minutes' WHERE reference = $1", [ref]);
    await ops.services.mobileMoney!.reconcile(new Date());
    expect((await cash(p.access)).CASH).toBe('5000');
  });

  it('409 in_progress: stays pending and the retry sends the SAME reference', async () => {
    const p = await player();
    fake.next = () => [409, { error: { code: 'in_progress', message: 'starting' } }];
    const res = await deposit(p.access, '7000');
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: 'PENDING' });
    const ref = await refOf(res.json<{ depositId: string }>().depositId);
    await wdb.query("UPDATE deposits SET created_at = created_at - interval '2 minutes' WHERE reference = $1", [ref]);
    await ops.services.mobileMoney!.reconcile(new Date());
    const retries = fake.posts.filter((x) => x.body.reference === ref);
    expect(retries).toHaveLength(2);
    expect(retries[1]!.body).toMatchObject({ phone: '+256772123001', amount: 7000 });
    fake.set('collection', ref, 'paid');
    await webhook('collection.updated', fake.records.get(`collection:${ref}`));
    expect((await cash(p.access)).CASH).toBe('7000');
  });

  it('502 refused: failed, no money; a bad number is a 400 the player can fix', async () => {
    const p = await player();
    fake.next = (kind, body) => [502, { ok: false, [kind]: fake.create(kind, body, 'failed', 'rejected') }];
    const res = await deposit(p.access, '3000');
    expect(res.json()).toMatchObject({ status: 'FAILED', failureCode: 'rejected' });
    expect((await cash(p.access)).CASH).toBe('0');

    fake.next = () => [400, { error: { code: 'invalid_phone', message: 'bad' } }];
    const bad = await deposit(p.access, '3000');
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ title: 'invalid_phone' });
    // Our own check stops a non-Uganda number before PaymentAgent is called.
    const posts = fake.posts.length;
    expect((await deposit(p.access, '3000', randomUUID(), '+237 6 99 00 00 00')).statusCode).toBe(400);
    expect(fake.posts.length).toBe(posts);
  });

  it('never credits a different amount than asked, and refuses non-UGX accounts', async () => {
    const p = await player();
    const res = await deposit(p.access, '10000');
    const ref = await refOf(res.json<{ depositId: string }>().depositId);
    const rec = fake.set('collection', ref, 'paid');
    rec.amount = 1_000_000;
    await webhook('collection.updated', rec);
    expect((await cash(p.access)).CASH).toBe('0');
    expect((await wdb.query('SELECT status, failure_code FROM deposits WHERE reference = $1', [ref])).rows[0]).toEqual({ status: 'FAILED', failure_code: 'amount_mismatch' });

    const x = await player('XAF');
    const r = await deposit(x.access, '10000');
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ title: 'currency_not_supported' });
  });
});

describe('Mobile Money deposit safety', () => {
  const age = (ref: string, interval: string) =>
    wdb.query(`UPDATE deposits SET created_at = created_at - interval '${interval}', checked_at = NULL WHERE reference = $1`, [ref]);

  it('a 404, 401 or 429 on a re-check keeps it pending, and a later paid is credited', async () => {
    const p = await player();
    const res = await deposit(p.access, '6000');
    const id = res.json<{ depositId: string }>().depositId;
    const ref = await refOf(id);
    await age(ref, '2 minutes');
    for (const [status, body] of [[404, { error: { code: 'not_found' } }], [401, { error: { code: 'unauthorized' } }], [429, {}]] as const) {
      fake.getError = [status, body];
      await ops.services.mobileMoney!.reconcile(new Date());
      expect((await wdb.query('SELECT status FROM deposits WHERE id = $1', [id])).rows[0]).toEqual({ status: 'PENDING' });
      await wdb.query('UPDATE deposits SET checked_at = NULL WHERE id = $1', [id]);
    }
    fake.getError = null;
    // The player approves the prompt late: the webhook still credits it.
    await webhook('collection.updated', fake.set('collection', ref, 'paid'));
    expect((await cash(p.access)).CASH).toBe('6000');
  });

  it('a refusal of a re-send (not the first send) keeps it pending', async () => {
    const p = await player();
    fake.next = () => [409, { error: { code: 'in_progress' } }];
    const res = await deposit(p.access, '4000');
    const ref = await refOf(res.json<{ depositId: string }>().depositId);
    await age(ref, '2 minutes');
    fake.next = () => [403, { error: { code: 'forbidden' } }];
    await ops.services.mobileMoney!.reconcile(new Date());
    expect((await wdb.query('SELECT status FROM deposits WHERE reference = $1', [ref])).rows[0]).toEqual({ status: 'PENDING' });
  });

  it('if the responsible-gambling check throws, the deposit is never sent', async () => {
    const p = await player();
    const rg = gw.rg;
    const original = rg.checkAndRecordDeposit.bind(rg);
    rg.checkAndRecordDeposit = async () => { throw new Error('rg down'); };
    const posts = fake.posts.length;
    try {
      expect((await deposit(p.access, '9000')).statusCode).toBe(500);
    } finally {
      rg.checkAndRecordDeposit = original;
    }
    const row = (await wdb.query<{ id: string; reference: string }>('SELECT id, reference FROM deposits WHERE player_id = $1', [p.playerId])).rows[0]!;
    await age(row.reference, '2 minutes');
    await ops.services.mobileMoney!.reconcile(new Date());
    expect(fake.posts.length).toBe(posts);
    expect((await wdb.query('SELECT status, failure_code, phone FROM deposits WHERE id = $1', [row.id])).rows[0])
      .toEqual({ status: 'FAILED', failure_code: 'not_started', phone: null });
  });

  it('a deposit pending for more than a day is still checked and credited', async () => {
    const p = await player();
    const res = await deposit(p.access, '2500');
    const ref = await refOf(res.json<{ depositId: string }>().depositId);
    fake.set('collection', ref, 'paid');
    await age(ref, '30 hours');
    await ops.services.mobileMoney!.reconcile(new Date());
    expect((await cash(p.access)).CASH).toBe('2500');
  });

  it('a webhook is only a hint: a forged amount in its body changes nothing, a missing signature is 401', async () => {
    const p = await player();
    const res = await deposit(p.access, '3500');
    const ref = await refOf(res.json<{ depositId: string }>().depositId);
    const pending = fake.records.get(`collection:${ref}`)!;
    // Signed, but PaymentAgent still says pending: nothing is credited.
    await webhook('collection.updated', { ...pending, status: 'paid' });
    expect((await cash(p.access)).CASH).toBe('0');
    const unsigned = await gw.app.inject({
      method: 'POST', url: '/v1/payments/paymentagent-webhook', headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ event: 'collection.updated', mode: 'test', data: pending }),
    });
    expect(unsigned.statusCode).toBe(401);
  });
});

describe('Mobile Money payouts', () => {
  // Funded from `phone`, which proves that number for payouts.
  const funded = async (amount: string, phone: string) => {
    const p = await player();
    const d = await deposit(p.access, amount, randomUUID(), phone);
    const ref = await refOf(d.json<{ depositId: string }>().depositId);
    await webhook('collection.updated', fake.set('collection', ref, 'paid'));
    return p;
  };
  const withdraw = (access: string, amount: string, phone?: string) =>
    gw.app.inject({ method: 'POST', url: '/v1/wallet/withdrawals', headers: bearer(access), payload: { amount, requestId: randomUUID(), ...(phone ? { phone } : {}) } });
  const send = (id: string) => ops.app.inject({ method: 'POST', url: `/v1/finance/withdrawals/${id}/send`, headers: bearer(TOKENS.finance) });

  it('finance sends it; it is paid only when PaymentAgent says so', async () => {
    const p = await funded('50000', '0700000001');
    expect((await withdraw(p.access, '30000')).json()).toMatchObject({ title: 'invalid_phone' });
    const w = await withdraw(p.access, '30000', '+256 700 000 001');
    expect(w.statusCode).toBe(201);
    const id = w.json<{ withdrawalId: string }>().withdrawalId;
    const sent = await send(id);
    expect(sent.json()).toMatchObject({ status: 'PROCESSING', mobileMoney: { phone: '•••0001' } });
    const reference = sent.json<{ mobileMoney: { reference: string } }>().mobileMoney.reference;
    expect(fake.posts.at(-1)!).toMatchObject({ kind: 'payout', body: { amount: 30000, phone: '+256700000001', reference } });
    // While it is being sent, nobody can close it by hand.
    expect((await ops.app.inject({ method: 'POST', url: `/v1/finance/withdrawals/${id}/reject`, headers: bearer(TOKENS.finance), payload: { reason: 'changed my mind' } })).statusCode).toBe(409);
    // Sending twice sends nothing new.
    const posts = fake.posts.length;
    await send(id);
    expect(fake.posts.length).toBe(posts);

    await webhook('payout.updated', fake.set('payout', reference, 'paid'));
    expect(await cash(p.access)).toMatchObject({ CASH: '20000', PENDING_WITHDRAWAL: '0' });
    const list = (await gw.app.inject({ method: 'GET', url: '/v1/wallet/withdrawals', headers: bearer(p.access) })).json<{ withdrawals: { status: string }[] }>();
    expect(list.withdrawals[0]!.status).toBe('PAID');
  });

  it('pays out only to a number the player has paid in from', async () => {
    const p = await funded('20000', '0772000006');
    const other = await withdraw(p.access, '5000', '0772000007');
    expect(other.statusCode).toBe(403);
    expect(other.json()).toMatchObject({ title: 'payout_number_not_verified' });
    // Another player's proven number does not count.
    const q = await funded('20000', '0772000008');
    expect((await withdraw(q.access, '5000', '0772000006')).statusCode).toBe(403);
    // A deposit that never got paid does not prove the number.
    await deposit(p.access, '2000', randomUUID(), '0772000009');
    expect((await withdraw(p.access, '5000', '0772000009')).statusCode).toBe(403);
    expect((await withdraw(p.access, '5000', '+256 772 000 006')).statusCode).toBe(201);
  });

  it('a payout over 1,000,000 UGX needs two different finance users', async () => {
    const p = await funded('1500000', '0772000010');
    const id = (await withdraw(p.access, '1200000', '0772000010')).json<{ withdrawalId: string }>().withdrawalId;
    const posts = fake.posts.length;
    const first = await send(id);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ status: 'REQUESTED', firstApprovedBy: 'staff:fin-1', awaitingSecondApproval: true });
    const same = await send(id);
    expect(same.statusCode).toBe(409);
    expect(same.json()).toMatchObject({ title: 'second_approver_required' });
    expect(fake.posts.length).toBe(posts);
    const second = await ops.app.inject({ method: 'POST', url: `/v1/finance/withdrawals/${id}/send`, headers: bearer(TOKENS.finance2) });
    expect(second.json()).toMatchObject({ status: 'PROCESSING', awaitingSecondApproval: false });
    expect(fake.posts.at(-1)!).toMatchObject({ kind: 'payout', body: { amount: 1200000 } });
    // At or under the limit one approval is enough.
    const small = (await withdraw(p.access, '300000', '0772000010')).json<{ withdrawalId: string }>().withdrawalId;
    expect((await send(small)).json()).toMatchObject({ status: 'PROCESSING' });
  });

  it('a failed payout returns the money; a refused one goes back to finance', async () => {
    const p = await funded('20000', '0752000002');
    const w = await withdraw(p.access, '8000', '0752000002');
    const id = w.json<{ withdrawalId: string }>().withdrawalId;
    fake.next = (kind, body) => [502, { ok: false, [kind]: fake.create(kind, body, 'failed', 'invalid_recipient') }];
    expect((await send(id)).json()).toMatchObject({ status: 'REJECTED', reason: 'Mobile Money payout failed (invalid_recipient)' });
    expect(await cash(p.access)).toMatchObject({ CASH: '20000', PENDING_WITHDRAWAL: '0' });

    const w2 = await withdraw(p.access, '8000', '0752000002');
    const id2 = w2.json<{ withdrawalId: string }>().withdrawalId;
    fake.next = () => [403, { error: { code: 'payouts_not_allowed', message: 'off' } }];
    const refused = await send(id2);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ title: 'payout_not_sent' });
    const queue = (await ops.app.inject({ method: 'GET', url: '/v1/finance/withdrawals', headers: bearer(TOKENS.finance) })).json<{ withdrawals: { withdrawalId: string; status: string }[] }>();
    expect(queue.withdrawals.find((x) => x.withdrawalId === id2)?.status).toBe('REQUESTED');
  });

  it('a failed re-check keeps it PROCESSING: nobody can cancel or reject it, and a later paid closes it once', async () => {
    const p = await funded('40000', '0772000004');
    const id = (await withdraw(p.access, '10000', '0772000004')).json<{ withdrawalId: string }>().withdrawalId;
    const reference = (await send(id)).json<{ mobileMoney: { reference: string } }>().mobileMoney.reference;
    for (const [status, body] of [[404, { error: { code: 'not_found' } }], [401, { error: { code: 'unauthorized' } }]] as const) {
      fake.getError = [status, body];
      await wdb.query('UPDATE withdrawals SET checked_at = NULL WHERE id = $1', [id]);
      await ops.services.mobileMoney!.reconcile(new Date());
      expect((await ops.services.withdrawals.get(id))!.status).toBe('PROCESSING');
    }
    fake.getError = null;
    await expect(ops.services.withdrawals.cancel(p.playerId, id)).rejects.toMatchObject({ code: 'payout_in_progress' });
    // The guard is in the wallet, under the row lock, not only in the route.
    await expect(ops.services.withdrawals.reject(id, 'fin-2', 'race')).rejects.toMatchObject({ code: 'payout_in_progress' });
    await expect(ops.services.withdrawals.markPaid(id, 'fin-2', 'manual')).rejects.toMatchObject({ code: 'payout_in_progress' });
    await webhook('payout.updated', fake.set('payout', reference, 'paid'));
    expect(await cash(p.access)).toMatchObject({ CASH: '30000', PENDING_WITHDRAWAL: '0' });
    // The full number is cleared once it is closed.
    expect((await wdb.query('SELECT phone, phone_last4 FROM withdrawals WHERE id = $1', [id])).rows[0]).toEqual({ phone: null, phone_last4: '0004' });
  });

  it('a refused re-send stays PROCESSING, and a paid result for another amount does not close it', async () => {
    const p = await funded('40000', '0772000005');
    const id = (await withdraw(p.access, '12000', '0772000005')).json<{ withdrawalId: string }>().withdrawalId;
    fake.next = () => [503, { error: { code: 'unavailable' } }];
    expect((await send(id)).json()).toMatchObject({ status: 'PROCESSING' });
    fake.next = () => [403, { error: { code: 'forbidden' } }];
    await wdb.query('UPDATE withdrawals SET checked_at = NULL WHERE id = $1', [id]);
    await ops.services.mobileMoney!.reconcile(new Date());
    const w = (await ops.services.withdrawals.get(id))!;
    expect(w.status).toBe('PROCESSING');
    // Now it is accepted; PaymentAgent then reports paid for a different amount.
    await wdb.query('UPDATE withdrawals SET checked_at = NULL WHERE id = $1', [id]);
    await ops.services.mobileMoney!.reconcile(new Date());
    const rec = fake.set('payout', w.payoutReference!, 'paid');
    rec.amount = 99_000;
    await webhook('payout.updated', rec);
    expect((await ops.services.withdrawals.get(id))!.status).toBe('PROCESSING');
  });
});

describe('PaymentAgent configuration', () => {
  it('normalises Uganda numbers and refuses a test key in production', () => {
    expect(normaliseUgPhone('0772123456')).toBe('+256772123456');
    expect(normaliseUgPhone('256772123456')).toBe('+256772123456');
    expect(normaliseUgPhone('+256 772 123 456')).toBe('+256772123456');
    expect(normaliseUgPhone('0412123456')).toBeNull();
    expect(paymentAgentFromEnv({})).toBeUndefined();
    expect(() => paymentAgentFromEnv({ PAYMENTAGENT_API_KEY: API_KEY })).toThrow(/WEBHOOK_SECRET/);
    const both = { PAYMENTAGENT_API_KEY: API_KEY, PAYMENTAGENT_WEBHOOK_SECRET: SECRET };
    expect(() => paymentAgentFromEnv({ ...both, NODE_ENV: 'production' })).toThrow(/test key/);
    // An unset or misspelled NODE_ENV counts as production.
    expect(() => paymentAgentFromEnv(both)).toThrow(/test key/);
    expect(() => paymentAgentFromEnv({ ...both, NODE_ENV: 'prod' })).toThrow(/test key/);
    expect(paymentAgentFromEnv({ ...both, NODE_ENV: 'production', PAYMENTAGENT_ALLOW_TEST_KEY: 'true' })).toBeDefined();
    expect(paymentAgentFromEnv({ ...both, NODE_ENV: 'test' })?.baseUrl).toBe('https://paymentagent--ridelinkx.us-east4.hosted.app');
  });
});
