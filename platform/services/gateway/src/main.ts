// Process entry point: reads configuration from the environment, migrates, listens, and shuts down on SIGTERM.
import { buildGateway } from './gateway.js';
import { emailNotifier } from './notify.js';
import { paymentAgentFromEnv } from './paymentagent.js';

const env = process.env;

const trustProxy = (raw: string | undefined): boolean | string => {
  if (raw === undefined || raw === '' || raw === 'false') return false;
  if (raw === 'true') return true;
  return raw; // comma-separated addresses or CIDRs
};

const mfaKey = (raw: string | undefined): Buffer | undefined => {
  if (!raw) return undefined;
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('MFA_KEY must be 32 bytes, base64-encoded');
  return key;
};

const main = async (): Promise<void> => {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  const port = Number(env.PORT ?? 8080);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('PORT must be a TCP port number');

  const key = mfaKey(env.MFA_KEY);
  const production = env.NODE_ENV === 'production';
  // Demo mode activates accounts with full KYC and credits play money as real CASH: never in production.
  if (production && env.DEMO_MODE === 'true') {
    throw new Error('DEMO_MODE=true is refused when NODE_ENV=production; run the demo with NODE_ENV=staging');
  }
  if (production && !key) throw new Error('MFA_KEY is required when NODE_ENV=production');
  // Without email a new player can never verify their address or reset a password, so production needs it.
  const email = env.EMAIL_API_KEY && env.EMAIL_FROM && env.SITE_URL
    ? emailNotifier({
        apiKey: env.EMAIL_API_KEY, from: env.EMAIL_FROM, siteUrl: env.SITE_URL,
        // Only the message: never the address, token or key.
        onError: (err) => console.error('email send failed:', err instanceof Error ? err.message : 'unknown error'),
      })
    : undefined;
  if (production && !email && env.DEMO_MODE !== 'true') {
    throw new Error('EMAIL_API_KEY, EMAIL_FROM and SITE_URL are required when NODE_ENV=production');
  }
  const paymentAgent = paymentAgentFromEnv(env);
  const { app } = await buildGateway({
    databaseUrl,
    demo: env.DEMO_MODE === 'true',
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o !== ''),
    trustProxy: trustProxy(env.TRUST_PROXY),
    ...(key ? { mfaKey: key } : {}),
    ...(email ? { notify: email } : {}),
    ...(paymentAgent ? { paymentAgent } : {}),
    logger: true,
  });
  if (!key) app.log.warn('MFA_KEY not set: using a random key, so MFA enrolments do not survive a restart');
  if (!email) app.log.warn('EMAIL_API_KEY, EMAIL_FROM or SITE_URL not set: no verification or reset emails are sent');

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'shutting down');
    app.close().then(
      () => process.exit(0),
      (err: unknown) => {
        app.log.error({ err }, 'shutdown failed');
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  await app.listen({ host: '0.0.0.0', port });
};

main().catch((err: unknown) => {
  // Configuration and start-up errors only; DATABASE_URL itself is never printed.
  console.error('gateway failed to start:', err instanceof Error ? err.message : err);
  process.exit(1);
});
