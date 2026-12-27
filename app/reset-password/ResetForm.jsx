'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, describeError } from '../../lib/api';

const MIN_LENGTH = 10;

export default function ResetForm() {
  const token = useSearchParams().get('token') ?? '';
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get('password') ?? '');
    if (password !== String(f.get('confirm') ?? '')) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await api('/v1/auth/password-reset/confirm', { method: 'POST', body: { token, newPassword: password } });
    setBusy(false);
    if (res.ok) setDone(true);
    else setError(describeError(res.error));
  };

  if (!token) {
    return (
      <div className="card">
        <p>This link is incomplete. Ask for a new one.</p>
        <Link href="/forgot-password" className="btn btn-primary btn-block">
          Send me a new link
        </Link>
      </div>
    );
  }
  if (done) {
    return (
      <div className="card">
        <div className="note note-ok" role="status">
          Your password is changed. You are signed out on every device.
        </div>
        <Link href="/login" className="btn btn-primary btn-block">
          Sign in
        </Link>
      </div>
    );
  }
  return (
    <form className="card form" onSubmit={submit}>
      <label className="field">
        <span>New password (at least {MIN_LENGTH} characters)</span>
        <input name="password" type="password" autoComplete="new-password" minLength={MIN_LENGTH} maxLength={256} required />
      </label>
      <label className="field">
        <span>Type it again</span>
        <input name="confirm" type="password" autoComplete="new-password" minLength={MIN_LENGTH} maxLength={256} required />
      </label>
      {error ? (
        <div className="note note-error" role="alert">
          {error} {/expired|invalid/i.test(error) ? <Link href="/forgot-password">Send me a new link.</Link> : null}
        </div>
      ) : null}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
        {busy ? 'Saving...' : 'Save new password'}
      </button>
    </form>
  );
}
