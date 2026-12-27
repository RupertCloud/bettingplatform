# SRS coverage: requirement by requirement

**Snapshot:** commit `9091687` (head of PR #2, branch `claude/project-thread-pz7xh3`, stacked on PR #1), checked on 27 Dec 2026.
**Source of requirements:** [`docs/srs/betting-platform-srs.md`](../srs/betting-platform-srs.md), section 4.

## How the status was set

- **Built:** the code does what the requirement says, and a test or a code read confirms it.
- **Partial:** some of it is there. The note says what is missing.
- **Not started:** no code for it in `platform/` or the web site.

The status comes from the code, not from earlier reports. Many tests name the FR IDs they cover, so `grep -r FR-XXX-000 platform` finds the proof. Old code on `main` (the Express and Mongo showcase in `backend/`, `frontend/`, `admin/`, `version-*`) does not count, because the SRS replaces it.

## Totals

| Status | All 186 FRs | Must (146) | Should (27) | Could (13) |
| --- | --- | --- | --- | --- |
| Built | 54 | 53 | 1 | 0 |
| Partial | 26 | 25 | 1 | 0 |
| Not started | 106 | 68 | 25 | 13 |

Weighted progress (Built = 1, Partial = 0.5): **36 % of all FRs** and **45 % of Must FRs**.

## By module

| Module | FRs | Built | Partial | Not started | Where the code is |
| --- | --- | --- | --- | --- | --- |
| ACC Registration and account | 20 | 4 | 6 | 10 | `services/identity` |
| KYC Identity and location | 12 | 2 | 0 | 10 | `services/identity` (levels only) |
| WAL Wallet and ledger | 11 | 6 | 1 | 4 | `services/wallet` |
| PAY Deposits and withdrawals | 15 | 0 | 2 | 13 | demo deposit in `services/gateway/src/demo.ts` |
| SPD Sports data and markets | 13 | 7 | 4 | 2 | `services/catalogue` |
| RSK Trading and risk | 12 | 7 | 1 | 4 | `services/catalogue`, `services/betting` |
| BET Bet placement | 15 | 7 | 3 | 5 | `services/betting`, `components/BetSlip.jsx` |
| STL Settlement | 12 | 6 | 4 | 2 | `services/settlement` |
| RG Responsible gambling | 16 | 12 | 2 | 2 | `services/rg`, `app/responsible-gambling` |
| BON Bonuses | 10 | 0 | 0 | 10 | none |
| BO Back office | 12 | 0 | 3 | 9 | ops API only (`services/gateway/src/ops.ts`), no UI |
| JUR Jurisdiction rules | 4 | 3 | 0 | 1 | `services/rg` (rules versions) |
| AML Anti-money-laundering | 9 | 0 | 0 | 9 | none |
| NTF Notifications | 5 | 0 | 0 | 5 | none (identity has a `notify` hook that nothing fills) |
| REP Reporting | 7 | 0 | 0 | 7 | none |
| AFF Affiliates | 5 | 0 | 0 | 5 | none |
| SUP Support | 3 | 0 | 0 | 3 | none |
| CAS Casino (Release 2) | 3 | 0 | 0 | 3 | none |
| W3 On-chain (Release 2) | 2 | 0 | 0 | 2 | old V3 code on `main` only |

## Every requirement

### ACC

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-ACC-001 | M | Built | Let a visitor register with email or mobile number, password, full legal name, date of birth, nationality,... |  |
| FR-ACC-002 | M | Built | Reject registration when the declared age is below the jurisdiction minimum 18, and shall record the attempt. |  |
| FR-ACC-003 | M | Partial | Verify email ownership by a single-use link and mobile ownership by a 6-digit OTP, each valid for 15 minutes. | Email link works; no SMS OTP. No email sender is wired, so links are never delivered outside demo. |
| FR-ACC-004 | M | Built | Enforce uniqueness of email, mobile number and username by exact match after normalisation (lower case, tri... |  |
| FR-ACC-005 | M | Not started | Detect probable duplicate accounts by matching name plus date of birth, address, device fingerprint, paymen... |  |
| FR-ACC-006 | M | Not started | Allow one account per person; a confirmed duplicate shall be closed and its balance handled per terms. |  |
| FR-ACC-007 | M | Partial | Check the national self-exclusion register (where available) and the internal exclusion list at registratio... | Internal exclusion blocks login; no national register check. |
| FR-ACC-008 | M | Partial | Support login by email/username/phone and password, and optional MFA by TOTP app or SMS OTP. | Password + TOTP; no SMS OTP. |
| FR-ACC-009 | M | Partial | Require MFA for withdrawals to a new payment method and for changes to email, phone, password or payment de... | Step-up MFA exists; withdrawals and payment details do not exist yet. |
| FR-ACC-010 | M | Partial | Provide password reset by single-use, time-limited 30 min token, and shall end all other sessions after a r... | Reset tokens work; no email sender is wired. |
| FR-ACC-011 | S | Not started | Show the player their last login time, IP location and device on each login. |  |
| FR-ACC-012 | M | Not started | Let a player view and edit contact details, preferences (odds format, language, time zone, marketing consen... |  |
| FR-ACC-013 | M | Not started | Changes to legal name, date of birth or address after verification shall require a new document check. |  |
| FR-ACC-014 | M | Partial | Support account states: Pending verification, Active, Restricted (no deposits/bets), Suspended, Self-exclud... | All states exist; DORMANT is never set; time-out expiry restores ACTIVE (bug). |
| FR-ACC-015 | M | Not started | Let a player close their account themselves, and shall show the balance-withdrawal steps first. |  |
| FR-ACC-016 | S | Not started | Mark an account Dormant after 12 months without login and shall notify the player before any dormancy fee w... |  |
| FR-ACC-017 | M | Not started | Provide a full account history: bets, transactions, bonuses, logins, limit changes, exportable as CSV and PDF. |  |
| FR-ACC-018 | M | Built | End a session after 30 minutes of inactivity and after an absolute 12 hours, and shall let the player view... |  |
| FR-ACC-019 | C | Not started | Support wallet-address sign-in (MetaMask, Phantom) only as a linked login method on a KYC-verified account,... |  |
| FR-ACC-020 | M | Not started | Support at least English and French at launch and shall allow new languages by translation files only. |  |

### KYC

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-KYC-001 | M | Built | Verify age and identity before the player can deposit or bet UKGC model; a configuration shall allow a juri... |  |
| FR-KYC-002 | M | Not started | Run electronic identity verification through the KYC provider and fall back to document upload (passport, n... |  |
| FR-KYC-003 | M | Not started | Accept JPG, PNG and PDF uploads up to 10 MB, scan them for malware, and store them encrypted. |  |
| FR-KYC-004 | M | Not started | Require proof of address dated within 3 months when e-verification cannot confirm the address. |  |
| FR-KYC-005 | M | Not started | Screen every player against sanctions, PEP and adverse-media lists at registration and daily thereafter, an... |  |
| FR-KYC-006 | M | Not started | Trigger Enhanced Due Diligence (source of funds or source of wealth documents) when cumulative deposits rea... |  |
| FR-KYC-007 | M | Not started | Block withdrawals while an EDD request is open beyond 30 days, and shall restrict betting per the complianc... |  |
| FR-KYC-008 | M | Not started | Provide a KYC case queue with SLA timers, four-eyes approval for rejections and High-risk approvals, and a... |  |
| FR-KYC-009 | M | Not started | Determine the player's location by IP geolocation at login and at each bet, and by device GPS in apps where... |  |
| FR-KYC-010 | M | Built | Store the KYC level (None, Basic, Full, Enhanced) and gate features by level through the rules engine (FR-J... |  |
| FR-KYC-011 | S | Not started | Re-verify identity documents on expiry and request updated documents 30 days before. |  |
| FR-KYC-012 | M | Not started | Assign each player a customer risk rating (Low, Medium, High) from geography, PEP status, deposit methods,... |  |

### WAL

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-WAL-001 | M | Built | Keep all player and operator money in a double-entry ledger where every journal entry has balanced debits a... |  |
| FR-WAL-002 | M | Partial | Each player shall have separate ledger accounts per currency for: cash (withdrawable), bonus (restricted),... | CASH, BONUS, PENDING_WITHDRAWAL accounts exist; bonus rules do not. |
| FR-WAL-003 | M | Built | Every balance-changing operation shall be one ACID transaction that writes the journal entry and updates th... |  |
| FR-WAL-004 | M | Built | Reject any operation that would make a player cash or bonus account negative. |  |
| FR-WAL-005 | M | Not started | Stake debit shall follow the order: bonus or cash per the active bonus rules (FR-BON-006), recorded per leg... |  |
| FR-WAL-006 | M | Not started | Push balance changes to the player's open clients within 1 s by websocket. |  |
| FR-WAL-007 | M | Built | Corrections shall be new reversing entries with a reason code and the approver's ID; editing or deleting a... |  |
| FR-WAL-008 | M | Built | Reconcile the sum of player balances to the ledger control accounts every hour and alert on any difference... |  |
| FR-WAL-009 | M | Not started | Hold player funds segregated from operator funds and report the daily player-liability total to finance, so... |  |
| FR-WAL-010 | M | Not started | Support multiple currencies per jurisdiction configuration XAF, EUR, USD at launch; one player shall hold o... |  |
| FR-WAL-011 | M | Built | Manual adjustments shall require a reason, a second approver above XAF 100,000, and shall appear in the pla... |  |

### PAY

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-PAY-001 | M | Partial | Support deposits by Mobile Money (MTN MoMo, Orange Money via aggregator), debit card (hosted fields or redi... | Demo deposit only; no real PSP or Mobile Money. |
| FR-PAY-002 | C | Not started | Support crypto deposits (SOL, USDT, USDC, ETH) only when enabled for the jurisdiction (AS-05), with deposit... |  |
| FR-PAY-003 | M | Not started | Enforce configurable minimum and maximum deposit amounts per method and currency. |  |
| FR-PAY-004 | M | Not started | Before accepting a deposit, the system shall check the player's deposit limits (FR-RG-001), account state,... |  |
| FR-PAY-005 | M | Not started | Credit a deposit only on a PSP-confirmed success (signed webhook or status poll), never on client redirect... |  |
| FR-PAY-006 | M | Not started | Verify every PSP webhook signature, reject replays by event ID, and reconcile pending transactions by polli... |  |
| FR-PAY-007 | M | Not started | Apply a closed-loop rule: withdrawals go to the method used to deposit, up to the deposited amount, before... |  |
| FR-PAY-008 | M | Not started | Require Full KYC before the first withdrawal and shall pay only to instruments in the player's verified name. |  |
| FR-PAY-009 | M | Partial | On a withdrawal request the system shall move funds from cash to pending withdrawal, let the player cancel... | Ledger has PENDING_WITHDRAWAL; no withdrawal route or UI. |
| FR-PAY-010 | M | Not started | Withdrawals passing all checks and below XAF 500,000 shall be auto-approved; others go to the payments queu... |  |
| FR-PAY-011 | M | Not started | Show the player the status of each payment: Initiated, Pending, Processing, Completed, Failed, Cancelled, R... |  |
| FR-PAY-012 | S | Not started | Apply configurable fees per method withdrawal fee 1.25 % for crypto, matching repo `WFEE` and show the fee... |  |
| FR-PAY-013 | M | Not started | Handle chargebacks and Mobile Money reversals by restricting the account, posting a reversing entry and ope... |  |
| FR-PAY-014 | M | Not started | Produce a daily settlement reconciliation per PSP, matching platform transactions to PSP reports, and list... |  |
| FR-PAY-015 | S | Not started | Route payments across at least two PSPs per method where available, with failover on PSP error rate above 5... |  |

### SPD

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-SPD-001 | M | Partial | Ingest sports, competitions, events, participants, markets, prices, live scores and results from a primary... | Primary feed ingest; secondary used for result checks only. |
| FR-SPD-002 | M | Built | Map feed entities to one internal catalogue with stable internal IDs, and shall provide a mapping tool for... |  |
| FR-SPD-003 | M | Partial | Support at launch: soccer, basketball, tennis, table tennis, volleyball, ice hockey, MMA/UFC, boxing, crick... | Feed-driven; only demo soccer fixtures are seeded. |
| FR-SPD-004 | M | Built | Support market types: 1X2, Double Chance, Draw No Bet, Asian Handicap (incl. quarter lines), European Handi... |  |
| FR-SPD-005 | M | Built | Each market shall have a state: Open, Suspended, Closed, Settled, Voided; only Open markets shall accept bets. |  |
| FR-SPD-006 | M | Partial | Suspend all markets of an event within 1 s of a feed suspension signal, a dangerous-attack or goal-in-progr... | Suspension works; staleness is still per source, not per event. |
| FR-SPD-007 | M | Built | Close pre-match markets automatically at the scheduled start time unless the event is offered in-play. |  |
| FR-SPD-008 | M | Built | Flag and suspend an event whose start time or participants change in the feed, pending trader review. |  |
| FR-SPD-009 | M | Built | Keep a time-stamped history of every price and state change for each selection for at least 5 years, to res... |  |
| FR-SPD-010 | S | Not started | Show live match data: score, clock, period, and a match tracker or stream where licensed. |  |
| FR-SPD-011 | S | Not started | Provide search across sports, competitions, teams and events, returning results within 300 ms at p95. |  |
| FR-SPD-012 | M | Built | Let traders create events and markets manually (specials, outrights) with the same lifecycle as feed markets. |  |
| FR-SPD-013 | M | Partial | Fail over to the secondary feed per sport when the primary feed is stale beyond 10 s, and shall suspend mar... | Failover code exists; per-event staleness gap remains. |

### RSK

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-RSK-001 | M | Built | Apply a configurable margin per sport, competition, market type and in-play state to feed prices, and shall... |  |
| FR-RSK-002 | M | Built | Let traders override a price, suspend or reopen a selection, market or event, with each action audited. |  |
| FR-RSK-003 | M | Built | Compute live liability per selection, market, event and competition in real time, updated within 1 s of bet... |  |
| FR-RSK-004 | M | Built | Enforce stake limits as the lowest of: global, sport, competition, market, selection, player risk profile,... |  |
| FR-RSK-005 | M | Built | Support player risk profiles (stake factor 0.01 to 10.0) assigned manually or by rule, applied to all stake... |  |
| FR-RSK-006 | M | Built | Auto-suspend or reprice a market when its liability exceeds a configured threshold, and alert the trader. |  |
| FR-RSK-007 | S | Not started | Route bets above a configurable stake or liability threshold to a trader for manual accept, reject or count... |  |
| FR-RSK-008 | M | Built | Apply an in-play bet delay per sport soccer 7 s, tennis 5 s, basketball 5 s, re-validating the price and ma... |  |
| FR-RSK-009 | M | Partial | Detect correlated selections in one multiple (same event, contingent outcomes) and either block them or pri... | Same-event legs blocked; no bet builder pricing. |
| FR-RSK-010 | M | Not started | Flag patterns indicating arbitrage, bonus abuse, late betting, syndicate or match-fixing activity (unusual... |  |
| FR-RSK-011 | S | Not started | Report suspicious betting on an event to the sports integrity body (for example IBIA or Sportradar Integrit... |  |
| FR-RSK-012 | M | Not started | Provide trader screens: liability ladder, top exposures, bet ticker with filters, and a per-event P&L forec... |  |

### BET

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-BET-001 | M | Partial | Provide a bet slip that keeps selections across pages and sessions, shows each price, potential return, tot... | Web bet slip with return and stake; not kept across sessions. |
| FR-BET-002 | M | Built | Support bet types: Single, Multiple (2 to 30 legs), System (Doubles, Trebles, Trixie, Patent, Yankee, Lucky... |  |
| FR-BET-003 | M | Built | Validate on submission, in one atomic operation: session, account state, location, RG limits, KYC level, ma... |  |
| FR-BET-004 | M | Built | Offer the player odds-change settings: accept none, accept higher only, accept any; default "accept higher... |  |
| FR-BET-005 | M | Built | On acceptance, the system shall debit the stake through the ledger, store the bet with each leg's price, ma... |  |
| FR-BET-006 | M | Built | Make bet submission idempotent by a client-generated request ID, so a resubmitted request returns the origi... |  |
| FR-BET-007 | M | Built | Return a specific reason for each rejection (price changed, market suspended, stake above max with the allo... |  |
| FR-BET-008 | S | Not started | Offer cash out (full and partial) on eligible open bets at a price derived from current prices and a config... |  |
| FR-BET-009 | S | Built | Support booking codes: save a slip as a short code 8 alphanumeric that any user can load, with prices refre... |  |
| FR-BET-010 | C | Not started | Support quick bets and one-click betting with a player-set default stake, off by default. |  |
| FR-BET-011 | M | Partial | Show the player open and settled bets with filters, full leg detail, status and settlement reason. | Bets page lists bets; filters are basic. |
| FR-BET-012 | M | Partial | Never allow a bet to be cancelled by the player after acceptance, except within a jurisdiction-mandated coo... | No cancel route exists (meets the rule); no cooling window option. |
| FR-BET-013 | C | Not started | Support bet builder (same-game multiples) priced by a dedicated pricing service. |  |
| FR-BET-014 | M | Not started | Display odds in decimal, fractional or American format and, where required, the implied probability. |  |
| FR-BET-015 | M | Not started | Time-stamp acceptance with a synchronised clock (NTP, drift under 100 ms) so that late-bet voids can be pro... |  |

### STL

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-STL-001 | M | Partial | Capture results from the primary feed and confirm them against the secondary feed or a trader before settli... | Two-source check exists; one token can send both sources; README sets RESULT_SOURCES=1. |
| FR-STL-002 | M | Built | Settle each leg as Won, Lost, Void, Half-won or Half-lost (Asian lines), Dead-heat reduced, or Each-way pla... |  |
| FR-STL-003 | M | Built | Compute multiple and system bet returns from leg results, treating void legs at odds 1.00. |  |
| FR-STL-004 | M | Not started | Settle at least 95 % of bets within 2 minutes of a confirmed result and 100 % within 15 minutes, excluding... |  |
| FR-STL-005 | M | Built | Settlement shall be idempotent: re-running settlement for a market shall not post duplicate payouts. |  |
| FR-STL-006 | M | Built | Support resettlement after a result correction, posting only the difference through the ledger and notifyin... |  |
| FR-STL-007 | M | Built | Void bets placed after the event start (pre-match markets) or after a material event (in-play), using the f... |  |
| FR-STL-008 | M | Not started | Void markets on abandoned, postponed beyond 48 h, or walkover events per the sport rules. |  |
| FR-STL-009 | M | Partial | Let a trader manually settle, void or resettle a market with a reason; voiding above XAF 10,000,000 total s... | Manual settle with four-eyes; voidMarket does not refund bets (High). |
| FR-STL-010 | M | Partial | Credit winnings to the funding source rules of FR-WAL-005 and apply any jurisdictional winnings tax before... | Winnings credited; no winnings tax. |
| FR-STL-011 | S | Partial | Settle cashed-out bets at cash out and exclude them from later result settlement. | State exists; no cash-out flow. |
| FR-STL-012 | M | Built | Record the settlement source, result data version and operator (if manual) for each settled leg. |  |

### RG

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-RG-001 | M | Built | Let a player set deposit limits per day, week and month; the system shall prompt for limits at registration. |  |
| FR-RG-002 | M | Built | Also offer loss limits, stake limits (per bet and per period) and session time limits. |  |
| FR-RG-003 | M | Built | A decrease in any limit shall apply immediately; an increase or removal shall apply only after a 24 h cooli... |  |
| FR-RG-004 | M | Partial | Offer time-out (24 h, 7 days, 6 weeks) and self-exclusion (6 months, 1 year, 5 years, permanent), effective... | Time-out and exclusion work; expiry restores ACTIVE even for restricted accounts (High). |
| FR-RG-005 | M | Built | During time-out or self-exclusion the system shall block login to betting, deposits and all marketing, whil... |  |
| FR-RG-006 | M | Not started | At self-exclusion the system shall prompt withdrawal of the balance, cancel pending bonuses per terms, and... |  |
| FR-RG-007 | M | Built | Self-exclusion shall apply across all brands run on the platform and shall be shared with the national sche... |  |
| FR-RG-008 | M | Built | Show a reality check every 60 minutes (player-configurable 15 to 120) with session duration and net result,... |  |
| FR-RG-009 | S | Not started | Show the session timer and net position for the current session in the header at all times. |  |
| FR-RG-010 | M | Built | Calculate a player harm-risk score from markers: deposit velocity, declined deposits, chasing losses, night... |  |
| FR-RG-011 | M | Built | On configurable risk levels the system shall trigger interventions: in-app message, mandatory RG questionna... |  |
| FR-RG-012 | M | Built | Run affordability checks at configured net-deposit thresholds EUR 500 / 30 days equivalent, requesting inco... |  |
| FR-RG-013 | M | Built | Forbid credit betting and shall not let a player deposit with a credit card where the jurisdiction bans it. |  |
| FR-RG-014 | M | Built | Block the reversal of a withdrawal where the jurisdiction requires it. |  |
| FR-RG-015 | M | Partial | Provide an RG page with tools, self-assessment test, and support contacts, reachable in one click from ever... | RG page in web; no self-assessment test. |
| FR-RG-016 | M | Built | Exclude from marketing any player who is self-excluded, timed-out, at High harm-risk, or has opted out. |  |

### BON

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-BON-001 | M | Not started | Support bonus types: deposit match (for example 200 % up to XAF 100,000, as in repo V2), free bet (stake no... |  |
| FR-BON-002 | M | Not started | Each campaign shall define eligibility (segment, country, currency, KYC level, first deposit), award trigge... |  |
| FR-BON-003 | M | Not started | Require explicit opt-in to each bonus and shall show its full terms before opt-in. |  |
| FR-BON-004 | M | Not started | Track wagering progress in real time and show it to the player. |  |
| FR-BON-005 | M | Not started | Let a player forfeit a bonus at any time, removing bonus funds and winnings derived from them, never cash f... |  |
| FR-BON-006 | M | Not started | Not lock the player's own deposited cash behind bonus wagering; cash shall be staked first and remain withd... |  |
| FR-BON-007 | M | Not started | Limit one welcome bonus per person, household, device and payment instrument, using the duplicate-account c... |  |
| FR-BON-008 | C | Not started | Support raffles and jackpots (repo V2) with draws using a certified RNG, published rules, and an auditable... |  |
| FR-BON-009 | S | Not started | Cap total bonus cost per campaign and stop awards when the budget is used. |  |
| FR-BON-010 | M | Not started | Exclude RG-flagged and self-excluded players from all offers (FR-RG-016). |  |

### BO

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-BO-001 | M | Partial | Use role-based access control with least-privilege default roles matching section 2.3, and fine-grained per... | Staff roles on ops API (trader, compliance, finance); no fine-grained permissions. |
| FR-BO-002 | M | Not started | Back-office login shall require SSO with phishing-resistant MFA (FIDO2/WebAuthn) and IP allow-listing or VPN. |  |
| FR-BO-003 | M | Not started | Personal data in back-office views shall be masked by default (partial email, phone, document numbers) and... |  |
| FR-BO-004 | M | Not started | Show profile, KYC status, risk ratings, RG settings and markers, balances, transactions, bets, bonuses, ses... |  |
| FR-BO-005 | M | Not started | Show, per currency and period: registrations, FTDs, active players, logins, deposits, withdrawals, stakes,... |  |
| FR-BO-006 | M | Not started | Provide sport, competition, event and market management, including manual events, display order, featured e... |  |
| FR-BO-007 | S | Not started | Provide CMS functions: banners, promotions pages, help articles, terms versions, translated content, with p... |  |
| FR-BO-008 | M | Not started | Allow configuration of currencies (min/max bet, max payout, min deposit/withdrawal, enabled flags) with cha... |  |
| FR-BO-009 | M | Not started | All exports shall be permission-controlled, watermarked with user and time, and logged. |  |
| FR-BO-010 | M | Partial | Every back-office write action shall create an audit record: who, when, from where, what changed (before/af... | Audit records on catalogue, settlement and RG actions. |
| FR-BO-011 | M | Partial | Defined sensitive actions shall require four-eyes approval: manual balance adjustments above threshold, lar... | Four-eyes on settlement and large adjustments; not on clawback waiver. |
| FR-BO-012 | S | Not started | Provide a support ticket view linked to the player, with templates and SLA timers, or integrate with the ch... |  |

### JUR

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-JUR-001 | M | Built | Hold a versioned rules set per jurisdiction covering: minimum age, allowed and blocked countries/regions, K... |  |
| FR-JUR-002 | M | Built | The rules set applied to a player shall be determined by licence and verified residence, not by IP alone. |  |
| FR-JUR-003 | M | Built | Rule changes shall require compliance-officer approval, take effect at a scheduled time, and keep previous... |  |
| FR-JUR-004 | S | Not started | Support multiple brands (white label) on one platform, each with its own domain, theme, licence, rules set,... |  |

### AML

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-AML-001 | M | Not started | Run transaction-monitoring rules in near real time, including: deposit and withdraw with little play (below... |  |
| FR-AML-002 | S | Not started | Rules shall be configurable (threshold, window, segment) and testable on historical data before activation. |  |
| FR-AML-003 | M | Not started | Alerts shall create cases with priority, SLA, assignee, evidence attachments, notes and disposition (no act... |  |
| FR-AML-004 | M | Not started | The MLRO shall be able to file a Suspicious Activity Report, record its reference, and the system shall pre... |  |
| FR-AML-005 | S | Not started | Require a minimum turnover of 1× deposits before withdrawal to a different method, configurable per jurisdi... |  |
| FR-AML-006 | M | Not started | Compute device fingerprints and link accounts sharing devices, IPs, payment instruments or addresses in a g... |  |
| FR-AML-007 | M | Not started | Score payment fraud risk on each deposit (velocity, BIN country vs residence, 3-DS result) and block or rev... |  |
| FR-AML-008 | M | Not started | Keep AML records (KYC, transactions, cases) for at least 5 years after the business relationship ends, or l... |  |
| FR-AML-009 | C | Not started | For crypto (if enabled) the system shall screen deposit source addresses with a blockchain-analytics provid... |  |

### NTF

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-NTF-001 | M | Not started | Send transactional messages by email, SMS and push: verification, password reset, deposit and withdrawal st... |  |
| FR-NTF-002 | M | Not started | Marketing messages shall be sent only with recorded per-channel consent and shall include a one-click unsub... |  |
| FR-NTF-003 | M | Not started | Push real-time updates to clients over websockets: prices, market states, scores, balance, bet status. |  |
| FR-NTF-004 | S | Not started | Templates shall be versioned, translated and editable in the back office; every send shall be logged with d... |  |
| FR-NTF-005 | C | Not started | Provide an in-app message centre that keeps messages for 90 days. |  |

### REP

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-REP-001 | M | Not started | Produce regulatory reports in the regulator's format and schedule: GGR and tax returns, player-funds liabil... |  |
| FR-REP-002 | M | Not started | Produce finance reports: daily ledger trial balance, PSP reconciliation, player liability, bonus cost, GGR/... |  |
| FR-REP-003 | M | Not started | Produce trading reports: margin achieved vs theoretical, P&L by sport, competition, market type, in-play vs... |  |
| FR-REP-004 | S | Not started | Feed a data warehouse within 15 minutes of each business event through change-data capture or event streams... |  |
| FR-REP-005 | S | Not started | Support a regulator real-time data vault (safe server) where the licence requires it. |  |
| FR-REP-006 | S | Not started | Capture product analytics events (funnel: landing, registration start, registration complete, KYC pass, fir... |  |
| FR-REP-007 | M | Not started | Reports shall be reproducible: re-running a report for a closed period shall give the same figures. |  |

### AFF

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-AFF-001 | S | Not started | Attribute registrations to affiliates through tracking links, promo codes and server-to-server postbacks. |  |
| FR-AFF-002 | S | Not started | Support commission plans: CPA, revenue share on NGR (with or without negative carry-over), hybrid. |  |
| FR-AFF-003 | C | Not started | Provide an affiliate portal with statistics, creatives and payments. |  |
| FR-AFF-004 | S | Not started | The player referral programme (repo `iReferral`/`rReferral`) shall pay a referral reward only after the ref... |  |
| FR-AFF-005 | S | Not started | Affiliate content and marketing shall follow jurisdiction advertising rules; the system shall let complianc... |  |

### SUP

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-SUP-001 | M | Not started | Offer contact by live chat, email and a web form, reachable from every page, and a phone line where the lic... |  |
| FR-SUP-002 | M | Not started | Log every complaint with a reference, acknowledge within 48 h, resolve within 8 weeks, and refer to the app... |  |
| FR-SUP-003 | M | Not started | Agents shall verify caller identity by knowledge questions or in-app confirmation before discussing an acco... |  |

### CAS

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-CAS-001 | C | Not started | Integrate certified third-party games (slots, live dealer, crash games such as those in repo V2) through on... |  |
| FR-CAS-002 | C | Not started | Game round debits and credits shall be idempotent ledger operations keyed by the aggregator's round and tra... |  |
| FR-CAS-003 | C | Not started | Show each game's RTP and rules, enforce jurisdiction game restrictions (spin speed, autoplay, bet limits),... |  |

### W3

| ID | Pri | Status | Requirement (short) | Note |
| --- | --- | --- | --- | --- |
| FR-W3-001 | C | Not started | Where licensed, the system shall offer non-custodial betting through the Azuro protocol (repo V3) with wall... |  |
| FR-W3-002 | C | Not started | The on-chain front end shall still apply geolocation blocking, age confirmation, sanctions screening of the... |  |
