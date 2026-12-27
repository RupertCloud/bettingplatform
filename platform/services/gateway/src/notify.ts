// Sends the identity service's emails (verification, password reset, registration clash) through Resend's
// HTTP API. Links point at the player site: SITE_URL/verify-email?token=... and SITE_URL/reset-password?token=...
import type { Notification } from '@bp/identity';

export interface EmailConfig {
  apiKey: string;
  from: string;
  siteUrl: string;
  /** Told about a failed send. The player's action still succeeds, and they can ask for a new link. */
  onError?: (err: unknown) => void;
  /** Injected in tests. */
  fetch?: typeof fetch;
}

export const RESEND_URL = 'https://api.resend.com/emails';

export const renderEmail = (n: Notification, siteUrl: string): { to: string; subject: string; text: string } => {
  const site = siteUrl.replace(/\/+$/, '');
  switch (n.kind) {
    case 'EMAIL_VERIFICATION':
      return {
        to: n.email,
        subject: 'Confirm your email address',
        text: `Welcome. Confirm your email address to start playing:\n\n${site}/verify-email?token=${n.token}\n\nThe link works once and expires in 15 minutes. If it expired, sign in and ask for a new one.\nIf you did not create an account, ignore this email.`,
      };
    case 'PASSWORD_RESET':
      return {
        to: n.email,
        subject: 'Reset your password',
        text: `Use this link to choose a new password:\n\n${site}/reset-password?token=${n.token}\n\nThe link works once and expires in 30 minutes. If you did not ask for this, ignore this email; your password has not changed.`,
      };
    case 'REGISTRATION_CONFLICT':
      return {
        to: n.email,
        subject: 'Someone tried to register with your email',
        text: `Someone tried to create an account with this email address, which already has one.\n\nIf it was you, sign in at ${site}/login or reset your password at ${site}/forgot-password.`,
      };
  }
};

/** Returns identity's notify hook. A failed send never fails the registration or reset that triggered it. */
export const emailNotifier = (cfg: EmailConfig) => {
  const send = cfg.fetch ?? fetch;
  return async (n: Notification): Promise<void> => {
    const mail = renderEmail(n, cfg.siteUrl);
    try {
      const res = await send(RESEND_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: cfg.from, to: [mail.to], subject: mail.subject, text: mail.text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`email provider answered ${res.status}`);
    } catch (err) {
      cfg.onError?.(err);
    }
  };
};
