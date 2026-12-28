# Platform documentation

Start here. These files describe the betting platform as it is in the code, not as it was planned.

**Snapshot:** commit `9091687` (head of draft PR #2, on top of draft PR #1), checked on 27 Dec 2026.

| File | Read it to learn |
| --- | --- |
| [status.md](status.md) | What is built, how far along it is, test results, architecture, PRs |
| [srs-summary.md](srs-summary.md) | What the SRS asks for, in two pages |
| [srs-coverage.md](srs-coverage.md) | The status of each of the 186 SRS requirements |
| [user-journey.md](user-journey.md) | The player's path from first visit to payout, and where it breaks |
| [improvements.md](improvements.md) | Open bugs ranked by score, the build order, the 20-point launch checklist |
| [../srs/betting-platform-srs.md](../srs/betting-platform-srs.md) | The full SRS (also as `.docx`) |

## Key facts

- **Progress:** 54 of 186 requirements built, 26 partial, 106 not started. That is 45 % of the Must requirements, weighted.
- **Tests:** 371 of 371 platform tests and 10 of 10 web tests pass against PostgreSQL 16.
- **Ready for real money:** no. There are no real payments, KYC, emails or back-office screens, and leaked keys are still in the repo.
- **Strongest parts:** the ledger, settlement maths and responsible-gambling tools.
- **First thing to do:** rotate the leaked QuickNode and Infura keys and purge git history.

## Keep these files current

When a PR changes what is built, update the status line in `srs-coverage.md` and the snapshot commit at the top of each file. A test that names an FR ID (`FR-BET-003` and so on) is the proof that a requirement is built.
