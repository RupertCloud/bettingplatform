# Improvements: open defects, gaps and the launch checklist

**Snapshot:** commit `9091687` (head of PR #2), checked on 27 Dec 2026.
**Sources:** the [19 Oct PR #1 review](https://github.com/RupertCloud/bettingplatform/pull/1), the 15 Nov health check, the 16 Nov PR #2 review, and a new read of the code. Each item below was checked against the code at this commit. Items that PR #2 already fixed are listed at the end.

## How items are ranked

Score = frequency (1 to 10) × severity (1 to 10). A score of 5 or more means "fix in code". Under 5 means "log it and leave it".

## 1. Fix before any real money (security and money bugs)

| # | Problem | Where | Score | Fix |
| --- | --- | --- | --- | --- |
| 1 | Live API keys (QuickNode ×2, Infura) are in the code, and old secrets (`ADMIN_TOKEN`, `SESSION_SECRET`, `ENCRYPTION_KEY`, a NodeReal key) are in git history. | `frontend/src/App.tsx:53,56`, `frontend/src/utils/connectors.ts:10`, history of `main` | 10×9 = 90 | Rotate every key at the provider first. Then remove them from the files and purge history. |
| 2 | Voiding a market refunds nobody. Bets stay OPEN, liability stays held, and a later feed result can pay out on a void market. | `platform/services/catalogue/src/catalogue.ts` `voidMarket` | 4×10 = 40 | Void every open leg through settlement (odds 1.00), release liability, and require a second approver. |
| 3 | When a time-out or self-exclusion ends, the account always goes to ACTIVE, even if it was RESTRICTED, SUSPENDED or unverified before. | `platform/services/identity/src/identity.ts` `endExpiredRestriction` | 3×9 = 27 | Store the state before the restriction and restore it. |
| 4 | One feed token can send both `primary` and `secondary` results, so one leaked token can confirm a result and trigger payouts. | `platform/services/gateway/src/ops.ts:86` | 3×9 = 27 | Give each source its own role and token. Derive `source` from the token, not the body. |
| 5 | The README ops deploy sets `RESULT_SOURCES=1`, which turns off the two-feed check. In that mode, a later disagreeing feed is ignored. | `platform/README.md:99`, `settlement.ts` single-source path | 5×8 = 40 | Set `RESULT_SOURCES=2` in the README. In single-source mode, still compare a late secondary and open a mismatch. |
| 6 | No email or SMS is sent. Identity calls a `notify` hook, but nothing fills it, so email verification and password reset links never reach the player outside demo mode. | `platform/services/gateway/src/services.ts`, `main.ts` | 10×8 = 80 | Wire a mail provider (with SPF, DKIM, DMARC) into `notify`. |
| 7 | The web proxy forwards the browser's `X-Forwarded-For` unchanged, so with `TRUST_PROXY=true` the login throttle can be dodged. | `app/api/[...path]/route.js:119-120` | 5×7 = 35 | Drop the client's XFF and set only the real client IP. Set `TRUST_PROXY` to the proxy's address range. |
| 8 | The web site sends no security headers (no CSP, HSTS, frame-ancestors, nosniff). "Place bet" and "Self-exclude" can be clickjacked. | `next.config.mjs` | 5×6 = 30 | Add a `headers()` block in `next.config.mjs`. |
| 9 | Refresh grace gives a new token pair to every replay within 10 s, so token theft is not detected. | `identity.ts` refresh | 3×7 = 21 | One pair per rotated token. |
| 10 | MFA enrol and disable check the password with no throttle (unlimited guesses, 64 MiB Argon2 each). | `identity.ts` | 3×6 = 18 | Apply the login throttle to these routes. |
| 11 | Demo mode is refused only when `NODE_ENV=production` exactly. A `staging` deploy pointed at a real database can mint cash. | `gateway/src/main.ts` | 2×9 = 18 | Refuse demo mode unless an explicit `ALLOW_DEMO_MONEY` flag and a non-production database name are both set. |
| 12 | One finance user can waive any clawback alone. | `settlement.ts:536` | 2×7 = 14 | Four-eyes above a threshold. |
| 13 | Odds staleness is tracked per feed, not per event. A poll that repeats old odds can lift a suspension. | `catalogue.ts:132-135, 383` | 4×6 = 24 | Track `prices_at` per event and check odds timestamps. |
| 14 | Minute jobs re-lock many rows (`sweepOpenBets`, `settleRecentMarkets`), which will slow live settlement at volume. | `gateway/src/jobs.ts` and callers | 3×5 = 15 | Narrow the queries to legs resulted since the last run. |
| 15 | No lint command anywhere. | repo | 10×1 = 10 | Add ESLint to both packages and to CI. |

**Logged only (score under 5):** cash-out state never set, DORMANT never set, feed path skips the market state table, stale RG rule proposals stay PENDING. See `health-checks/2026-11-15-low-score-backlog.md` in the project files.

## 2. Build next (biggest gaps against the SRS)

In order of what blocks a real launch:

1. **Payments (PAY):** one Mobile Money aggregator (MTN MoMo, Orange Money) with signed webhooks, then withdrawals with the closed-loop rule and an approval queue.
2. **KYC (KYC):** one e-verification provider with document upload fallback, plus sanctions and PEP screening.
3. **Notifications (NTF):** transactional email and SMS (verification, reset, deposit, withdrawal).
4. **Back-office screens (BO):** player 360, KYC queue, payments queue, trader liability view, all on the existing ops API, with SSO and data masking.
5. **AML (AML):** transaction-monitoring rules and a case queue.
6. **Observability:** error tracking, structured logs, uptime checks, cost alerts.
7. **French (ACC-020):** the CEMAC launch market needs French from day one.
8. **Cash out (BET-008, STL-011):** the state already exists and players expect it.

## 3. Launch checklist (owner's 20 checks, SRS 8.3)

| # | Check | State |
| --- | --- | --- |
| 1 | No API keys in frontend or git | **Fail.** Keys in `frontend/src` and history. |
| 2 | Rotate committed keys | **Fail.** Not rotated. |
| 3 | Rate limiting | Partial. Login throttle exists but can be dodged (item 7). No general API limit. |
| 4 | Auth on every route | Pass on the gateway and ops API (role checks on every staff route). |
| 5 | Users see only their own data | Pass. Every player query is scoped to the token's player. |
| 6 | Server-side validation | Pass. Every route uses a zod schema. |
| 7 | Spending cap on providers | Not started. |
| 8 | No stack traces in errors | Pass. Errors go out as problem+json without stacks. |
| 9 | Error tracking | Not started. |
| 10 | Tested backup restore | Not started. |
| 11 | 404 and 500 pages | Pass (`app/not-found.jsx`, `app/error.jsx`). |
| 12 | Works on a cheap Android phone | Not tested. |
| 13 | Nothing slower than 3 s | Not measured. |
| 14 | Meta tags and OG image | Partial. Title, description and Open Graph text are in `app/layout.jsx`; there is no OG image. |
| 15 | Privacy policy and terms | Not started. |
| 16 | Drop-off analytics | Not started. |
| 17 | End-to-end tests of signup, payment, reset | Partial. Signup, deposit (demo), bet and settle are tested. Real payment and reset email are not. |
| 18 | Emails not in spam | Not started (no email is sent at all). |
| 19 | Contact route for users | Not started. |
| 20 | Rollback plan | Not started. |

**Score: 6 pass, 4 partial, 10 not started or failing.**

## 4. Fixed already (no action)

PR #2 fixed these items from the 19 Oct review: demo mode and a missing MFA key are refused in production; a feed update with no prices no longer reopens markets; MFA enrolment needs the password; two tabs refreshing no longer log the player out; late-opening bets are swept and settled; feed-vs-manual result conflicts go to a trader; review items can be closed; the ops service now mounts settlement and staff routes and runs the timed jobs, so bets settle in a real deploy.
