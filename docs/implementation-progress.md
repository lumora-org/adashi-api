# Implementation Progress

Living log of what has been done. Newest entries at top of each section.

---

## Current status (2026-11-15)

| Area | Status |
|---|---|
| Spec reading (docs 01–15, both READMEs) | ✅ complete |
| Canonical doc renames (`writing-block*` → `01-…`–`15-…`) | ✅ done, staged in both repos |
| Extraction docs (checklist, ADRs, contract, migrations, env, deploy, testing, limitations) | ✅ written + mirrored to `adashi-web/docs` |
| Backend Phase 1 scaffold | ✅ build/lint/unit/e2e green |
| Backend Phase 3 (groups/memberships/invitations/rounds) | ✅ build/lint/unit/e2e green |
| Backend Phase 4 (billing + free entitlements) | ✅ build/lint/unit/e2e green |
| Backend Phase 5 (contributions + cycles + audit/outbox) | ✅ build/lint/unit/e2e green |
| Backend Phase 6 (payouts + receipts) | ✅ build/lint/unit/e2e green |
| Frontend scaffold (Phase 1) | ⬜ not started |
| Next backend feature | Phase 7 target-based Adashi (or frontend scaffold) |

## Log

### 2026-11-15 (Phase 6 payouts + receipts)

- Migration applied: `CreatePayoutsReceipts1732200000000` — `payouts` (expected/sent amounts, status enum, sent_by/at, `confirmation_deadline`, member/organiser confirmation cols, partial indexes incl. `confirmation_deadline WHERE status='SENT'`, partial unique one payout per `cycle_id`), `payout_events` (action, previous/new status, reason, evidence key, metadata jsonb), `payout_disputes` (OPEN/UNDER_REVIEW/RESOLVED/REJECTED), `payout_receipts` (`UQ(payout_id)`, `UQ(receipt_number)`, generation status, version), sequence `receipt_number_seq`.
- `ClockService` (injectable server clock) — all 48h deadline math reads from it; e2e overrides the provider (no real waiting).
- `PayoutsModule`:
  - Payout obligations created in `CyclesService.complete()` inside the same transaction as cycle close: amount = Σ VERIFIED contributions in the cycle; `CREATED` event + `payout.created` financial audit + outbox; idempotent via `cycle_id` unique index.
  - `POST /payouts/:id/mark-sent` (organiser, optional ≤5MB evidence): lock → `PENDING` else `PAYOUT_NOT_PENDING` → amount must equal obligation (`PAYOUT_AMOUNT_MISMATCH`) → `SENT` + server `sentAt` + `confirmationDeadline = sentAt+48h` → receipt row (`ADS-PAYOUT-YYYY-NNNNNN` from sequence, `GENERATING`) → `MARK_SENT` event → financial audit → outbox `payout.marked_sent` + `receipt.generate` → commit (receipt atomic with mark-sent; a failed PDF never rolls it back).
  - `POST /payouts/:id/confirm-received` — beneficiary only (`NOT_BENEFICIARY`), `SENT` → `CONFIRMED_BY_MEMBER`, idempotent.
  - `POST /payouts/:id/confirm-on-behalf` — organiser only, never own payout (`SELF_OVERRIDE_FORBIDDEN`), `SENT` only (`DISPUTE_ACTIVE` while disputed), requires `clock.now() >= confirmationDeadline` else `OVERRIDE_NOT_ALLOWED`, mandatory reason → `CONFIRMED_BY_ORGANISER`; outbox event carries beneficiary payload for Phase 10 notification.
  - `POST /payouts/:id/dispute` — beneficiary, from `SENT|CONFIRMED_BY_*` → `DISPUTED` + OPEN dispute row; `POST /payouts/:id/resolve-dispute` — organiser, decision + resolution, restores pre-dispute status (read from the DISPUTE event's `previous_status`) with full event trail.
  - Read endpoints (`GET /rounds/:roundId/payouts`, `/payouts/:id`, `/payouts/:id/events`, `/rounds/:roundId/payout-report`) scoped to beneficiary/organiser/platform-finance roles.
- `ReceiptsService` + `ReceiptWorkerService`:
  - Worker polls `outbox_events` for `receipt.generate` with `FOR UPDATE SKIP LOCKED`, exponential backoff up to 5 attempts, marks `PROCESSED|FAILED` (BullMQ/Redis deferred — Redis not provisioned locally).
  - `generateForWorker` idempotent on `(receiptId, version)` — stale jobs skipped, failure marks receipt `FAILED` with reason; PDF via `pdfkit` with explicit "organiser reported as sent, not independent bank settlement" disclaimer; stored under `storage/receipts/`.
  - `GET /receipts/:id`, `GET /receipts/:id/download` (authenticated, `%PDF` stream, `AVAILABLE` only), `POST /receipts/:id/regenerate` (organiser/platform only, bumps version, re-queues), `GET /payouts/:id/receipt`.
- E2E `test/payouts.e2e-spec.ts` (10 scenarios): one PENDING payout per closed cycle (unique index); mark-sent atomicity (status + deadline + receipt row + `MARK_SENT` event + financial audit + outbox in DB); double mark-sent `PAYOUT_NOT_PENDING` + amount mismatch; early override rejected + self-override forbidden; beneficiary-only confirm (+ idempotent); late override with injected clock (+49h) → dispute after override → override blocked while disputed → resolve restores state + full event trail; async receipt → authorised download `%PDF` → outsider 403 → regenerate v2 → single receipt row; access control (non-organiser mark-sent, cross-member/outsider reads, report organiser-only); full audit matrix + outbox `PROCESSED` + no secrets in audit; 401 unauth.
- Verification: `npm run lint` ✅, `npm run build` ✅, `npm test` ✅ (10), `npm run test:e2e` ✅ (39 across auth/groups/billing/contributions/payouts).
- Known limitations: BullMQ/Redis worker swap + signed download URLs + deadline notification delivery remain Phase 10; failure-path backoff for PDF generation not directly e2e-tested (regenerate path is).

### 2026-11-15 (Phase 5 audit/outbox + contributions/cycles)

- Migrations applied:
  - `CreateAuditAndOutbox1732000000000`: `audit_logs` (append-only, entity/user/group indexes), `financial_audit_logs` (`entity_type, entity_id, created_at DESC` index), `outbox_events` (status enum, `PENDING→PROCESSING→PROCESSED|FAILED`, `available_at`, attempts, partial unique indexes).
  - `CreateContributionsAndCycles1732100000000`: `contribution_cycles` (`UQ(group_round_id, cycle_number)`, beneficiary membership, date-only period cols), `contributions` (expected/reported/verified amounts, status enum, payment fields, rejection/reversal cols, `UQ(membership, cycle)` + `UQ(membership, round)` partial uniques), `contribution_events`, `contribution_evidence` (private file metadata).
- `AuditModule` (`AuditService`): `record` / `recordFinancial` / `enqueue` / `recordFinancialWithOutbox` — all take the caller's `EntityManager` so audit + outbox commit atomically with the financial change (doc 05 §7.2, doc 09 §12).
- `ContributionsModule`:
  - Report (owner only, amount must equal expected unless `settings.allowVariableAmounts`, EXPECTED/OVERDUE/REJECTED → REPORTED, event + financial audit + outbox); group alias `POST /groups/:groupId/contributions` resolves earliest reportable row.
  - Evidence upload (5MB PNG/JPEG/WEBP/PDF → `storage/evidence/`, metadata row; owner or organiser).
  - Verify/reject `POST /contributions/:id/verify {decision}` — organiser only, never self-verify (`SELF_VERIFY_FORBIDDEN`), VERIFY idempotent (no second financial effect), REJECT requires reason; both audited + outbox.
  - Reverse `POST /contributions/:id/reverse` — VERIFIED → REVERSED with mandatory reason; original amounts stay visible; `contribution-report` `validVerifiedTotal` excludes reversed.
  - Events history, membership history, organiser round report (per-status counts/totals).
- `CyclesService`:
  - `POST /rounds/:roundId/cycles/generate` — organiser, round must be ACTIVE, idempotent (existing cycles returned, `meta.created:false`), one cycle per active member (beneficiary order = membership creation order), schedule from group settings (`DAILY|WEEKLY|BIWEEKLY|EVERY_THREE_WEEKS|MONTHLY`, server-side date math in `src/common/utils/date.ts`), cycle 1 OPEN rest UPCOMING, EXPECTED contribution per (cycle, membership) with `due_at` = end-of-day UTC.
  - `POST /cycles/:cycleId/complete` — organiser, all contributions terminal (VERIFIED/REJECTED/REVERSED) else `CYCLE_NOT_READY`, closes cycle and opens next; audit + outbox.
  - List/get/contributions endpoints membership-scoped (IDOR denied).
- E2E `test/contributions.e2e-spec.ts` (12 scenarios): generation + dates + beneficiary order, idempotent retry, access control (403 outsider), report amount mismatch/duplicate, organiser-only verify + idempotent re-verify, self-verify denial, alias report + reject-with-reason + re-report, reversal keeps amounts + event trail, private evidence upload, cycle readiness gate + close/next-open flow, financial audit + outbox rows present in same tx (and no secrets in audit), 401 unauth.
- Verification: `npm run lint` ✅, `npm run build` ✅, `npm test` ✅ (10), `npm run test:e2e` ✅ (29 across auth/groups/billing/contributions).
- Known limitation: an organiser's own contribution report cannot be verified until a delegated group financial reviewer exists (test uses a co-organiser); `OVERDUE` status has no scheduler worker yet (Phase 10).

### 2026-11-15 (Phase 4 billing + entitlements)

- Migrations applied:
  - `CreateBilling1731800000000`: `billing_plans` (code unique, seeded STARTER/1000, STANDARD/2000, PREMIUM/3500, ENTERPRISE inactive), `group_purchases` (amount snapshots, `UQ (user_id, idempotency_key)`, purchase type/status enums), `group_purchase_payments` (evidence key, partial unique payment reference).
  - `CreateEntitlements1731900000000`: `free_entitlements` (`UQ (user_id, entitlement_type)`, status/reservation/usage columns), `free_entitlement_events` (RESERVED/RELEASED/CONSUMED/ACTIVATION_FAILED/ADMIN_CORRECTION).
- `BillingModule`: `GET /billing/plans[/:id]`, `POST /billing/purchases` (price from plan only, `Idempotency-Key` header replay-safe, one open purchase per round), `GET /billing/purchases[/:id]` (owner only), `POST …/payments` (amount must equal amount due, optional multipart evidence ≤5MB PNG/JPEG/WEBP/PDF → private `storage/evidence/`), `POST …/upgrade` (difference = target price − amount already paid, bigint-kobo math, blocks duplicate pending upgrades).
- `AdminBillingController` (`/admin/billing/…`) behind new `PlatformRoleGuard` + `@PlatformRoles(...)`: verify (PLATFORM_FINANCE/ADMIN/SUPER_ADMIN) marks purchase PAID and activates the round in one pessimistic-locked transaction; reject requires reason. Audit/outbox tables still pending (migration `CreateAuditAndOutbox` not yet written).
- `EntitlementsModule`: `GET /entitlements/me` (lazy create), `POST /entitlements/reserve` (STARTER only, 15-min reservation, row-locked), `POST /entitlements/activate` (locks entitlement → validates expiry/ownership → activates DRAFT round → USED + event, all in one transaction), `POST /entitlements/release` (expired/failed only).
- `RoundActivationService` (`rounds` module): `activateDraftRound(manager, roundId)` — only DRAFT→ACTIVE, pessimistic lock; used by both billing verify and entitlement activate paths.
- Money: `src/common/utils/money.ts` (bigint-kobo add/subtract/compare; no float math) + unit spec.
- E2E `test/billing.e2e-spec.ts` (8 scenarios): seeded plan prices, purchase + idempotent replay + duplicate-pending 409, payment amount mismatch 409, non-finance verify 403 → finance verify PAID + round ACTIVE + idempotent re-verify, purchase IDOR 403, upgrade difference ₦1,000 + duplicate-upgrade 409, one-time free entitlement (wrong plan 409, concurrent-reserve 409, early release 409, activate → USED + round ACTIVE, re-reserve/reactivate 409 FREE_ENTITLEMENT_ALREADY_USED), 401 without auth.
- Verification: `npm run lint` ✅, `npm run build` ✅, `npm test` ✅ (10 unit), `npm run test:e2e` ✅ (17 across auth/groups/billing).
- Fixes along the way: lock+relations forbidden in TypeORM (FOR UPDATE + outer join) → lock without relations, fetch relations separately; JwtAuthGuard reads role from token → e2e re-logs in after role promotion; RoundsModule needed GroupsModule import.

### 2026-11-15 (Phase 3 groups)

- Migration `CreateGroupsMembershipsRounds1731700000000` applied to local Postgres 18 (`adashi` DB):
  - `groups` (owner RESTRICT, type/collection/status enums, settings jsonb)
  - `memberships` (unique group+user, role ORGANISER|MEMBER, status enum)
  - `invitations` (target check: email/phone/invitee, 14-day expiry)
  - `group_rounds` (unique group+round_number, status enum, round_number > 0)
- `GroupsModule`: create group (owner membership + round 1 DRAFT in one flow), list (membership-scoped), get/update/close, summary, members, invite/list invitations, accept/reject invitation, list/create rounds.
- `RoundsModule`: `GET /rounds/:roundId` with membership check.
- Service-level authz: `requireActiveMembership` / `requireOrganiser`; no cross-group IDOR.
- E2E `test/groups.e2e-spec.ts`: 7 scenarios (create+initial round, invalid payload, membership-scoped list, IDOR denial, invite+accept, member cannot invite/update, 401 without auth) — all pass.
- Verification: `npm run lint` ✅, `npm run build` ✅, `npm test` ✅ (5), `npm run test:e2e` ✅ (10 total across auth+groups).

### 2026-11-15 (backend scaffold)

- Scaffolded NestJS app in `adashi-api`:
  - `package.json` scripts (build/start/test/migrations/admin:bootstrap), strict `tsconfig`, `nest-cli.json`, `.env.example`, `.gitignore`, eslint flat config.
  - Config: `configuration.ts` + Joi `env.validation.ts` (prod requires ≥32-char JWT secrets).
  - Global: `ValidationPipe` (whitelist/forbid/transform), `TransformInterceptor` (envelope), `AllExceptionsFilter` (stable error codes), `/api/v1` prefix, Swagger at `/api/docs`, cookie-parser, CORS from env.
  - `JwtAuthGuard` global with `@Public()` bypass; `@CurrentUser()` decorator.
  - Migration `1731600000000-CreateUsersAndSessions` (users + refresh_tokens, unique email/phone, hashed refresh tokens).
  - Modules: `health` (public), `users` (`GET/PATCH /users/me`), `auth` (register/login/refresh/logout/verify/session) with Argon2id hashing, opaque rotating refresh tokens in HTTP-only cookie (`adashi_refresh`, path-scoped), reuse detection revokes all sessions.
- Fixed: `users.full_name` column mapping; supertest default import; e2e global prefix.

### 2026-11-15 (docs)

- Read all 15 specification documents in full (`adashi-api/docs/01-…`–`15-…`) plus both repository READMEs.
- Confirmed both repos were docs-only; both on `main` except staged doc renames.
- Wrote extraction artifacts (checklist, 17 ADRs, API contract, migrations plan, env setup, deployment guide, testing report, known limitations) and mirrored to `adashi-web/docs`.

## Decisions taken during implementation

- (none beyond ADRs yet)

## Known gaps / follow-ups

- No CI workflows yet (planned with Phase 1 scaffold).
- Test results pending until scaffold + first tests exist (`testing-report.md`).
