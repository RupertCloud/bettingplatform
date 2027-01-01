'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, describeError, newRequestId } from '../../lib/api';
import { formatXaf, parseStake } from '../../lib/format.mjs';
import StatusNote from '../../components/StatusNote';
import { useSlip } from '../../components/SlipProvider';
import { MARKET } from '../../lib/market.mjs';
import MobileMoneyDeposit from './MobileMoneyDeposit';
import { currencyNotice } from '../../lib/journey.mjs';

const WD_STATUS = { REQUESTED: ['Pending', 'pending'], PROCESSING: ['Being sent', 'pending'], PAID: ['Paid', 'settled'], CANCELLED: ['Cancelled', 'rejected'], REJECTED: ['Returned to wallet', 'rejected'] };
const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: MARKET.timeZone });
const DEMO_MIN = 100n;
const DEMO_MAX = 1_000_000n;

export default function WalletView() {
  const { signedIn } = useSlip();
  const [balances, setBalances] = useState(null);
  const [config, setConfig] = useState(null);
  const [accountCurrency, setAccountCurrency] = useState(null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const [withdrawals, setWithdrawals] = useState([]);
  const [out, setOut] = useState('');
  const [outBusy, setOutBusy] = useState(false);
  const [outMessage, setOutMessage] = useState(null);
  const [outRequestId, setOutRequestId] = useState(newRequestId);
  const [outPhone, setOutPhone] = useState('');

  const load = useCallback(() => {
    api('/v1/wallet/withdrawals').then((r) => r.ok && setWithdrawals(r.data?.withdrawals ?? []));
    return api(`/v1/wallet/balances?currency=${MARKET.currency}`).then(setBalances);
  }, []);

  useEffect(() => {
    load();
    api('/v1/config').then(setConfig);
    api('/v1/me').then((r) => r.ok && setAccountCurrency(r.data?.currency ?? null));
  }, [load, signedIn]);

  const value = parseStake(amount);
  const valid = value !== null && BigInt(value) >= DEMO_MIN && BigInt(value) <= DEMO_MAX;

  const deposit = async (e) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setMessage(null);
    const res = await api('/v1/demo/deposit', { method: 'POST', body: { amount: value, requestId: newRequestId() } });
    setBusy(false);
    if (res.ok) {
      setMessage({ ok: true, text: `Added ${formatXaf(value)} of demo money. New balance: ${formatXaf(res.data?.balance)}.` });
      setAmount('');
      load();
    } else {
      setMessage({ ok: false, text: describeError(res.error) });
    }
  };

  const demoOn = config?.ok && config.data?.demo === true;
  // Real Mobile Money for this site's currency: deposits by prompt, withdrawals to a phone number.
  const mm = !demoOn && config?.ok && config.data?.mobileMoney?.currency === MARKET.currency;
  const [wMin, wMax] = mm ? [500n, 5_000_000n] : [100n, 10_000_000n];
  const outValue = parseStake(out);
  const outValid =
    outValue !== null && BigInt(outValue) >= wMin && BigInt(outValue) <= wMax && (!mm || outPhone.replace(/\D/g, '').length >= 9);

  const withdraw = async (e) => {
    e.preventDefault();
    if (!outValid || outBusy) return;
    setOutBusy(true);
    setOutMessage(null);
    // The same request id is reused until it succeeds, so a retry after a dropped connection holds the money once.
    const res = await api('/v1/wallet/withdrawals', { method: 'POST', body: { amount: outValue, requestId: outRequestId, ...(mm ? { phone: outPhone } : {}) } });
    setOutBusy(false);
    if (res.ok) {
      const paid = res.data?.status === 'PAID';
      setOutMessage({
        ok: true,
        text: paid
          ? `${formatXaf(outValue)} of demo money has left your wallet.`
          : `Withdrawal of ${formatXaf(outValue)} requested. We hold it as pending until it is paid out${mm ? ' to your Mobile Money' : ''}.`,
      });
      setOut('');
      setOutRequestId(newRequestId());
      load();
    } else {
      setOutMessage({ ok: false, text: describeError(res.error), account: ['kyc_required', 'account_not_active'].includes(res.error?.code) });
    }
  };

  if (!balances) return <p className="muted">Loading your wallet...</p>;
  if (!balances.ok) return <StatusNote result={balances} what="your wallet" />;
  // Never show another currency's account as an empty balance in this site's currency.
  if (accountCurrency && accountCurrency !== MARKET.currency) {
    return <div className="note note-error" role="alert">{currencyNotice(accountCurrency, MARKET.currency)}</div>;
  }
  const b = balances.data.balances ?? {};
  const demo = config?.ok && config.data?.demo === true;

  return (
    <>
      <div className="card">
        <div className="muted small">Cash balance</div>
        <div className="balance">{formatXaf(b.CASH)}</div>
        {b.BONUS && b.BONUS !== '0' ? (
          <div className="row-between">
            <span className="muted">Bonus</span>
            <span>{formatXaf(b.BONUS)}</span>
          </div>
        ) : null}
        {b.PENDING_WITHDRAWAL && b.PENDING_WITHDRAWAL !== '0' ? (
          <div className="row-between">
            <span className="muted">Pending withdrawal</span>
            <span>{formatXaf(b.PENDING_WITHDRAWAL)}</span>
          </div>
        ) : null}
      </div>

      {demo ? (
        <form className="card form demo" onSubmit={deposit}>
          <h2>
            Add demo money <span className="demo-tag">DEMO</span>
          </h2>
          <p className="small">
            This is a demo site. Demo money is not real money and has no cash value.
          </p>
          <label className="field">
            <span>Amount ({MARKET.currency}, 100 to 1,000,000)</span>
            <input inputMode="numeric" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d\s,]/g, ''))} />
          </label>
          {message ? (
            <div className={message.ok ? 'note note-ok' : 'note note-error'} role="status">
              {message.text}
            </div>
          ) : null}
          <button type="submit" className="btn btn-primary btn-block" disabled={!valid || busy}>
            {busy ? 'Adding...' : 'Add demo money'}
          </button>
        </form>
      ) : null}

      {mm ? <MobileMoneyDeposit onPaid={load} /> : null}

      <form className="card form" onSubmit={withdraw}>
        <h2>Withdraw</h2>
        {demo ? <p className="small">Demo mode: a withdrawal removes demo money from your wallet. Nothing is paid out.</p> : null}
        {mm ? (
          <label className="field">
            <span>Mobile Money number to pay (one you have added money from)</span>
            <input inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" value={outPhone} onChange={(e) => setOutPhone(e.target.value.replace(/[^\d\s+]/g, ''))} />
          </label>
        ) : null}
        <label className="field">
          <span>Amount ({MARKET.currency}, {mm ? '500 to 5,000,000' : '100 to 10,000,000'})</span>
          <input inputMode="numeric" autoComplete="off" value={out} onChange={(e) => setOut(e.target.value.replace(/[^\d\s,]/g, ''))} />
        </label>
        {outMessage ? (
          <div className={outMessage.ok ? 'note note-ok' : 'note note-error'} role="status">
            {outMessage.text} {outMessage.account ? <Link href="/account">My account</Link> : null}
          </div>
        ) : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={!outValid || outBusy}>
          {outBusy ? 'Sending...' : 'Request withdrawal'}
        </button>
      </form>

      {withdrawals.length ? (
        <section className="card" aria-labelledby="wd-title">
          <h2 id="wd-title">Recent withdrawals</h2>
          <ul className="plain-list">
            {withdrawals.map((w) => (
              <li key={w.withdrawalId} className="row-between">
                <span>
                  {formatXaf(w.amount)} <span className="muted small">{when.format(new Date(w.createdAt))}</span>
                  {w.reason ? <span className="small muted"> · {w.reason}</span> : null}
                </span>
                <span className={`status status-${WD_STATUS[w.status]?.[1] ?? 'open'}`}>{WD_STATUS[w.status]?.[0] ?? w.status}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
