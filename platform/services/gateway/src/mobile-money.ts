// Mobile Money deposits and payouts through PaymentAgent (Uganda, UGX). Money reaches a player's CASH only
// when PaymentAgent says a collection is "paid" for exactly the amount asked, by webhook or by a check-in.
import { createHash, randomUUID } from 'node:crypto';
import { AppError, fromMinor, type Currency, type Minor, type PlayerId } from '@bp/common';
import type { ResponsibleGambling } from '@bp/rg';
import type { Wallet, Withdrawal, Withdrawals } from '@bp/wallet';
import { maskPhone, type PaRecord, type PaResult, type PaymentAgent } from './paymentagent.js';

export const MOBILE_MONEY_CURRENCY: Currency = 'UGX';
export const MIN_MM_DEPOSIT = 1_000n;
export const MAX_MM_DEPOSIT = 5_000_000n;
/** PaymentAgent's payout range. */
export const MIN_MM_PAYOUT = 500n;
export const MAX_MM_PAYOUT = 5_000_000n;
/** Payouts above this need two different finance users (Amonte, 1 Jan 2027). */
export const MM_SECOND_APPROVAL_OVER = 1_000_000n;
/** Per-player hash of a number, so a paid deposit can prove it without keeping the number. */
const phoneHash = (playerId: PlayerId, phone: string): string => createHash('sha256').update(`${playerId}:${phone}`).digest('hex');
const PAYMENTAGENT_ACTOR = 'system:paymentagent';

export type DepositStatus = 'PENDING' | 'PAID' | 'FAILED';

export interface Deposit {
  id: string;
  playerId: PlayerId;
  reference: string;
  currency: Currency;
  amount: Minor;
  phoneLast4: string;
  status: DepositStatus;
  providerId: string | null;
  failureCode: string | null;
  amountCharged: Minor | null;
  createdAt: Date;
}

interface DepositRow {
  id: string; player_id: string; request_id: string; reference: string; currency: Currency; amount: bigint; phone_last4: string; phone: string | null;
  status: DepositStatus; provider_id: string | null; failure_code: string | null; amount_charged: bigint | null; created_at: Date;
  rg_passed_at: Date | null;
}

const toDeposit = (r: DepositRow): Deposit => ({
  id: r.id, playerId: r.player_id, reference: r.reference, currency: r.currency, amount: BigInt(r.amount), phoneLast4: r.phone_last4,
  status: r.status, providerId: r.provider_id, failureCode: r.failure_code,
  amountCharged: r.amount_charged === null ? null : BigInt(r.amount_charged), createdAt: r.created_at,
});

export const depositView = (d: Deposit) => ({
  depositId: d.id,
  amount: fromMinor(d.amount, d.currency),
  amountCharged: d.amountCharged === null ? null : fromMinor(d.amountCharged, d.currency),
  currency: d.currency,
  phone: maskPhone(d.phoneLast4),
  status: d.status,
  failureCode: d.failureCode,
  createdAt: d.createdAt.toISOString(),
});

export interface MobileMoneyDeps {
  agent: PaymentAgent;
  wallet: Wallet;
  withdrawals: Withdrawals;
  rg: ResponsibleGambling;
  now: () => Date;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

/** Codes a player can act on; everything else is "could not start the payment". */
const PLAYER_ERRORS: Record<string, [number, string]> = {
  invalid_phone: [400, 'This is not a Uganda MTN or Airtel Mobile Money number'],
  invalid_amount: [400, 'This amount cannot be paid by Mobile Money'],
};

/** True only when PaymentAgent's error proves the payment was never created there. */
const nothingSent = (res: Extract<PaResult, { kind: 'error' }>, firstSend: boolean): boolean =>
  !res.retry && (firstSend || res.http === 400);

export class MobileMoney {
  constructor(private readonly d: MobileMoneyDeps) {}

  get webhookSecret(): string {
    return this.d.agent.webhookSecret;
  }
  get mode(): 'test' | 'live' {
    return this.d.agent.mode;
  }
  withdrawalByPayoutReference(reference: string): Promise<Withdrawal | null> {
    return this.d.withdrawals.byPayoutReference(reference);
  }

  private log(msg: string, extra: Record<string, unknown> = {}): void {
    this.d.log?.(msg, extra);
  }

  // ---------- Deposits ----------

  /** Starts a deposit: saves it (with its reference) first, then asks PaymentAgent to prompt the phone. */
  async deposit(playerId: PlayerId, amount: Minor, phone: string, requestId: string): Promise<{ deposit: Deposit; replayed: boolean }> {
    const at = this.d.now();
    const id = randomUUID();
    const reference = `DEP-${id.replace(/-/g, '').slice(0, 16)}`;
    const saved = await this.d.wallet.inTx(async (c) => {
      const ins = await c.query<DepositRow>(
        `INSERT INTO deposits (id, player_id, request_id, reference, currency, amount, phone_last4, phone, phone_hash, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING', $10, $10) ON CONFLICT (player_id, request_id) DO NOTHING RETURNING *`,
        [id, playerId, requestId, reference, MOBILE_MONEY_CURRENCY, amount, phone.slice(-4), phone, phoneHash(playerId, phone), at],
      );
      if (ins.rows[0]) return { row: ins.rows[0], replayed: false };
      const prior = (await c.query<DepositRow>('SELECT * FROM deposits WHERE player_id = $1 AND request_id = $2', [playerId, requestId])).rows[0]!;
      if (BigInt(prior.amount) !== amount) throw new AppError('idempotency_conflict', 409, 'This request id was used for a different deposit');
      return { row: prior, replayed: true };
    });
    if (saved.replayed) return { deposit: toDeposit(saved.row), replayed: true };

    // Responsible gambling counts the deposit now; a failure later records it as declined. Until rg_passed_at is
    // set the deposit is never sent: if this check throws or the process stops here, the check-in job fails it.
    const gate = await this.d.rg.checkAndRecordDeposit(playerId, MOBILE_MONEY_CURRENCY, amount, `deposit:${id}`, at);
    if (!gate.allowed) {
      await this.failDeposit(id, null, gate.code, false);
      throw new AppError(gate.code, 403, gate.detail);
    }
    await this.d.wallet.inTx((c) => c.query("UPDATE deposits SET rg_passed_at = $2 WHERE id = $1 AND status = 'PENDING'", [id, this.d.now()]));
    const res = await this.d.agent.createCollection({ amount: Number(amount), phone, reference, narration: 'Wallet deposit' });
    const deposit = await this.applyCollection(id, res, true);
    if (res.kind === 'error' && !res.retry) {
      const [status, text] = PLAYER_ERRORS[res.code] ?? [502, 'The Mobile Money payment could not be started. Please try again.'];
      throw new AppError(res.code in PLAYER_ERRORS ? res.code : 'payment_not_started', status, text);
    }
    return { deposit, replayed: false };
  }

  /** Payouts go only to a number the player has paid in from (Amonte, 1 Jan 2027). */
  async isProvenNumber(playerId: PlayerId, phone: string): Promise<boolean> {
    const { rows } = await this.d.wallet.inTx((c) =>
      c.query("SELECT 1 FROM deposits WHERE player_id = $1 AND status = 'PAID' AND phone_hash = $2 LIMIT 1", [playerId, phoneHash(playerId, phone)]),
    );
    return rows.length > 0;
  }

  async listDeposits(playerId: PlayerId, limit = 20): Promise<Deposit[]> {
    const { rows } = await this.d.wallet.inTx((c) =>
      c.query<DepositRow>('SELECT * FROM deposits WHERE player_id = $1 ORDER BY created_at DESC LIMIT $2', [playerId, limit]),
    );
    return rows.map(toDeposit);
  }

  /** A player's deposit; a pending one is checked with PaymentAgent at most every 15 seconds. */
  async getDeposit(playerId: PlayerId, id: string): Promise<Deposit> {
    const d = await this.loadDeposit(id);
    if (!d || d.playerId !== playerId) throw new AppError('not_found', 404, 'Deposit not found');
    if (d.status !== 'PENDING') return d;
    return (await this.checkDeposit(id)) ?? d;
  }

  /** Re-sends (same reference) or re-checks one pending deposit, unless it was checked in the last 15 s. */
  async checkDeposit(id: string): Promise<Deposit | null> {
    const claimed = await this.d.wallet.inTx(async (c) =>
      (await c.query<DepositRow>(
        `UPDATE deposits SET checked_at = $2 WHERE id = $1 AND status = 'PENDING' AND (checked_at IS NULL OR checked_at < $3) RETURNING *`,
        [id, this.d.now(), new Date(this.d.now().getTime() - 15_000)],
      )).rows[0],
    );
    if (!claimed) return null;
    if (!claimed.rg_passed_at) {
      // Responsible gambling never allowed it (its check failed or the process stopped): it was never sent.
      await this.failDeposit(id, null, 'not_started', true);
      return this.loadDeposit(id);
    }
    // No PaymentAgent id means we never heard back: send the same reference again (it never prompts twice).
    const res = claimed.provider_id
      ? await this.d.agent.getCollection(claimed.provider_id)
      : await this.d.agent.createCollection({ amount: Number(claimed.amount), phone: claimed.phone ?? '', reference: claimed.reference, narration: 'Wallet deposit' });
    return this.applyCollection(id, res, false);
  }

  /**
   * Applies PaymentAgent's view of a collection. Idempotent: a repeat changes nothing.
   * An error ends the deposit only when it proves nothing was sent: a refusal of the first send, or a 400
   * (the same body is refused every time). Any other error (404, 401, 429 on a re-check or a re-send) leaves
   * it PENDING for the next check: the player may still approve the prompt.
   */
  async applyCollection(id: string, res: PaResult, firstSend: boolean): Promise<Deposit> {
    if (res.kind === 'error') {
      if (nothingSent(res, firstSend)) await this.failDeposit(id, null, res.code, true);
      else if (!res.retry) this.log('mobile money deposit check failed; will check again', { depositId: id, code: res.code });
      return (await this.loadDeposit(id))!;
    }
    return this.applyCollectionRecord(id, res.record);
  }

  async applyCollectionRecord(id: string, r: PaRecord): Promise<Deposit> {
    if (r.status === 'paid') await this.creditDeposit(id, r);
    else if (r.status === 'failed') await this.failDeposit(id, r.id, r.failureCode ?? 'failed', true);
    else await this.d.wallet.inTx((c) =>
      c.query("UPDATE deposits SET provider_id = $2, amount_charged = COALESCE($3, amount_charged), updated_at = $4 WHERE id = $1 AND status = 'PENDING'",
        [id, r.id, r.amountCharged ?? null, this.d.now()]),
    );
    return (await this.loadDeposit(id))!;
  }

  async depositByReference(reference: string): Promise<Deposit | null> {
    const { rows } = await this.d.wallet.inTx((c) => c.query<DepositRow>('SELECT * FROM deposits WHERE reference = $1', [reference]));
    return rows[0] ? toDeposit(rows[0]) : null;
  }

  /**
   * Pending deposits for the check-in job: older than a minute, not checked in the last 15 s (in the last hour
   * once a deposit is an hour old). There is no cut-off, so a late "paid" is still credited.
   */
  async pendingDeposits(now: Date, limit = 20): Promise<string[]> {
    const t = (ms: number) => new Date(now.getTime() - ms);
    const { rows } = await this.d.wallet.inTx((c) =>
      c.query<{ id: string }>(
        `SELECT id FROM deposits WHERE status = 'PENDING' AND created_at < $1
           AND (checked_at IS NULL OR checked_at < CASE WHEN created_at < $2::timestamptz THEN $3::timestamptz ELSE $4::timestamptz END)
         ORDER BY checked_at NULLS FIRST LIMIT $5`,
        [t(60_000), t(3_600_000), t(3_600_000), t(15_000), limit],
      ),
    );
    return rows.map((r) => r.id);
  }

  private async loadDeposit(id: string): Promise<Deposit | null> {
    const { rows } = await this.d.wallet.inTx((c) => c.query<DepositRow>('SELECT * FROM deposits WHERE id = $1', [id]));
    return rows[0] ? toDeposit(rows[0]) : null;
  }

  /** Credits CASH once, and only for the amount and currency the player asked for. */
  private async creditDeposit(id: string, r: PaRecord): Promise<void> {
    const credited = await this.d.wallet.inTx(async (c, post) => {
      const cur = (await c.query<DepositRow>('SELECT * FROM deposits WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!cur || cur.status !== 'PENDING') return null;
      if (r.currency !== MOBILE_MONEY_CURRENCY || BigInt(r.amount) !== BigInt(cur.amount)) {
        // Never credit a different amount; finance looks at it by hand.
        await c.query("UPDATE deposits SET status = 'FAILED', failure_code = 'amount_mismatch', provider_id = $2, phone = NULL, updated_at = $3 WHERE id = $1",
          [id, r.id, this.d.now()]);
        this.log('mobile money deposit amount mismatch: needs finance review', { depositId: id });
        return 'mismatch';
      }
      await post({
        idempotencyKey: `deposit:mm:${id}`,
        reason: 'DEPOSIT',
        reference: `deposit:${id}`,
        actor: PAYMENTAGENT_ACTOR,
        lines: [
          { account: { owner: 'OPERATOR', kind: 'PSP_CLEARING', currency: cur.currency }, amount: -BigInt(cur.amount) },
          { account: { owner: 'PLAYER', playerId: cur.player_id, kind: 'CASH', currency: cur.currency }, amount: BigInt(cur.amount) },
        ],
      });
      await c.query(
        "UPDATE deposits SET status = 'PAID', provider_id = $2, amount_charged = COALESCE($3, amount_charged), phone = NULL, updated_at = $4 WHERE id = $1",
        [id, r.id, r.amountCharged ?? null, this.d.now()],
      );
      return 'paid';
    });
    if (credited === 'mismatch') {
      const d = (await this.loadDeposit(id))!;
      await this.d.rg.recordDepositDeclined(d.playerId, d.currency, d.amount, `deposit:${id}`, this.d.now());
    }
  }

  private async failDeposit(id: string, providerId: string | null, code: string, declineInRg: boolean): Promise<void> {
    const row = await this.d.wallet.inTx(async (c) =>
      (await c.query<DepositRow>(
        `UPDATE deposits SET status = 'FAILED', failure_code = $2, provider_id = COALESCE($3, provider_id), phone = NULL, updated_at = $4
         WHERE id = $1 AND status = 'PENDING' RETURNING *`,
        [id, code, providerId, this.d.now()],
      )).rows[0],
    );
    if (row && declineInRg) {
      await this.d.rg.recordDepositDeclined(row.player_id, row.currency, BigInt(row.amount), `deposit:${id}`, this.d.now());
    }
  }

  // ---------- Payouts ----------

  /** Finance approves: the withdrawal is sent by Mobile Money. Paid or failed arrives by webhook or check-in. */
  async sendPayout(withdrawalId: string, staffId: string): Promise<Withdrawal> {
    const { withdrawal, started, awaitingSecond } = await this.d.withdrawals.startPayout(withdrawalId, staffId, MM_SECOND_APPROVAL_OVER);
    if (awaitingSecond) return withdrawal;
    return this.pushPayout(withdrawal, started);
  }

  /** Sends (or re-sends with the same reference) or re-checks a PROCESSING withdrawal. */
  async pushPayout(w: Withdrawal, firstSend = false): Promise<Withdrawal> {
    if (w.status !== 'PROCESSING') return w;
    const res = w.providerId
      ? await this.d.agent.getPayout(w.providerId)
      : await this.d.agent.createPayout({ amount: Number(w.amount), phone: w.phone!, reference: w.payoutReference!, narration: 'Withdrawal' });
    return this.applyPayout(w.id, res, firstSend && !w.providerId);
  }

  /** Same rule as deposits: only a proven "nothing was sent" hands the withdrawal back to finance. */
  async applyPayout(withdrawalId: string, res: PaResult, firstSend: boolean): Promise<Withdrawal> {
    if (res.kind === 'error') {
      if (nothingSent(res, firstSend)) {
        await this.d.withdrawals.stopPayout(withdrawalId);
        const w = (await this.d.withdrawals.get(withdrawalId))!;
        if (w.status === 'REQUESTED') {
          throw new AppError('payout_not_sent', 409, `PaymentAgent refused the payout: ${res.code}`, { withdrawal: w.id, code: res.code });
        }
      }
      // It may have been sent: stay PROCESSING and check again.
      if (!res.retry) this.log('mobile money payout check failed; will check again', { withdrawalId, code: res.code });
      await this.d.withdrawals.notePayout(withdrawalId, null);
      return (await this.d.withdrawals.get(withdrawalId))!;
    }
    return this.applyPayoutRecord(withdrawalId, res.record);
  }

  async applyPayoutRecord(withdrawalId: string, r: PaRecord): Promise<Withdrawal> {
    const w = await this.d.withdrawals.get(withdrawalId);
    if (!w || w.status !== 'PROCESSING') return w!;
    if (r.reference !== w.payoutReference) {
      this.log('mobile money payout record is for another reference: ignored', { withdrawalId });
      return w;
    }
    if (r.status === 'paid') {
      if (r.currency !== MOBILE_MONEY_CURRENCY || BigInt(r.amount) !== w.amount) {
        // Never close on a different amount; it stays PROCESSING for finance to settle with the operator.
        this.log('mobile money payout amount mismatch: needs finance review', { withdrawalId });
        await this.d.withdrawals.notePayout(withdrawalId, r.id);
        return (await this.d.withdrawals.get(withdrawalId))!;
      }
      return this.d.withdrawals.markPaid(withdrawalId, 'paymentagent', r.id, { byProvider: true });
    }
    if (r.status === 'failed') {
      // "failed" always means no money left: the amount goes back to the player's cash.
      const done = await this.d.withdrawals.reject(withdrawalId, 'paymentagent', `Mobile Money payout failed (${r.failureCode ?? 'failed'})`, { byProvider: true });
      await this.d.rg.recordWithdrawalCancelled(done.playerId, done.currency, done.amount, `withdrawal:${done.id}`, this.d.now());
      return done;
    }
    await this.d.withdrawals.notePayout(withdrawalId, r.id);
    return (await this.d.withdrawals.get(withdrawalId))!;
  }

  /**
   * A webhook is only a hint: the record is fetched again from PaymentAgent with our key before anything changes,
   * so a forged or replayed event can at most cause a re-check.
   */
  async onCollectionEvent(reference: string, providerId: string): Promise<void> {
    const d = await this.depositByReference(reference);
    if (!d || d.status !== 'PENDING') return;
    const res = await this.d.agent.getCollection(d.providerId ?? providerId);
    if (res.kind === 'record' && res.record.reference === d.reference) await this.applyCollectionRecord(d.id, res.record);
  }

  async onPayoutEvent(reference: string, providerId: string): Promise<void> {
    const w = await this.d.withdrawals.byPayoutReference(reference);
    if (!w || w.status !== 'PROCESSING') return;
    const res = await this.d.agent.getPayout(w.providerId ?? providerId);
    if (res.kind === 'record') await this.applyPayoutRecord(w.id, res.record);
  }

  /** The check-in job: finishes what a lost webhook would have left pending. One failure does not stop the run. */
  async reconcile(now: Date): Promise<number> {
    let n = 0;
    for (const id of await this.pendingDeposits(now)) {
      try {
        await this.checkDeposit(id);
      } catch (err) {
        this.log('mobile money deposit check failed', { depositId: id, code: (err as AppError).code });
      }
      n++;
    }
    for (const w of await this.d.withdrawals.processing()) {
      try {
        await this.pushPayout(w);
      } catch (err) {
        this.log('mobile money payout not sent', { withdrawalId: w.id, code: (err as AppError).code });
      }
      n++;
    }
    return n;
  }
}
