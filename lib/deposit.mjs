// Mobile Money deposit screen rules, kept apart from the component so they can be tested.

const FAILURES = new Map([
  ['expired', 'The payment was not approved in time. No money was taken.'],
  ['rejected', 'The payment could not be started. Check the number and try again.'],
  ['failed', 'The payment was declined (for example a low balance or wrong PIN). No money was taken.'],
  ['not_started', 'The payment was never sent to your phone. No money was taken.'],
  // Money was collected, but not the amount asked: it is held for our team, never lost.
  ['amount_mismatch', 'We received a different amount than you asked for, so it was not added yet. Our team will check it and contact you.'],
]);

/** Text for a FAILED deposit. An unknown code never claims that no money was taken: we cannot know that. */
export const failureText = (code) =>
  FAILURES.get(code) ?? 'The payment did not go through. If your Mobile Money balance went down, contact support and we will check it.';

/**
 * A refusal (4xx) is final, so the next try needs a new request id. A lost answer (no connection, 5xx) keeps
 * the same id, so a retry can never send a second prompt.
 */
export const isFinalError = (status) => status >= 400 && status < 500;
