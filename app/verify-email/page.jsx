import { Suspense } from 'react';
import VerifyEmail from './VerifyEmail';

export const metadata = { title: 'Confirm your email' };

export default function VerifyEmailPage() {
  return (
    <div className="narrow">
      <h1 className="page-title">Confirm your email</h1>
      <Suspense fallback={<p className="muted">Checking your link...</p>}>
        <VerifyEmail />
      </Suspense>
    </div>
  );
}
