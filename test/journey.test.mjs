import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journey } from '../lib/journey.mjs';

const allowed = (all) => ({ login: true, deposit: all, bet: all, withdraw: all });
const me = (over = {}) => ({ emailVerified: true, state: 'ACTIVE', kycLevel: 'FULL', allowed: allowed(true), stateUntil: null, ...over });
const status = (j) => Object.fromEntries(j.steps.map((s) => [s.id, s.status]));

test('a new player is asked to confirm their email first', () => {
  const j = journey({ me: me({ emailVerified: false, state: 'PENDING_VERIFICATION', kycLevel: 'NONE', allowed: { login: true, deposit: false, bet: false, withdraw: false } }) });
  assert.equal(j.next.id, 'email');
  assert.equal(status(j).identity, 'waiting');
  assert.equal(j.notice, null);
});

test('after email, the player waits for the identity check and nothing else is offered', () => {
  const j = journey({ me: me({ kycLevel: 'NONE' }) });
  assert.equal(status(j).email, 'done');
  assert.equal(status(j).identity, 'waiting');
  assert.equal(j.next, null);
});

test('demo: verified players go straight to adding money, then betting, then withdrawing', () => {
  assert.equal(journey({ me: me(), demo: true }).next.id, 'deposit');
  assert.equal(journey({ me: me(), cash: '5000', demo: true }).next.id, 'bet');
  const j = journey({ me: me(), cash: '7000', betCount: 2, demo: true });
  assert.equal(j.next.id, 'withdraw');
  assert.equal(status(j).bet, 'done');
});

test('without demo there is no deposit to act on yet, so nothing is offered', () => {
  const j = journey({ me: me() });
  assert.equal(status(j).deposit, 'todo');
  assert.equal(j.next, null);
});

test('a player taking a break is told why and until when', () => {
  const j = journey({ me: me({ state: 'TIMED_OUT', stateUntil: '2026-12-30T09:00:00Z', allowed: { login: true, deposit: false, bet: false, withdraw: true } }), cash: '100', betCount: 1 });
  assert.match(j.notice, /Taking a break/);
  assert.match(j.notice, /30 Dec 2026/);
  assert.equal(j.next.id, 'withdraw');
});

test('an unverified demo account that is already active skips the email step', () => {
  const j = journey({ me: me({ emailVerified: false }), demo: true });
  assert.equal(status(j).email, 'done');
});

test('with Mobile Money on, a verified player is sent to add money', () => {
  const j = journey({ me: me(), mobileMoney: true });
  assert.equal(j.next.id, 'deposit');
  assert.match(j.next.detail, /Mobile Money/);
});
