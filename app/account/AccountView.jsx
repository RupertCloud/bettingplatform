'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api, describeError } from '../../lib/api';
import { formatXaf } from '../../lib/format.mjs';
import { STATE_TEXT } from '../../lib/journey.mjs';
import StatusNote from '../../components/StatusNote';
import { useJourney } from '../../components/useJourney';

const MARK = { done: '✓', current: '→', waiting: '…', todo: '' };
const KYC_TEXT = { NONE: 'Not checked yet', BASIC: 'Partly checked', FULL: 'Checked', ENHANCED: 'Checked' };

export default function AccountView() {
  const { result, reload } = useJourney();
  const [resend, setResend] = useState(null);

  if (!result) return <p className="muted">Loading your account...</p>;
  if (!result.ok) return <StatusNote result={result} what="your account" />;
  const { me, cash, journey: j } = result;

  const sendLink = async () => {
    setResend({ busy: true });
    const res = await api('/v1/me/email/resend', { method: 'POST' });
    if (res.ok && res.status === 204) reload();
    setResend(res.ok ? { ok: true, text: `We sent a new link to ${me.email}. It works for 15 minutes.` } : { ok: false, text: describeError(res.error) });
  };

  return (
    <>
      {j.notice ? (
        <div className="note note-warn" role="status">
          {j.notice} <Link href="/responsible-gambling">Responsible gambling</Link>
        </div>
      ) : null}

      <section className="card" aria-labelledby="steps-title">
        <h2 id="steps-title">Your steps</h2>
        <ol className="steps">
          {j.steps.map((s) => (
            <li key={s.id} className={`step step-${s.status}`} aria-current={s.status === 'current' ? 'step' : undefined}>
              <span className="step-mark" aria-hidden="true">
                {MARK[s.status]}
              </span>
              <div>
                <div className="strong">
                  {s.label}
                  <span className="sr-only"> ({s.status === 'waiting' ? 'in progress' : s.status === 'current' ? 'next' : s.status})</span>
                </div>
                {s.detail ? <div className="small muted">{s.detail}</div> : null}
                {s.status === 'current' && s.href ? (
                  <Link href={s.href} className="btn btn-primary btn-sm">
                    {s.label}
                  </Link>
                ) : null}
                {s.id === 'email' && s.status === 'current' ? (
                  <>
                    <button type="button" className="btn btn-primary btn-sm" onClick={sendLink} disabled={resend?.busy}>
                      {resend?.busy ? 'Sending...' : 'Email me a new link'}
                    </button>
                    {resend && !resend.busy ? (
                      <div className={resend.ok ? 'note note-ok' : 'note note-error'} role="status">
                        {resend.text}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="card" aria-labelledby="details-title">
        <h2 id="details-title">Details</h2>
        <dl className="details">
          <dt>Username</dt>
          <dd>{me.username}</dd>
          <dt>Email</dt>
          <dd>
            {me.email} {me.emailVerified ? <span className="muted small">(confirmed)</span> : null}
          </dd>
          <dt>Account</dt>
          <dd>{STATE_TEXT[me.state] ?? me.state}</dd>
          <dt>Identity</dt>
          <dd>{KYC_TEXT[me.kycLevel] ?? me.kycLevel}</dd>
          <dt>Cash</dt>
          <dd>{formatXaf(cash)}</dd>
          <dt>Two-step sign-in</dt>
          <dd>{me.mfaEnabled ? 'On' : 'Off'}</dd>
        </dl>
        <p className="actions">
          <Link href="/wallet" className="btn btn-ghost btn-sm">
            Wallet
          </Link>
          <Link href="/responsible-gambling" className="btn btn-ghost btn-sm">
            Limits and breaks
          </Link>
        </p>
      </section>
    </>
  );
}
