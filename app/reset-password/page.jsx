import { Suspense } from 'react';
import ResetForm from './ResetForm';

export const metadata = { title: 'Choose a new password' };

export default function ResetPasswordPage() {
  return (
    <div className="narrow">
      <h1 className="page-title">Choose a new password</h1>
      <Suspense fallback={<p className="muted">Loading...</p>}>
        <ResetForm />
      </Suspense>
    </div>
  );
}
