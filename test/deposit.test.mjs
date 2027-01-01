import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failureText, isFinalError } from '../lib/deposit.mjs';
import { journey } from '../lib/journey.mjs';

test('a deposit failure never claims "no money was taken" unless the code proves it', () => {
  assert.match(failureText('expired'), /No money was taken/);
  assert.doesNotMatch(failureText('amount_mismatch'), /No money was taken/);
  assert.match(failureText('amount_mismatch'), /team will check/);
  for (const code of ['something_new', 'constructor', '__proto__', 'toString', undefined, null]) {
    assert.doesNotMatch(failureText(code), /No money was taken/);
    assert.equal(typeof failureText(code), 'string');
  }
});

test('only a refusal gets a new request id; a lost answer keeps it so a retry never prompts twice', () => {
  assert.equal(isFinalError(400), true);
  assert.equal(isFinalError(403), true);
  assert.equal(isFinalError(409), true);
  assert.equal(isFinalError(0), false);
  assert.equal(isFinalError(502), false);
});

test('an account in another currency gets a notice, never an empty balance or a next step', () => {
  const me = { emailVerified: true, state: 'ACTIVE', kycLevel: 'FULL', currency: 'XAF', allowed: { login: true, deposit: true, bet: true, withdraw: true } };
  const j = journey({ me, cash: '0', siteCurrency: 'UGX' });
  assert.equal(j.next, null);
  assert.match(j.notice, /account is in XAF.*works in UGX/);
  assert.equal(journey({ me, cash: '0', siteCurrency: 'XAF', demo: true }).notice, null);
});

test('the market falls back to Cameroon and formats in its currency', async () => {
  const saved = process.env.NEXT_PUBLIC_MARKET;
  try {
    process.env.NEXT_PUBLIC_MARKET = 'ZZ';
    assert.equal((await import('../lib/market.mjs?zz')).MARKET.currency, 'XAF');
    process.env.NEXT_PUBLIC_MARKET = 'UG';
    assert.equal((await import('../lib/market.mjs?ug')).MARKET.currency, 'UGX');
  } finally {
    if (saved === undefined) delete process.env.NEXT_PUBLIC_MARKET;
    else process.env.NEXT_PUBLIC_MARKET = saved;
  }
});
