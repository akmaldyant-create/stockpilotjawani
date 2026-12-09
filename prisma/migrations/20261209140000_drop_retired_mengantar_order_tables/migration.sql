-- Drop retired MengantarOrderItem and MengantarOrder tables (~139 MB).
-- Write path retired 2026-10-29; last code reads decoupled in PR #86; R2 pg_dump verified 2026-12-09.
DROP TABLE IF EXISTS "MengantarOrderItem";
DROP TABLE IF EXISTS "MengantarOrder";
