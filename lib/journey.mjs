// The player's path from sign-up to first withdrawal, worked out from what the platform says about them.
// Pure, so `node --test` covers it. Statuses: done, current (the next thing to do), todo, waiting (on us).

const VERIFIED_KYC = new Set(['FULL', 'ENHANCED']);

/** Plain words for each account state. */
export const STATE_TEXT = {
  PENDING_VERIFICATION: 'Waiting for email confirmation',
  ACTIVE: 'Active',
  RESTRICTED: 'Restricted: you can withdraw, but not deposit or bet',
  SUSPENDED: 'Suspended',
  SELF_EXCLUDED: 'Self-excluded: you can withdraw, but not deposit or bet',
  TIMED_OUT: 'Taking a break: you can withdraw, but not deposit or bet',
  CLOSED: 'Closed',
  DORMANT: 'Dormant: you can withdraw, but not deposit or bet',
};

const positive = (amount) => /^\d+$/.test(String(amount ?? '')) && BigInt(amount) > 0n;

/**
 * me: GET /v1/me. cash: CASH balance as a string. betCount: bets placed. demo: demo mode is on.
 * mobileMoney: real deposits by Mobile Money are on for this player's currency.
 * siteCurrency: the currency this site works in; an account in another currency gets a notice and no next step.
 * Returns { steps, next, notice }: next is the first step to act on (null when nothing is left),
 * notice explains a restriction when the account cannot bet.
 */
export function journey({ me, cash = '0', betCount = 0, demo = false, mobileMoney = false, siteCurrency = null }) {
  const emailDone = me.emailVerified || me.state !== 'PENDING_VERIFICATION';
  const idDone = VERIFIED_KYC.has(me.kycLevel);
  const funded = positive(cash) || betCount > 0;
  const steps = [
    { id: 'join', label: 'Create your account', status: 'done' },
    {
      id: 'email',
      label: 'Confirm your email',
      status: emailDone ? 'done' : 'current',
      detail: emailDone ? null : 'Open the link we emailed you. It works for 15 minutes; you can ask for a new one below.',
    },
    {
      id: 'identity',
      label: 'Identity check',
      status: idDone ? 'done' : 'waiting',
      detail: idDone ? null : 'Our team checks your details before your first bet or withdrawal. You do not need to do anything; this page updates when it is done.',
    },
    {
      id: 'deposit',
      label: demo ? 'Add demo money' : 'Add money',
      status: funded ? 'done' : 'todo',
      href: '/wallet',
      detail: funded
        ? null
        : demo
          ? 'Demo money is free and has no cash value.'
          : mobileMoney
            ? 'Pay from MTN or Airtel Mobile Money. Approve the prompt on your phone.'
            : 'Mobile Money deposits are coming soon.',
    },
    { id: 'bet', label: 'Place your first bet', status: betCount > 0 ? 'done' : 'todo', href: '/' },
    {
      id: 'withdraw',
      label: 'Withdraw your winnings',
      status: 'todo',
      href: '/wallet',
      detail: 'Any time you have cash in your wallet.',
    },
  ];

  // The first step the player can act on now becomes "current". Steps after a waiting step stay todo.
  let next = null;
  for (const s of steps) {
    if (s.status === 'done') continue;
    if (s.status === 'waiting' || s.status === 'current') {
      next = s.status === 'current' ? s : null;
      break;
    }
    const canAct =
      (s.id === 'deposit' && (demo || mobileMoney) && me.allowed?.deposit) ||
      (s.id === 'bet' && funded && me.allowed?.bet) ||
      (s.id === 'withdraw' && positive(cash) && me.allowed?.withdraw);
    if (canAct) {
      s.status = 'current';
      next = s;
    }
    break;
  }

  if (siteCurrency && me.currency && me.currency !== siteCurrency) {
    return { steps, next: null, notice: currencyNotice(me.currency, siteCurrency) };
  }
  let notice = null;
  if (!me.allowed?.bet && me.state !== 'PENDING_VERIFICATION') {
    const until = me.stateUntil ? ` until ${formatDate(me.stateUntil)}` : '';
    notice = `${STATE_TEXT[me.state] ?? me.state}${until}.`;
  }
  return { steps, next, notice };
}

const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' });
export const formatDate = (iso) => fmt.format(new Date(iso));

/** An account is never converted or relabelled: one in another currency cannot be used on this site. */
export const currencyNotice = (accountCurrency, siteCurrency) =>
  `Your account is in ${accountCurrency}, but this site works in ${siteCurrency}, so your balance and bets are not shown here. Please contact support.`;
