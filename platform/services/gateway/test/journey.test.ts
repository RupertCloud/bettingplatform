// The self-serve player journey without demo mode or staff help (except the KYC decision), plus the fixes
// for the 16 Nov review: voids refund, time-outs restore the earlier state, each feed source has its own token.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, TEST_DATABASE_URL, type Pool } from '@bp/common';
import type { Notification } from '@bp/identity';
import { RG_ACTOR } from '@bp/identity';
import {
  buildGateway, buildOps, demoDeposit, demoFeedPayload, emailNotifier, parseStaffTokens, renderEmail, RESEND_URL, SERVICES,
  type Gateway, type Ops,
} from '../src/index.js';

const PASSWORD = 'correct horse battery staple';
const token = (name: string) => `${name}-${randomBytes(24).toString('hex')}`;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const TOKENS = { compliance: token('comp'), trader: token('trader'), feed: token('feed'), feed2: token('feed2'), finance: token('fin') };
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

let gw: Gateway;
let ops: Ops;
let db: Pool;
let prefix: string;
const mail: Notification[] = [];
let clockShift = 0;
const now = () => new Date(Date.now() + clockShift);

beforeAll(async () => {
  prefix = `jrn_t${randomBytes(4).toString('hex')}_`;
  const mfaKey = randomBytes(32);
  gw = await buildGateway({
    databaseUrl: TEST_DATABASE_URL, demo: false, allowedOrigins: [], trustProxy: false, schemaPrefix: prefix, mfaKey, now,
    notify: async (n) => { mail.push(n); },
  });
  ops = await buildOps({
    databaseUrl: TEST_DATABASE_URL, schemaPrefix: prefix, mfaKey, resultSources: 2, jobs: false, now,
    staffTokens: [
      { tokenSha256: sha(TOKENS.compliance), staffId: 'comp-1', roles: ['compliance'] },
      { tokenSha256: sha(TOKENS.trader), staffId: 'trader-1', roles: ['trader'] },
      { tokenSha256: sha(TOKENS.feed), staffId: 'feed-1', roles: ['feed', 'feed-primary'] },
      { tokenSha256: sha(TOKENS.feed2), staffId: 'feed-2', roles: ['feed-secondary'] },
      { tokenSha256: sha(TOKENS.finance), staffId: 'fin-1', roles: ['finance'] },
    ],
  });
  db = createPool(TEST_DATABASE_URL, gw.schemas.identity);
});
afterAll(async () => {
  await ops?.app.close();
  await gw?.app.close();
  for (const s of SERVICES) await db.query(`DROP SCHEMA IF EXISTS ${prefix}${s} CASCADE`);
  await db.end();
});

let seq = 0;
/** Registers, verifies the email from the sent link, gets FULL KYC from compliance and signs in. */
const newPlayer = async (opts: { kyc?: boolean; verify?: boolean } = {}) => {
  const n = `${Date.now().toString(36)}${++seq}`;
  const email = `j${n}@example.cm`;
  const reg = await gw.app.inject({
    method: 'POST', url: '/v1/auth/register',
    payload: {
      email, username: `j${n}`, password: PASSWORD, legalName: 'Journey Player', dateOfBirth: '1990-05-17', nationality: 'CM',
      address: { line1: '1 Rue', city: 'Douala' }, country: 'CM', jurisdiction: 'CM', currency: 'XAF',
      termsVersion: '2026-01', acceptedPrivacyNotice: true, ageDeclaration: true,
    },
  });
  expect(reg.statusCode).toBe(202);
  const sent = mail.filter((m) => m.kind === 'EMAIL_VERIFICATION' && m.email === email);
  expect(sent).toHaveLength(1);
  const playerId = (sent[0] as { playerId: string }).playerId;
  if (opts.verify !== false) {
    const v = await gw.app.inject({ method: 'POST', url: '/v1/auth/email/verify', payload: { token: (sent[0] as { token: string }).token } });
    expect(v.statusCode).toBe(204);
  }
  if (opts.kyc !== false) {
    const k = await ops.app.inject({
      method: 'PATCH', url: `/v1/staff/players/${playerId}/kyc`, headers: bearer(TOKENS.compliance), payload: { level: 'FULL', reason: 'Documents checked' },
    });
    expect(k.statusCode).toBe(204);
  }
  const login = await gw.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { identifier: email, password: PASSWORD } });
  return { playerId, email, access: login.json<{ accessToken: string }>().accessToken };
};

const balances = async (access: string) =>
  (await gw.app.inject({ method: 'GET', url: '/v1/wallet/balances?currency=XAF', headers: bearer(access) })).json<{
    balances: { CASH: string; PENDING_WITHDRAWAL: string };
  }>().balances;

const fund = (playerId: string, amount: bigint) =>
  demoDeposit({ rg: ops.services.rg, wallet: ops.services.wallet, now }, playerId, amount, randomUUID());

const openMarket = async (access: string) => {
  await ops.app.inject({ method: 'POST', url: '/v1/feed/events', headers: bearer(TOKENS.feed), payload: demoFeedPayload(now()) });
  const events = (await gw.app.inject({ method: 'GET', url: '/v1/events?sport=soccer', headers: bearer(access) })).json<{ events: { eventId: string }[] }>().events;
  for (const e of events) {
    const m = (await gw.app.inject({ method: 'GET', url: `/v1/events/${e.eventId}`, headers: bearer(access) }))
      .json<{ markets: { marketId: string; type: string; state: string; selections: { selectionId: string; key: string; odds: string }[] }[] }>()
      .markets.find((x) => x.type === '1X2' && x.state === 'OPEN');
    if (m) return m;
  }
  throw new Error('no open market');
};

const bet = async (access: string, selectionId: string, odds: string, stake: string) =>
  gw.app.inject({
    method: 'POST', url: '/v1/bets', headers: { ...bearer(access), 'idempotency-key': randomUUID() },
    payload: { currency: 'XAF', legs: [{ selectionId, odds }], combinationSizes: [1], unitStake: stake, channel: 'WEB' },
  });

describe('self-serve journey', () => {
  it('a new player sees where they stand, verifies by email, and can ask for a new link', async () => {
    const p = await newPlayer({ verify: false, kyc: false });
    const me = await gw.app.inject({ method: 'GET', url: '/v1/me', headers: bearer(p.access) });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      playerId: p.playerId, emailVerified: false, state: 'PENDING_VERIFICATION', kycLevel: 'NONE',
      allowed: { login: true, deposit: false, bet: false, withdraw: false },
    });
    // The first link was sent at registration; a second one within a minute is refused.
    expect((await gw.app.inject({ method: 'POST', url: '/v1/me/email/resend', headers: bearer(p.access) })).statusCode).toBe(429);
    clockShift += 61_000;
    expect((await gw.app.inject({ method: 'POST', url: '/v1/me/email/resend', headers: bearer(p.access) })).statusCode).toBe(202);
    const links = mail.filter((m) => m.kind === 'EMAIL_VERIFICATION' && m.email === p.email) as { token: string }[];
    expect(links).toHaveLength(2);
    expect((await gw.app.inject({ method: 'POST', url: '/v1/auth/email/verify', payload: { token: links[1]!.token } })).statusCode).toBe(204);
    const after = (await gw.app.inject({ method: 'GET', url: '/v1/me', headers: bearer(p.access) })).json();
    expect(after).toMatchObject({ emailVerified: true, state: 'ACTIVE', allowed: { bet: true, withdraw: true } });
    // Verified: no more links.
    expect((await gw.app.inject({ method: 'POST', url: '/v1/me/email/resend', headers: bearer(p.access) })).statusCode).toBe(204);
  });

  it('withdrawals: identity check first, then held, paid by finance, or rejected back to cash', async () => {
    const noKyc = await newPlayer({ kyc: false });
    await fund(noKyc.playerId, 5_000n);
    const refused = await gw.app.inject({
      method: 'POST', url: '/v1/wallet/withdrawals', headers: bearer(noKyc.access), payload: { amount: '1000', requestId: randomUUID() },
    });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ title: 'kyc_required' });

    const p = await newPlayer();
    await fund(p.playerId, 10_000n);
    const requestId = randomUUID();
    const w = await gw.app.inject({ method: 'POST', url: '/v1/wallet/withdrawals', headers: bearer(p.access), payload: { amount: '4000', requestId } });
    expect(w.statusCode).toBe(201);
    const id = w.json<{ withdrawalId: string; status: string }>().withdrawalId;
    expect(w.json()).toMatchObject({ status: 'REQUESTED', amount: '4000' });
    expect(await balances(p.access)).toMatchObject({ CASH: '6000', PENDING_WITHDRAWAL: '4000' });
    // A double click with the same request id holds the money once.
    const again = await gw.app.inject({ method: 'POST', url: '/v1/wallet/withdrawals', headers: bearer(p.access), payload: { amount: '4000', requestId } });
    expect(again.statusCode).toBe(200);
    expect(again.json<{ withdrawalId: string }>().withdrawalId).toBe(id);
    expect(await balances(p.access)).toMatchObject({ CASH: '6000', PENDING_WITHDRAWAL: '4000' });
    // More than the cash balance is refused.
    const tooMuch = await gw.app.inject({ method: 'POST', url: '/v1/wallet/withdrawals', headers: bearer(p.access), payload: { amount: '7000', requestId: randomUUID() } });
    expect(tooMuch.json()).toMatchObject({ title: 'insufficient_funds' });
    // Cameroon rules do not let a player reverse a withdrawal.
    const cancel = await gw.app.inject({ method: 'POST', url: `/v1/wallet/withdrawals/${id}/cancel`, headers: bearer(p.access) });
    expect(cancel.json()).toMatchObject({ title: 'withdrawal_reversal_blocked' });

    // Finance sees the queue and pays it; only finance may.
    expect((await ops.app.inject({ method: 'GET', url: '/v1/finance/withdrawals', headers: bearer(TOKENS.trader) })).statusCode).toBe(403);
    const queue = (await ops.app.inject({ method: 'GET', url: '/v1/finance/withdrawals', headers: bearer(TOKENS.finance) })).json<{ withdrawals: { withdrawalId: string }[] }>();
    expect(queue.withdrawals.map((x) => x.withdrawalId)).toContain(id);
    const paid = await ops.app.inject({ method: 'POST', url: `/v1/finance/withdrawals/${id}/paid`, headers: bearer(TOKENS.finance), payload: { payoutRef: 'MOMO-123' } });
    expect(paid.json()).toMatchObject({ status: 'PAID', payoutRef: 'MOMO-123', closedBy: 'staff:fin-1' });
    expect(await balances(p.access)).toMatchObject({ CASH: '6000', PENDING_WITHDRAWAL: '0' });
    const rejectPaid = await ops.app.inject({ method: 'POST', url: `/v1/finance/withdrawals/${id}/reject`, headers: bearer(TOKENS.finance), payload: { reason: 'too late' } });
    expect(rejectPaid.statusCode).toBe(409);

    // A failed payout goes back to cash.
    const w2 = await gw.app.inject({ method: 'POST', url: '/v1/wallet/withdrawals', headers: bearer(p.access), payload: { amount: '1000', requestId: randomUUID() } });
    const id2 = w2.json<{ withdrawalId: string }>().withdrawalId;
    const rej = await ops.app.inject({ method: 'POST', url: `/v1/finance/withdrawals/${id2}/reject`, headers: bearer(TOKENS.finance), payload: { reason: 'Mobile Money number not registered' } });
    expect(rej.json()).toMatchObject({ status: 'REJECTED' });
    expect(await balances(p.access)).toMatchObject({ CASH: '6000', PENDING_WITHDRAWAL: '0' });
    const list = (await gw.app.inject({ method: 'GET', url: '/v1/wallet/withdrawals', headers: bearer(p.access) })).json<{ withdrawals: { status: string; reason?: string }[] }>();
    expect(list.withdrawals.map((x) => x.status)).toEqual(['REJECTED', 'PAID']);
    expect(list.withdrawals[0]!.reason).toBe('Mobile Money number not registered');
  });
});

describe('16 Nov review fixes', () => {
  it('voiding a market refunds its open bets and the market ends VOIDED', async () => {
    const p = await newPlayer();
    await fund(p.playerId, 10_000n);
    const market = await openMarket(p.access);
    const home = market.selections.find((s) => s.key === 'HOME')!;
    expect((await bet(p.access, home.selectionId, home.odds, '2000')).statusCode).toBe(201);
    expect((await balances(p.access)).CASH).toBe('8000');

    const noKey = await ops.app.inject({ method: 'POST', url: `/v1/trading/markets/${market.marketId}/void`, headers: bearer(TOKENS.trader), payload: { reason: 'Match abandoned' } });
    expect(noKey.statusCode).toBe(400);
    const key = randomUUID();
    const v = await ops.app.inject({
      method: 'POST', url: `/v1/trading/markets/${market.marketId}/void`, headers: { ...bearer(TOKENS.trader), 'idempotency-key': key }, payload: { reason: 'Match abandoned' },
    });
    expect(v.statusCode).toBe(200);
    expect(v.json()).toMatchObject({ status: 'EXECUTED', marketState: 'VOIDED' });
    expect((await balances(p.access)).CASH).toBe('10000');
    const bets = (await gw.app.inject({ method: 'GET', url: '/v1/bets', headers: bearer(p.access) })).json<{ bets: { status: string }[] }>();
    expect(bets.bets[0]!.status).toBe('SETTLED');
    // Repeating the void changes nothing.
    const again = await ops.app.inject({
      method: 'POST', url: `/v1/trading/markets/${market.marketId}/void`, headers: { ...bearer(TOKENS.trader), 'idempotency-key': key }, payload: { reason: 'Match abandoned' },
    });
    expect(again.statusCode).toBe(204);
    expect((await balances(p.access)).CASH).toBe('10000');
  });

  it('a time-out that ends puts a RESTRICTED account back to RESTRICTED, not ACTIVE', async () => {
    const p = await newPlayer();
    const identity = ops.services.identity;
    await identity.setState(p.playerId, 'RESTRICTED', 'staff:comp-1', 'Source of funds review');
    await identity.setState(p.playerId, 'TIMED_OUT', RG_ACTOR, 'rg:timed_out', { until: new Date(now().getTime() + 3_600_000) });
    clockShift += 3_600_001;
    expect((await identity.getStatus(p.playerId))!.state).toBe('RESTRICTED');
    // An account that was ACTIVE still comes back ACTIVE.
    const q = await newPlayer();
    await identity.setState(q.playerId, 'TIMED_OUT', RG_ACTOR, 'rg:timed_out', { until: new Date(now().getTime() + 1_000) });
    await identity.setState(q.playerId, 'TIMED_OUT', RG_ACTOR, 'rg:timed_out', { until: new Date(now().getTime() + 2_000) }); // extended
    clockShift += 2_001;
    expect((await identity.getStatus(q.playerId))!.state).toBe('ACTIVE');
  });

  it('each result source needs its own token, and one token may not hold both', async () => {
    const p = await newPlayer();
    const market = await openMarket(p.access);
    const sel = market.selections[0]!.selectionId;
    const asSecondary = await ops.app.inject({
      method: 'POST', url: '/v1/feed/results', headers: bearer(TOKENS.feed),
      payload: { results: [{ selectionId: sel, source: 'secondary', resultVersion: 1, outcome: 'WON' }] },
    });
    expect(asSecondary.statusCode).toBe(403);
    const primary = await ops.app.inject({
      method: 'POST', url: '/v1/feed/results', headers: bearer(TOKENS.feed),
      payload: { results: [{ selectionId: sel, source: 'primary', resultVersion: 1, outcome: 'WON' }] },
    });
    expect(primary.json()).toMatchObject({ intake: [{ status: 'PENDING' }] });
    const secondary = await ops.app.inject({
      method: 'POST', url: '/v1/feed/results', headers: bearer(TOKENS.feed2),
      payload: { results: [{ selectionId: sel, source: 'secondary', resultVersion: 1, outcome: 'WON' }] },
    });
    expect(secondary.json()).toMatchObject({ intake: [{ status: 'CONFIRMED' }] });
    expect(() =>
      parseStaffTokens(JSON.stringify([{ tokenSha256: sha('x'), staffId: 'both', roles: ['feed-primary', 'feed-secondary'] }])),
    ).toThrow(/both feed-primary and feed-secondary/);
  });
});

describe('verification and reset emails', () => {
  it('links point at the player site and a failed send does not throw', async () => {
    const v = renderEmail({ kind: 'EMAIL_VERIFICATION', playerId: randomUUID(), email: 'a@example.cm', token: 'tok_123' }, 'https://play.example.cm/');
    expect(v.text).toContain('https://play.example.cm/verify-email?token=tok_123');
    const r = renderEmail({ kind: 'PASSWORD_RESET', playerId: randomUUID(), email: 'a@example.cm', token: 'tok_456' }, 'https://play.example.cm');
    expect(r.text).toContain('https://play.example.cm/reset-password?token=tok_456');

    const calls: { url: string; init: RequestInit }[] = [];
    const errors: unknown[] = [];
    const ok = emailNotifier({
      apiKey: 'k', from: 'Bets <no-reply@example.cm>', siteUrl: 'https://play.example.cm',
      fetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}', { status: 200 }); }) as typeof fetch,
      onError: (e) => errors.push(e),
    });
    await ok({ kind: 'REGISTRATION_CONFLICT', email: 'a@example.cm' });
    expect(calls[0]!.url).toBe(RESEND_URL);
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ to: ['a@example.cm'], subject: 'Someone tried to register with your email' });
    const failing = emailNotifier({
      apiKey: 'k', from: 'x@example.cm', siteUrl: 'https://play.example.cm',
      fetch: (async () => new Response('', { status: 500 })) as typeof fetch, onError: (e) => errors.push(e),
    });
    await expect(failing({ kind: 'REGISTRATION_CONFLICT', email: 'a@example.cm' })).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
  });
});
