# 2027 statistical corrections

Local branch codex/stat-corrections. No production deployment or migration applied.
Apply 202612220001_stat_corrections.sql before enabling the release. Existing season-scoped stats tables and service role are required. No new scheduler or keys.

The authorised live stats job prioritises current games and checks up to two due finals per run across the active 2027 season. An explicit round parameter limits both. Checks run from one hour after first final import, 09:00 Melbourne the next day and 09:00 on the Tuesday following the last final import. Overdue checks coalesce. last_polled_at records successful checks, including unchanged or protected matches. final_imported_at remains the original anchor. Failed checks stay due. Manual CSV stats take precedence.

Review cron results by AFL match ID, especially after advancing rounds. Incomplete feeds, identity changes and mismatched results require review. Only live_fallback scores are recalculated from submitted teams. The ladder reads the results table. No finals pairings are regenerated.
Run npm test and node tests/statCorrections.integration.cjs with @electric-sql/pglite available in an isolated test runtime. The integration test uses in-memory tables only.
