// Player withdrawals on the public gateway, and the finance payout queue on the ops service.
// The gateway applies the checks that need identity and responsible gambling; the wallet moves the money.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError, fromMinor, type PlayerId } from '@bp/common';
import { isAllowed, type Identity } from '@bp/identity';
import type { ResponsibleGambling } from '@bp/rg';
import type { Withdrawal, Withdrawals } from '@bp/wallet';
import { DEMO_ACTOR } from './demo.js';
import {
  depositView, MAX_MM_DEPOSIT, MAX_MM_PAYOUT, MIN_MM_DEPOSIT, MIN_MM_PAYOUT, MOBILE_MONEY_CURRENCY, type MobileMoney,
} from './mobile-money.js';
import { normaliseUgPhone, verifySignature, type PaRecord } from './paymentagent.js';

export const MIN_WITHDRAWAL = 100n;
export const MAX_WITHDRAWAL = 10_000_000n;
const KYC_FOR_WITHDRAWAL = new Set(['FULL', 'ENHANCED']);

export interface CashierDeps {
  identity: Identity;
  rg: ResponsibleGambling;
  withdrawals: Withdrawals;
  now: () => Date;
  /** Demo mode pays a request out at once (play money leaves the wallet, nothing is sent). */
  demo: boolean;
  /** Uganda Mobile Money; null when PaymentAgent is not configured. */
  mobileMoney: MobileMoney | null;
}

const invalid = (issues: z.ZodIssue[]) =>
  new AppError('validation_error', 400, 'The request is invalid.', {
    errors: issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  });

const parse = <S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> => {
  const r = schema.safeParse(data);
  if (!r.success) throw invalid(r.error.issues);
  return r.data;
};

const requestBody = z
  .object({
    amount: z
      .string()
      .regex(/^\d{1,9}$/, 'XAF minor units as a string')
      .transform((s) => BigInt(s))
      .refine((v) => v >= MIN_WITHDRAWAL && v <= MAX_WITHDRAWAL, 'amount must be 100 to 10000000'),
    requestId: z.string().uuid(),
    /** Mobile Money number, required for UGX accounts when Mobile Money is on. */
    phone: z.string().max(20).optional(),
  })
  .strict();
const depositBody = z
  .object({
    amount: z.string().regex(/^\d{1,9}$/, 'whole UGX as a string').transform((s) => BigInt(s))
      .refine((v) => v >= MIN_MM_DEPOSIT && v <= MAX_MM_DEPOSIT, 'amount must be 1000 to 5000000'),
    phone: z.string().max(20),
    requestId: z.string().uuid(),
  })
  .strict();
const idParams = z.object({ id: z.string().uuid() }).strict();
const paidBody = z.object({ payoutRef: z.string().trim().min(1).max(200) }).strict();
const rejectBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export const withdrawalView = (w: Withdrawal) => ({
  withdrawalId: w.id,
  amount: fromMinor(w.amount, w.currency),
  currency: w.currency,
  status: w.status,
  createdAt: w.createdAt.toISOString(),
  closedAt: w.closedAt?.toISOString() ?? null,
  ...(w.status === 'REJECTED' ? { reason: w.closeReason } : {}),
});

/** Player routes: request, list and cancel a withdrawal. */
export const playerCashierRoutes = (
  app: FastifyInstance,
  deps: CashierDeps,
  authenticate: (req: FastifyRequest) => Promise<{ playerId?: string }>,
): void => {
  const player = async (req: FastifyRequest): Promise<PlayerId> => {
    const { playerId } = await authenticate(req);
    if (!playerId) throw new AppError('forbidden', 403, 'Player access only.');
    return playerId;
  };

  app.post('/v1/wallet/withdrawals', async (req, reply) => {
    const playerId = await player(req);
    const body = parse(requestBody, req.body);
    const status = await deps.identity.getStatus(playerId);
    if (!status) throw new AppError('forbidden', 403, 'Player access only.');
    if (!isAllowed(status.state, 'withdraw')) {
      throw new AppError('account_not_active', 403, `Withdrawals are not available while the account is ${status.state}`, { state: status.state });
    }
    if (!KYC_FOR_WITHDRAWAL.has(status.kycLevel)) {
      throw new AppError('kyc_required', 403, 'Identity verification is needed before a withdrawal', { required: 'FULL' });
    }
    // A UGX account with Mobile Money on is paid to a Uganda MTN or Airtel number.
    let phone: string | null = null;
    if (deps.mobileMoney && status.currency === MOBILE_MONEY_CURRENCY && !deps.demo) {
      phone = normaliseUgPhone(body.phone ?? '');
      if (!phone) throw new AppError('invalid_phone', 400, 'Enter a Uganda MTN or Airtel Mobile Money number');
      if (body.amount < MIN_MM_PAYOUT || body.amount > MAX_MM_PAYOUT) {
        throw new AppError('invalid_amount', 400, 'Mobile Money withdrawals are 500 to 5,000,000 UGX');
      }
      if (!(await deps.mobileMoney.isProvenNumber(playerId, phone))) {
        throw new AppError('payout_number_not_verified', 403, 'Withdrawals go only to a Mobile Money number you have deposited from');
      }
    }
    const { withdrawal, replayed } = await deps.withdrawals.request(playerId, status.currency, body.amount, body.requestId, phone);
    const at = deps.now();
    // Counted once per withdrawal (same ref on a replay).
    await deps.rg.recordWithdrawal(playerId, withdrawal.currency, withdrawal.amount, `withdrawal:${withdrawal.id}`, at);
    let result = withdrawal;
    if (deps.demo && withdrawal.status === 'REQUESTED') {
      result = await deps.withdrawals.markPaid(withdrawal.id, DEMO_ACTOR, 'demo: nothing sent');
    }
    return reply.status(replayed ? 200 : 201).send(withdrawalView(result));
  });

  app.post('/v1/wallet/deposits', async (req, reply) => {
    const playerId = await player(req);
    const mm = deps.mobileMoney;
    if (!mm) throw new AppError('deposits_unavailable', 503, 'Mobile Money deposits are not available yet');
    const body = parse(depositBody, req.body);
    const status = await deps.identity.getStatus(playerId);
    if (!status) throw new AppError('forbidden', 403, 'Player access only.');
    if (!isAllowed(status.state, 'deposit')) {
      throw new AppError('account_not_active', 403, `Deposits are not available while the account is ${status.state}`, { state: status.state });
    }
    if (status.currency !== MOBILE_MONEY_CURRENCY) {
      throw new AppError('currency_not_supported', 422, `Mobile Money deposits are in ${MOBILE_MONEY_CURRENCY}; this account is in ${status.currency}`);
    }
    const phone = normaliseUgPhone(body.phone);
    if (!phone) throw new AppError('invalid_phone', 400, 'Enter a Uganda MTN or Airtel Mobile Money number');
    const { deposit, replayed } = await mm.deposit(playerId, body.amount, phone, body.requestId);
    return reply.status(replayed ? 200 : 201).send(depositView(deposit));
  });

  app.get('/v1/wallet/deposits', async (req) => {
    const playerId = await player(req);
    return { deposits: deps.mobileMoney ? (await deps.mobileMoney.listDeposits(playerId)).map(depositView) : [] };
  });

  app.get('/v1/wallet/deposits/:id', async (req) => {
    const playerId = await player(req);
    const { id } = parse(idParams, req.params);
    if (!deps.mobileMoney) throw new AppError('not_found', 404, 'Deposit not found');
    return depositView(await deps.mobileMoney.getDeposit(playerId, id));
  });

  app.get('/v1/wallet/withdrawals', async (req) => {
    const playerId = await player(req);
    return { withdrawals: (await deps.withdrawals.list(playerId)).map(withdrawalView) };
  });

  app.post('/v1/wallet/withdrawals/:id/cancel', async (req) => {
    const playerId = await player(req);
    const { id } = parse(idParams, req.params);
    const at = deps.now();
    const gate = await deps.rg.checkWithdrawalReversal(playerId, at);
    if (!gate.allowed) throw new AppError(gate.code, 403, gate.detail);
    const w = await deps.withdrawals.cancel(playerId, id);
    await deps.rg.recordWithdrawalCancelled(playerId, w.currency, w.amount, `withdrawal:${w.id}`, at);
    return withdrawalView(w);
  });
};

/** Finance routes on the ops service: the payout queue, mark paid, reject. */
export const financeCashierRoutes = (
  app: FastifyInstance,
  deps: Pick<CashierDeps, 'rg' | 'withdrawals' | 'now' | 'mobileMoney'>,
  authenticate: (req: FastifyRequest) => Promise<{ staffId: string; roles: string[] }>,
): void => {
  const finance = async (req: FastifyRequest): Promise<string> => {
    const who = await authenticate(req);
    if (!who.roles.includes('finance')) throw new AppError('forbidden', 403, 'Finance role required');
    return who.staffId;
  };
  const staffView = (w: Withdrawal) => ({
    ...withdrawalView(w), playerId: w.playerId, closedBy: w.closedBy, payoutRef: w.payoutRef,
    mobileMoney: w.phoneLast4 ? { phone: `•••${w.phoneLast4}`, reference: w.payoutReference } : null,
    firstApprovedBy: w.firstApprovedBy,
    awaitingSecondApproval: w.status === 'REQUESTED' && w.firstApprovedBy !== null,
  });

  app.get('/v1/finance/withdrawals', async (req) => {
    await finance(req);
    return { withdrawals: (await deps.withdrawals.open()).map(staffView) };
  });
  app.post('/v1/finance/withdrawals/:id/send', async (req) => {
    const staffId = await finance(req);
    const { id } = parse(idParams, req.params);
    if (!deps.mobileMoney) throw new AppError('payouts_unavailable', 503, 'Mobile Money payouts are not configured');
    return staffView(await deps.mobileMoney.sendPayout(id, staffId));
  });

  app.post('/v1/finance/withdrawals/:id/paid', async (req) => {
    const staffId = await finance(req);
    const { id } = parse(idParams, req.params);
    const { payoutRef } = parse(paidBody, req.body);
    return staffView(await deps.withdrawals.markPaid(id, staffId, payoutRef));
  });
  app.post('/v1/finance/withdrawals/:id/reject', async (req) => {
    const staffId = await finance(req);
    const { id } = parse(idParams, req.params);
    const { reason } = parse(rejectBody, req.body);
    const w = await deps.withdrawals.reject(id, staffId, reason);
    await deps.rg.recordWithdrawalCancelled(w.playerId, w.currency, w.amount, `withdrawal:${w.id}`, deps.now());
    return staffView(w);
  });
};

/**
 * PaymentAgent pushes paid and failed results here. The signature is checked over the raw bytes before any
 * parsing; a repeat changes nothing; the answer is quick (the work is two small transactions).
 */
export const paymentAgentWebhook = async (app: FastifyInstance, mm: MobileMoney, log: (msg: string) => void): Promise<void> => {
  await app.register(async (hook) => {
    hook.removeAllContentTypeParsers();
    hook.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
    hook.post('/v1/payments/paymentagent-webhook', async (req, reply) => {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!verifySignature(raw, req.headers['x-paymentagent-signature'], mm.webhookSecret)) {
        return reply.status(401).send({ error: 'bad_signature' });
      }
      let event: { event?: string; mode?: string; data?: PaRecord };
      try {
        event = JSON.parse(raw.toString('utf8'));
      } catch {
        return reply.status(400).send({ error: 'bad_json' });
      }
      const data = event.data;
      const testEvent = event.mode === 'test' || req.headers['x-paymentagent-mode'] === 'test' || data?.mode === 'test';
      if (testEvent !== (mm.mode === 'test') || !data || typeof data.reference !== 'string') {
        // A test result is never real money (and a live key never expects one): acknowledge and ignore.
        log('paymentagent webhook ignored');
        return reply.status(200).send({ ok: true, ignored: true });
      }
      // The body is only a hint: the record is fetched again from PaymentAgent before anything changes.
      const providerId = typeof data.id === 'string' ? data.id : '';
      if (event.event === 'collection.updated') await mm.onCollectionEvent(data.reference, providerId);
      else if (event.event === 'payout.updated') await mm.onPayoutEvent(data.reference, providerId);
      return reply.status(200).send({ ok: true });
    });
  });
};
