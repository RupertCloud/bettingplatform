// Player withdrawals: the money moves CASH -> PENDING_WITHDRAWAL on request, then out to the payment
// provider when finance marks it paid, or back to CASH when the player cancels or finance rejects it.
// Each change and its ledger entry commit in one transaction. Account state, KYC and RG checks are the caller's.
import { randomUUID } from 'node:crypto';
import { AppError, type Client, type Currency, type Minor, type PlayerId, type PostingRequest } from '@bp/common';
import type { Wallet } from './ledger.js';

export type WithdrawalStatus = 'REQUESTED' | 'PROCESSING' | 'PAID' | 'CANCELLED' | 'REJECTED';

export interface Withdrawal {
  id: string;
  playerId: PlayerId;
  requestId: string;
  currency: Currency;
  amount: Minor;
  status: WithdrawalStatus;
  createdAt: Date;
  closedAt: Date | null;
  closedBy: string | null;
  closeReason: string | null;
  payoutRef: string | null;
  /** Mobile Money number (+2567...) for a PaymentAgent payout; cleared once the withdrawal is closed. */
  phone: string | null;
  /** Last 4 digits of that number, kept after it is cleared. */
  phoneLast4: string | null;
  /** A large payout's first finance approval; a different person must give the second. */
  firstApprovedBy: string | null;
  payoutReference: string | null;
  providerId: string | null;
}

interface Row {
  id: string; player_id: string; request_id: string; currency: Currency; amount: bigint; status: WithdrawalStatus;
  created_at: Date; closed_at: Date | null; closed_by: string | null; close_reason: string | null; payout_ref: string | null;
  phone: string | null; phone_last4: string | null; first_approved_by: string | null; payout_reference: string | null; provider_id: string | null;
}

const toWithdrawal = (r: Row): Withdrawal => ({
  id: r.id, playerId: r.player_id, requestId: r.request_id, currency: r.currency, amount: BigInt(r.amount), status: r.status,
  createdAt: r.created_at, closedAt: r.closed_at, closedBy: r.closed_by, closeReason: r.close_reason, payoutRef: r.payout_ref,
  phone: r.phone, phoneLast4: r.phone_last4, firstApprovedBy: r.first_approved_by, payoutReference: r.payout_reference, providerId: r.provider_id,
});

const player = (playerId: PlayerId, kind: 'CASH' | 'PENDING_WITHDRAWAL', currency: Currency) =>
  ({ owner: 'PLAYER', playerId, kind, currency }) as const;

export class Withdrawals {
  constructor(
    private readonly wallet: Wallet,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Holds the amount for payout. Idempotent on (playerId, requestId); a replay returns the first withdrawal. */
  request(
    playerId: PlayerId, currency: Currency, amount: Minor, requestId: string, phone: string | null = null,
  ): Promise<{ withdrawal: Withdrawal; replayed: boolean }> {
    if (amount <= 0n) throw new AppError('invalid_amount', 400, 'Amount must be positive');
    const at = this.now();
    return this.wallet.inTx(async (c, post) => {
      const ins = await c.query<Row>(
        `INSERT INTO withdrawals (id, player_id, request_id, currency, amount, status, created_at, phone, phone_last4)
         VALUES ($1, $2, $3, $4, $5, 'REQUESTED', $6, $7, $8) ON CONFLICT (player_id, request_id) DO NOTHING RETURNING *`,
        [randomUUID(), playerId, requestId, currency, amount, at, phone, phone ? phone.slice(-4) : null],
      );
      const row = ins.rows[0];
      if (!row) {
        const prior = toWithdrawal((await c.query<Row>('SELECT * FROM withdrawals WHERE player_id = $1 AND request_id = $2', [playerId, requestId])).rows[0]!);
        // A closed withdrawal keeps only the last 4 digits of its number.
        const samePhone = prior.phone !== null || prior.phoneLast4 === null ? prior.phone === phone : prior.phoneLast4 === phone?.slice(-4);
        if (prior.amount !== amount || prior.currency !== currency || !samePhone) {
          throw new AppError('idempotency_conflict', 409, 'This request id was used for a different withdrawal');
        }
        return { withdrawal: prior, replayed: true };
      }
      await post({
        idempotencyKey: `withdrawal:${row.id}:request`,
        reason: 'WITHDRAWAL_REQUEST',
        reference: `withdrawal:${row.id}`,
        lines: [
          { account: player(playerId, 'CASH', currency), amount: -amount },
          { account: player(playerId, 'PENDING_WITHDRAWAL', currency), amount },
        ],
      });
      return { withdrawal: toWithdrawal(row), replayed: false };
    });
  }

  async list(playerId: PlayerId, limit = 20): Promise<Withdrawal[]> {
    const { rows } = await this.wallet.inTx((c) =>
      c.query<Row>('SELECT * FROM withdrawals WHERE player_id = $1 ORDER BY created_at DESC LIMIT $2', [playerId, limit]),
    );
    return rows.map(toWithdrawal);
  }

  /** Oldest first: the finance payout queue. */
  async open(limit = 100): Promise<Withdrawal[]> {
    const { rows } = await this.wallet.inTx((c) =>
      c.query<Row>("SELECT * FROM withdrawals WHERE status = 'REQUESTED' ORDER BY created_at LIMIT $1", [limit]),
    );
    return rows.map(toWithdrawal);
  }

  async get(id: string): Promise<Withdrawal | null> {
    const { rows } = await this.wallet.inTx((c) => c.query<Row>('SELECT * FROM withdrawals WHERE id = $1', [id]));
    return rows[0] ? toWithdrawal(rows[0]) : null;
  }

  /** Mobile Money payouts still being sent, oldest first, for the check-in job. */
  async processing(limit = 20): Promise<Withdrawal[]> {
    const { rows } = await this.wallet.inTx((c) =>
      c.query<Row>(
        `SELECT * FROM withdrawals WHERE status = 'PROCESSING' AND (checked_at IS NULL OR checked_at < $1)
         ORDER BY checked_at NULLS FIRST, created_at LIMIT $2`,
        [new Date(this.now().getTime() - 15_000), limit],
      ),
    );
    return rows.map(toWithdrawal);
  }

  /**
   * Finance approves a Mobile Money payout: REQUESTED -> PROCESSING with a reference saved before
   * PaymentAgent is called. A repeat returns the same reference, with started=false.
   * Above secondApprovalOver, the first call only records the approval (awaitingSecond); a different staff
   * member's call then starts it. The same person approving twice is refused.
   */
  startPayout(
    id: string, staffId: string, secondApprovalOver: Minor | null = null,
  ): Promise<{ withdrawal: Withdrawal; started: boolean; awaitingSecond?: boolean }> {
    return this.wallet.inTx(async (c) => {
      const cur = (await c.query<Row>('SELECT * FROM withdrawals WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!cur) throw new AppError('not_found', 404, 'Withdrawal not found');
      if (cur.status === 'PROCESSING') return { withdrawal: toWithdrawal(cur), started: false };
      if (cur.status !== 'REQUESTED') throw new AppError('withdrawal_closed', 409, `Withdrawal is already ${cur.status.toLowerCase()}`);
      if (!cur.phone) throw new AppError('no_mobile_money', 409, 'This withdrawal has no Mobile Money number');
      const approver = `staff:${staffId}`;
      if (secondApprovalOver !== null && BigInt(cur.amount) > secondApprovalOver) {
        if (!cur.first_approved_by) {
          const first = await c.query<Row>('UPDATE withdrawals SET first_approved_by = $2 WHERE id = $1 RETURNING *', [id, approver]);
          return { withdrawal: toWithdrawal(first.rows[0]!), started: false, awaitingSecond: true };
        }
        if (cur.first_approved_by === approver) {
          throw new AppError('second_approver_required', 409, 'A different finance user must give the second approval');
        }
      }
      const ref = cur.payout_reference ?? `WD-${id.replace(/-/g, '').slice(0, 16)}`;
      const upd = await c.query<Row>(
        "UPDATE withdrawals SET status = 'PROCESSING', payout_reference = $2, closed_by = $3 WHERE id = $1 RETURNING *",
        [id, ref, `staff:${staffId}`],
      );
      return { withdrawal: toWithdrawal(upd.rows[0]!), started: true };
    });
  }

  /**
   * PaymentAgent refused the first send, so nothing was sent: back to REQUESTED for finance to decide.
   * Never once PaymentAgent has an id for it.
   */
  async stopPayout(id: string): Promise<void> {
    await this.wallet.inTx((c) =>
      c.query(
        "UPDATE withdrawals SET status = 'REQUESTED', closed_by = NULL, first_approved_by = NULL WHERE id = $1 AND status = 'PROCESSING' AND provider_id IS NULL",
        [id],
      ),
    );
  }

  async notePayout(id: string, providerId: string | null): Promise<void> {
    await this.wallet.inTx((c) =>
      c.query('UPDATE withdrawals SET provider_id = COALESCE($2, provider_id), checked_at = $3 WHERE id = $1', [id, providerId, this.now()]),
    );
  }

  async byPayoutReference(reference: string): Promise<Withdrawal | null> {
    const { rows } = await this.wallet.inTx((c) => c.query<Row>('SELECT * FROM withdrawals WHERE payout_reference = $1', [reference]));
    return rows[0] ? toWithdrawal(rows[0]) : null;
  }

  /** The player takes it back. Only their own, and only while REQUESTED. */
  cancel(playerId: PlayerId, id: string): Promise<Withdrawal> {
    return this.close(id, 'CANCELLED', `player:${playerId}`, 'Cancelled by the player', null, playerId);
  }

  /**
   * Finance confirms the provider paid it out; payoutRef is the provider's reference.
   * byProvider: PaymentAgent's own result for a PROCESSING payout. Without it a PROCESSING payout is refused.
   */
  markPaid(id: string, staffId: string, payoutRef: string, opts: { byProvider?: boolean } = {}): Promise<Withdrawal> {
    return this.close(id, 'PAID', `staff:${staffId}`, null, payoutRef, undefined, opts.byProvider);
  }

  /** Finance refuses it, or PaymentAgent's payout failed (byProvider); the money goes back to CASH. */
  reject(id: string, staffId: string, reason: string, opts: { byProvider?: boolean } = {}): Promise<Withdrawal> {
    if (!reason.trim()) throw new AppError('reason_required', 400, 'A reason is required');
    return this.close(id, 'REJECTED', `staff:${staffId}`, reason, null, undefined, opts.byProvider);
  }

  private close(
    id: string, status: Exclude<WithdrawalStatus, 'REQUESTED' | 'PROCESSING'>, by: string, reason: string | null, payoutRef: string | null,
    ownerId?: PlayerId, byProvider = false,
  ): Promise<Withdrawal> {
    const at = this.now();
    return this.wallet.inTx(async (c: Client, post: (r: PostingRequest) => Promise<unknown>) => {
      const cur = (await c.query<Row>('SELECT * FROM withdrawals WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!cur || (ownerId !== undefined && cur.player_id !== ownerId)) throw new AppError('not_found', 404, 'Withdrawal not found');
      if (cur.status === status) return toWithdrawal(cur); // idempotent repeat
      // Checked under the row lock: while PaymentAgent sends a payout, only its result may close it.
      if (cur.status === 'PROCESSING' && !byProvider) {
        throw new AppError('payout_in_progress', 409, 'PaymentAgent is sending this payout; its result will close it');
      }
      const from: WithdrawalStatus[] = byProvider ? ['PROCESSING'] : ['REQUESTED'];
      if (!from.includes(cur.status)) {
        throw new AppError('withdrawal_closed', 409, `Withdrawal is already ${cur.status.toLowerCase()}`);
      }
      const amount = BigInt(cur.amount);
      const pending = player(cur.player_id, 'PENDING_WITHDRAWAL', cur.currency);
      const other = status === 'PAID'
        ? ({ owner: 'OPERATOR', kind: 'PSP_CLEARING', currency: cur.currency } as const)
        : player(cur.player_id, 'CASH', cur.currency);
      await post({
        idempotencyKey: `withdrawal:${id}:${status.toLowerCase()}`,
        reason: status === 'PAID' ? 'WITHDRAWAL_PAID' : 'WITHDRAWAL_CANCELLED',
        reference: `withdrawal:${id}`,
        actor: by,
        lines: [
          { account: pending, amount: -amount },
          { account: other, amount },
        ],
      });
      const upd = await c.query<Row>(
        'UPDATE withdrawals SET status = $2, closed_at = $3, closed_by = $4, close_reason = $5, payout_ref = $6, phone = NULL WHERE id = $1 RETURNING *',
        [id, status, at, by, reason, payoutRef],
      );
      return toWithdrawal(upd.rows[0]!);
    });
  }
}
