'use client';

import { useEffect, useRef, useState } from 'react';
import { api, describeError, newRequestId } from '../../lib/api';
import { formatXaf, parseStake } from '../../lib/format.mjs';

const MIN = 1_000n;
const MAX = 5_000_000n;
const POLL_MS = 5_000;
const POLL_FOR_MS = 10 * 60_000;

/**
 * Mobile Money deposit: the player's phone gets a prompt to approve. The money shows as added only once
 * the platform says the payment is PAID.
 */
export default function MobileMoneyDeposit({ onPaid }) {
  const [amount, setAmount] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [deposit, setDeposit] = useState(null);
  const [error, setError] = useState(null);
  const [requestId, setRequestId] = useState(newRequestId);
  const started = useRef(0);

  const value = parseStake(amount);
  const valid = value !== null && BigInt(value) >= MIN && BigInt(value) <= MAX && phone.replace(/\D/g, '').length >= 9;

  // While pending, ask the platform every few seconds (it checks PaymentAgent at most every 15 s).
  useEffect(() => {
    if (deposit?.status !== 'PENDING') return undefined;
    const t = setTimeout(async () => {
      if (Date.now() - started.current > POLL_FOR_MS) return;
      const res = await api(`/v1/wallet/deposits/${deposit.depositId}`);
      if (res.ok) {
        setDeposit(res.data);
        if (res.data.status === 'PAID') onPaid?.();
      }
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [deposit, onPaid]);

  const submit = async (e) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    // The same request id is reused until a result comes back, so a retry never sends a second prompt.
    const res = await api('/v1/wallet/deposits', { method: 'POST', body: { amount: value, phone, requestId } });
    setBusy(false);
    if (!res.ok) {
      setError(describeError(res.error));
      return;
    }
    started.current = Date.now();
    setDeposit(res.data);
    setRequestId(newRequestId());
    if (res.data.status === 'PAID') onPaid?.();
  };

  const again = () => {
    setDeposit(null);
    setAmount('');
  };

  if (deposit) {
    const s = deposit.status;
    return (
      <div className="card form">
        <h2>Add money</h2>
        {s === 'PENDING' ? (
          <div className="note" role="status">
            Check your phone ({deposit.phone}) and approve the payment of {formatXaf(deposit.amountCharged ?? deposit.amount)}.
            {deposit.amountCharged && deposit.amountCharged !== deposit.amount ? ' This includes the Mobile Money fee.' : ''} We are waiting for it.
          </div>
        ) : s === 'PAID' ? (
          <div className="note note-ok" role="status">
            {formatXaf(deposit.amount)} is in your wallet.
          </div>
        ) : (
          <div className="note note-error" role="alert">
            {FAILURES[deposit.failureCode] ?? 'The payment did not go through. No money was taken.'}
          </div>
        )}
        {s !== 'PENDING' ? (
          <button type="button" className="btn btn-primary btn-block" onClick={again}>
            {s === 'PAID' ? 'Add more' : 'Try again'}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <form className="card form" onSubmit={submit}>
      <h2>Add money</h2>
      <p className="small muted">Pay from MTN or Airtel Mobile Money. A small fee may be added; your phone shows the total.</p>
      <label className="field">
        <span>Mobile Money number</span>
        <input inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d\s+]/g, ''))} />
      </label>
      <label className="field">
        <span>Amount (1,000 to 5,000,000)</span>
        <input inputMode="numeric" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d\s,]/g, ''))} />
      </label>
      {error ? (
        <div className="note note-error" role="alert">
          {error}
        </div>
      ) : null}
      <button type="submit" className="btn btn-primary btn-block" disabled={!valid || busy}>
        {busy ? 'Sending...' : 'Send payment prompt'}
      </button>
    </form>
  );
}

const FAILURES = {
  expired: 'The payment was not approved in time. No money was taken.',
  rejected: 'The payment could not be started. Check the number and try again.',
  failed: 'The payment was declined (for example a low balance or wrong PIN). No money was taken.',
};
