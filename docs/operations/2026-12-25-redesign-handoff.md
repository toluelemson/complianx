# Neuraldocx redesign handoff — 25 December 2026

## Outcome

Resumed the interrupted full redesign in the actual React/Nest application, retaining the existing uncommitted implementation. The horizontal project stages and combined Requirements / Evidence / Findings workspace are implemented in the app, not only the prototype. Public entry, dashboard, registration, reassessment, approvals, report readiness, organization and account routes remain connected to real application APIs.

## Final corrections

- Carry the validated public checker result ID through sign-in, signup, verification and resend email links, and organization creation; arbitrary external return URLs cannot be supplied. Existing invitation and signup-mode restrictions remain in place. Import remains tenant-scoped and idempotent inside the selected workspace.
- Bring the stale discussion and compact/full workflow-summary regression fixtures into alignment with the new API contracts without dropping role checks. Make the missing JWT secret test deterministic regardless of local environment configuration.
- Keep local E2E API binding, ports, storage and third-party integrations isolated. API formatting corrections were limited to already-modified TypeScript files. No schema migration was added.

## Verification

- Frontend: 88 tests across 33 files; API: 170 unit tests across 37 suites.
- PostgreSQL: 19 compliance workflow tests, including populated migration preservation, tenant scoping, evidence/finding links, selective reassessment and package validity. All 51 migrations applied to a dedicated local test database.
- API E2E: 12 passed. Playwright: 14 passed, including anonymous checker → sign-in → project import → idempotent reimport, mobile requirements navigation, reassessment/approval and direct-ID tenant isolation.
- Actual frontend TypeScript (`tsconfig.app.json`), API TypeScript, shared contracts, Prisma validation and production builds passed. Repository lint passed with warnings, no errors.
- Local responsive verification: guest homepage, pricing, sign-in; dashboard, project overview, requirements and checker at 1440 and 390 px. No horizontal overflow; core layout visually checked. No uncaught page errors in the authenticated sweep.

## Local preview and limits

The preview at `http://127.0.0.1:4175/` uses an isolated local fixture database. API binds loopback on port 4334. External email, AI and monetization are disabled. The local installed Node 24 was used (Node 22 executable has a missing dylib); CI uses the repository's required Node 22. Real email delivery, paid billing, live AI generation, storage/scanner integration and production deployment have not been verified by this task. All changes remain in the local working tree, with original untracked files untouched; no commit, push or production deployment performed.

## Production release candidate reconciliation

The release candidate incorporates production main at `dfdff035`. Its public landing page and pricing preserve the previously deployed marketing visual language, including original typography, readiness-record illustration, and centered FAQ. The authenticated workspace retains the redesign. The newer document generation and publication implementation remains present: the API archives all checked version artifacts and cited evidence with integrity validation; the project and document library support PDF/DOCX, version comparison, claim review, section regeneration, persisted generation activity and retry/cancel. The original workspace is untouched. No schema or worker migration is added relative to main, and no active workflow-version setting is changed.

Reconciled local gates: 94 web tests, 222 API unit tests, 31 PostgreSQL compliance tests, 14 API E2E tests, 18 Playwright checks, all 59 migrations (with legacy-document version preservation), and three Aiki PostgreSQL worker durability tests passed. Full build, test and lint succeeded with no lint errors. Browser document-library tests use synthetic mocked generation responses; Aiki durability and API tests use isolated local fixtures. Real provider output, production worker settings/storage, and deployment require separate verification. The local host uses Node 24; CI must pass on Node 22.16 before production promotion.
