# 2027 Round 1 readiness checkpoint

Branch codex/round-one-readiness in the draft-readiness checkout, based on b4cf251.
Admin dashboard link to /admin/round-one and GET /api/admin/draft-import?action=round-one implemented.
Read only. No migration, imports, setting changes, push or deployment.
Super 8 Round 1 corresponds to AFL 2. AFL 1 is observation week.
Checks include coach registrations, playing list, saved pools, ownership, fixture, AFL schedule,
round settings, announced teams, first bounce and scoring evidence. Scoring stays manual review
when stats arrive. No persisted sign-off. Team announcements use the existing 20-name threshold.
Local webpack production build, 103 unit tests, typecheck, changed-file lint and two mocked
browser tests (draft-import and round-one) passed. Read-only production schedule check found
207 games, first bounce 25 March 2027 at 7.50 pm Melbourne. Lockout disabled.
Next step is a Vercel preview for admin review. Verify authenticated data in preview, then await
explicit approval before publishing. Keep teams, fixtures, rounds and lockout unchanged.
