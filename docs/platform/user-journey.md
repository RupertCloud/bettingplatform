# Player journey: today and target

**Snapshot:** commit `9091687` (head of PR #2), checked on 27 Dec 2026. Product polish work happens in a separate thread and may change these screens.

This file shows the path a new player takes, from first visit to first payout, and marks where the path breaks today.

## The journey today

```mermaid
flowchart TD
  A[Land on home page<br/>upcoming matches] --> B{Signed in?}
  B -- no --> C[Register<br/>email, phone, name, DOB, address]
  C --> D[Account PENDING_VERIFICATION]
  D -->|DEMO_MODE only| E[Account ACTIVE, full KYC]
  D -->|real mode| X1[[Stuck: no verification email is sent,<br/>no KYC provider]]
  B -- yes --> F[Pick prices on home page]
  E --> G[Sign in]
  G --> F
  F --> H[Bet slip: single, multiple, system<br/>stake, potential return]
  H --> I{Enough balance?}
  I -- no --> J[Wallet]
  J -->|DEMO_MODE only| K[Add demo money]
  J -->|real mode| X2[[Stuck: no real deposit method]]
  K --> H
  I -- yes --> L[Bet placed<br/>clear reason if rejected]
  L --> M[My bets page]
  M --> N[Result from feed, two-source check]
  N --> O[Settled, winnings in wallet]
  O --> P[Withdraw]
  P --> X3[[Stuck: no withdrawal flow]]
```

Boxes with double borders are where a real (non-demo) player cannot go on.

## Step by step

| # | Step | Screen or route | Works today? | What is missing |
| --- | --- | --- | --- | --- |
| 1 | First visit | `/` (`components/SportsBoard.jsx`) | Yes | Search, live scores, featured events, French |
| 2 | Register | `/register` | Yes | Deposit-limit prompt at sign-up (FR-RG-001), SMS OTP |
| 3 | Verify email | `POST /v1/auth/email/verify` | Code only | Nothing sends the email (no `notify` provider) |
| 4 | Verify identity (KYC) | none | Demo only | KYC provider, document upload, sanctions check |
| 5 | Sign in | `/login` | Yes, with TOTP MFA | "Last login" notice (FR-ACC-011) |
| 6 | Forgot password | `/forgot-password` | Code only | Nothing sends the reset email |
| 7 | Deposit | `/wallet` | Demo only | Mobile Money, card, deposit status list |
| 8 | Build a slip | bet slip drawer | Yes | Keep slip across sessions, odds formats, cash-out display |
| 9 | Place a bet | `POST /v1/bets` | Yes, idempotent | Live balance push |
| 10 | Share a slip | booking codes API | API only | No screen to create or load a code |
| 11 | Track bets | `/bets` | Yes | Filters, cash out |
| 12 | Get paid | settlement + ops jobs | Yes (needs the ops service running) | Notification when a bet settles |
| 13 | Withdraw | none | No | Withdrawal request, approval queue, payout |
| 14 | Set limits, take a break | `/responsible-gambling` | Yes | Self-assessment test, session timer in header |
| 15 | Get help | footer RG link only | Partial | Contact form, live chat, help pages |

## The target journey (self-serve, real money)

1. **Land:** home page shows today's top matches, in French or English, loads in under 3 s on a cheap Android phone.
2. **Register in under 2 minutes:** phone number first (Mobile Money market), SMS OTP, then name and date of birth. Prompt for a deposit limit.
3. **Verify:** automatic e-KYC check. If it cannot confirm, the player uploads an ID from the phone camera. The player can browse while waiting.
4. **First deposit:** Mobile Money push prompt on the phone. Balance updates live when the provider confirms.
5. **First bet:** one tap adds a price, the slip shows the return, one tap places it. A booking code lets friends copy the slip.
6. **Follow:** live score, cash-out offer, and a push or SMS when the bet settles.
7. **Withdraw:** to the same Mobile Money number, auto-approved under the threshold, paid in minutes.
8. **Stay safe:** limits, time-out and reality checks one tap away on every page.
9. **Get help:** contact form and chat from every page, with a ticket reference.

## What closes the gap, in order

1. Email and SMS sender (unblocks steps 3 and 6).
2. KYC provider (unblocks step 4).
3. Mobile Money deposits and withdrawals (unblocks steps 7 and 13).
4. French translation and a deposit-limit prompt at sign-up.
5. Booking-code screen, cash out, live balance push.
6. Contact page and help centre.
