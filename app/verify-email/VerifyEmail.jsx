'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, describeError } from '../../lib/api';

/** Confirms the address from the emailed link once, then points the player at their next step. */
export default function VerifyEmail() {
  const token = useSearchParams().get('token') ?? '';
  const [res, setRes] = useState(null);
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current || !token) return;
    sent.current = true; // the token works once, so never send it twice (React strict mode runs effects twice)
    api('/v1/auth/email/verify', { method: 'POST', body: { token } }).then(setRes);
  }, [token]);

  if (!token) {
    return (
      <div className="note note-error" role="alert">
        This link is incomplete. Open the link from your email again, or sign in and ask for a new one on your Account page.
      </div>
    );
  }
  if (!res) return <p className="muted">Checking your link...</p>;
  if (!res.ok) {
    return (
      <div className="card">
        <div className="note note-error" role="alert">
          {describeError(res.error)}
        </div>
        <p>Sign in and ask for a new link on your Account page.</p>
        <Link href="/account" className="btn btn-primary btn-block">
          Go to my account
        </Link>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="note note-ok" role="status">
        Your email is confirmed.
      </div>
      <p>Next, our team checks your identity. Your Account page shows where you are.</p>
      <Link href="/account" className="btn btn-primary btn-block">
        See my next step
      </Link>
    </div>
  );
}
