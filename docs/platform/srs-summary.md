# SRS in two pages

The full Software Requirements Specification is [`docs/srs/betting-platform-srs.md`](../srs/betting-platform-srs.md) (and `.docx`). It follows ISO/IEC/IEEE 29148. This page is a short guide to it. For the build state of each requirement, see [srs-coverage.md](srs-coverage.md).

## What the product is

A licensable, real-money online sportsbook. It rebuilds the old showcase code in this repo to the standard a gambling regulator expects. A casino lobby and on-chain betting (Azuro) are optional Release 2 modules.

## Decided defaults (confirmed by the owner on 13 Oct 2026)

| Topic | Default |
| --- | --- |
| Launch market | A CEMAC country (Cameroon in the web site), currency XAF, Mobile Money first |
| Control level | UKGC / MGA level (KYC before any deposit or bet) |
| Capacity | 50,000 players at once, 500 bets per second, room for 4× |
| Casino and Web3 | Release 2 only |

## The main flow (SRS 2.2)

1. A player registers, passes age, location and identity checks, and sets deposit limits.
2. The player deposits, browses events and builds a bet slip.
3. The platform checks the slip (price, market, limits, balance, RG rules) and accepts or rejects it in one step.
4. Results arrive from the feed. The platform settles bets and pays winnings through the ledger.
5. The player withdraws to a verified method after AML checks.
6. Staff trade markets, manage risk, review compliance cases and run reports.

## Who uses it (SRS 2.3)

Visitors, players, restricted players, affiliates, and staff: support agents, traders, risk analysts, payments officers, compliance officer (MLRO), marketing, super admins, and read-only auditors or regulators.

## The 19 functional modules (186 requirements)

| Module | FRs | In short |
| --- | --- | --- |
| ACC Registration and account | 20 | Sign-up, login, MFA, sessions, account states, history |
| KYC Identity and location | 12 | e-KYC, documents, sanctions/PEP, EDD, geolocation, risk rating |
| WAL Wallet and ledger | 11 | Double-entry ledger, idempotency, no negative balances, reconciliation |
| PAY Payments | 15 | Mobile Money, card, bank, crypto option, withdrawals, PSP reconciliation |
| SPD Sports data | 13 | Two feeds, catalogue, market states, suspension, price history |
| RSK Trading and risk | 12 | Margins, overrides, liability, stake limits, in-play delay, integrity |
| BET Bet placement | 15 | Slip, bet types, atomic checks, idempotency, cash out, booking codes |
| STL Settlement | 12 | Two-source results, all result types, resettlement, late-bet voids |
| RG Responsible gambling | 16 | Limits, cooling-off, time-out, self-exclusion, reality check, harm score |
| BON Bonuses | 10 | Campaigns, opt-in, wagering, forfeit, budget caps |
| BO Back office | 12 | RBAC, SSO + FIDO2, masking, player 360, dashboards, audit, four-eyes |
| JUR Jurisdiction rules | 4 | Versioned rules per licence, approval, white label |
| AML | 9 | Monitoring rules, cases, SAR, device graph, fraud scoring |
| NTF Notifications | 5 | Email, SMS, push, websockets, consent |
| REP Reporting | 7 | Regulator, finance, trading reports, data warehouse, funnel analytics |
| AFF Affiliates | 5 | Tracking, commission plans, referral rewards |
| SUP Support | 3 | Contact channels, complaints, caller checks |
| CAS Casino (R2) | 3 | Aggregator games on the same wallet |
| W3 On-chain (R2) | 2 | Azuro betting with the same compliance checks |

Priorities: 146 Must, 27 Should, 13 Could.

## Non-functional, security and interface requirements

About 120 more IDs cover:

- **Performance (NFR-PERF):** bet placement p95 ≤ 300 ms; price to screen p95 ≤ 500 ms; home page LCP ≤ 3 s on a low-end phone over 3G; home JS ≤ 250 KB.
- **Capacity, availability, data integrity (NFR-CAP, NFR-AV, NFR-DI):** horizontal scale, tested backup restore, ledger invariants.
- **Security (SEC-AUTH, SEC-SEC, SEC-API, SEC-PRV, SEC-LOG, SEC-OPS):** no secrets in code, auth and validation on every route, no stack traces, privacy, audit logs, rollback plan.
- **Regulatory (REG):** test-lab certification, terms and privacy policy.
- **Interfaces (IF-UI, IF-SW, IF-API):** 404/500 pages, meta tags, error tracking, versioned API.

## Release plan (SRS 8.4)

0 Remediate keys → 1 Foundation → 2 Sportsbook MVP → 3 Live and risk → 4 Certification and launch → 5 Growth. The current position on this plan is in [status.md](status.md).

## Open issues (SRS 8.6)

Launch country and licence, capacity figures, feed vendors, casino/Web3 timing, and legal review of data residency and crypto. All five are still open.
