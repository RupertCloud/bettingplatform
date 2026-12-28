# Platform status: what is done and how far

**Snapshot:** commit `9091687`, the head of draft PR #2 (`claude/project-thread-pz7xh3`), which sits on draft PR #1 (`claude/project-thread-e9n5qg`). Checked on 27 Dec 2026. Other work may land on top of this commit later. Check `git log` before you trust a line here.

## In one paragraph

The core of a sportsbook works end to end in code: a player can register, get money (demo only), see odds, place singles, multiples and system bets, and get paid when results arrive. The money engine (ledger) and responsible-gambling tools are the strongest parts. The platform is **not ready for real money**: there are no real payments, no KYC provider, no emails or SMS, no back-office screens, no AML, and leaked keys are still in the repository. By the SRS, about **45 % of the Must requirements** are done (36 % of all requirements).

## Proof that it works

| Check | Result on 27 Dec 2026 |
| --- | --- |
| `platform/`: `npm run build` | Pass |
| `platform/`: `npm test` against PostgreSQL 16 | **371 of 371 pass** (9 suites, including 8 end-to-end tests) |
| Repo root: `npm test` (web site helpers) | **10 of 10 pass** |
| Lint | No lint command exists |
| CI on PR #2 | Green |

The end-to-end tests run all six services against one real database. One test follows the SRS worked example: a treble with a void leg settles at stake × the two winning prices.

## How it is built

```mermaid
flowchart LR
  P[Player browser] --> W[Next.js web site<br/>repo root, Firebase App Hosting]
  W -->|/api proxy, httpOnly cookies, CSRF check| G[Gateway<br/>public API, Cloud Run]
  S[Staff tools / feed poller] -->|staff tokens| O[Ops service<br/>ops-main.js]
  G --> ID[identity]
  G --> WA[wallet]
  G --> CA[catalogue]
  G --> BE[betting]
  G --> RG[rg]
  G --> ST[settlement]
  O --> CA
  O --> ST
  O --> ID
  O --> J[timed jobs<br/>sweeps, settlement, expiries]
  ID & WA & CA & BE & RG & ST --> DB[(PostgreSQL<br/>one schema per service)]
```

- `platform/` is a TypeScript npm-workspaces monorepo: six services, a shared `packages/common`, the gateway, and `tests/e2e`.
- The **gateway** is the only public API. The **ops service** (added in PR #2) carries staff routes, feed and result intake, and the timed jobs. Without it, bets never settle.
- The **web site** is at the repo root, because Firebase App Hosting failed with it in a subfolder.

## What is done, by area

| Area | Done | Not done |
| --- | --- | --- |
| Accounts and login | Register, age check, unique email/phone, Argon2id passwords, rotating refresh tokens, TOTP MFA, session list and revoke, password reset tokens, account states | SMS OTP, duplicate-account detection, profile edit, self-close, account history export, English/French |
| KYC | KYC levels gate deposits and bets | Any KYC provider, document upload, sanctions/PEP screening, EDD, geolocation |
| Wallet | Double-entry ledger, whole minor units, idempotency keys, no negative balances, reversing corrections, hourly reconciliation, four-eyes on large adjustments | Bonus funding order, live balance push, multi-currency |
| Payments | Demo deposit (refused in production by PR #2) | Every real payment: Mobile Money, cards, withdrawals, webhooks, PSP reconciliation |
| Sports data | Feed ingest, internal catalogue, market states, auto-close at start, change flags, price history, manual events | Live scores, search, a real second feed, per-event staleness |
| Trading and risk | Margins, trader overrides, live liability, stake limits, risk profiles, auto-suspend on liability, in-play delay | Manual bet referral, fraud patterns, integrity reports, trader screens |
| Betting | Single, multiple and system bets, atomic checks, odds-change setting, idempotent submission, clear rejection reasons, booking codes, bet history page | Cash out, odds formats, quick bet, bet builder |
| Settlement | Won/lost/void/half/dead-heat, multiples, idempotent payouts, resettlement by difference, late-bet void, manual settle with four-eyes | Refund on market void, cash-out settlement, winnings tax, speed targets |
| Responsible gambling | Deposit/loss/stake/session limits, 24 h cooling-off, time-out, self-exclusion across brands, reality check, harm score, interventions, affordability, marketing exclusion, versioned rules | Self-assessment test, header session timer, withdrawal prompt on exclusion |
| Back office | Ops API with trader, compliance and finance roles, audit records | Any screen, SSO, data masking, player 360, dashboards, CMS, exports |
| Bonuses, AML, notifications, reporting, affiliates, support | Nothing | All |

The full list, one line per requirement, is in [srs-coverage.md](srs-coverage.md).

## Where we are on the SRS release plan (SRS 8.4)

| Phase | State |
| --- | --- |
| 0. Remediate (rotate keys, purge history) | **Not done.** QuickNode and Infura keys are still in `frontend/src/App.tsx:53,56` and `frontend/src/utils/connectors.ts:10`, and old secrets are in git history. |
| 1. Foundation (identity, KYC, ledger, payments, back office, CI/CD, observability) | **About half.** Identity, ledger and CI are done. KYC, payments, back office and observability are not. |
| 2. Sportsbook MVP (feed, pre-match, singles and multiples, settlement, RG, AML) | **Mostly done**, except AML and the open settlement findings. |
| 3. Live and risk (in-play, delay, liability, trader tools, cash out, second feed) | **Started.** Delay and liability exist. Trader screens, cash out and a real second feed do not. |
| 4. Certification and launch | Not started. |
| 5. Growth (bonuses, affiliates, casino, Web3) | Not started. |

## Pull requests

| PR | Branch | State | What it holds |
| --- | --- | --- | --- |
| #1 | `claude/project-thread-e9n5qg` → `main` | Draft, CI green | SRS, auth fixes, the six services, gateway, web site |
| #2 | `claude/project-thread-pz7xh3` → #1 | Draft, CI green | Ops service, timed jobs, fixes for stuck states |

`main` still holds only the old showcase code, and its build and test fail. Nothing reaches users until #1 (and #2) merge.

## Open questions from the SRS (8.6), still open

1. Confirm the launch country and licence type (default: a CEMAC country, XAF, Mobile Money).
2. Confirm capacity figures (50,000 players at once, 500 bets per second).
3. Choose the primary and secondary odds feeds.
4. Decide if casino and Web3 move into Release 1 (default: no).
5. Legal review of data residency and crypto.
