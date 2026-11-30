import { Effect } from 'effect';
import { SqlClient } from 'effect/unstable/sql';

// When the bot was handed this team's onboarding sync. The claim flips the row to 'syncing' and
// nothing re-claimed 'syncing' rows, so a bot restart mid-batch stranded them for good. With a
// claim time the server can hand a stale 'syncing' row out again.
//
// NULL for every existing row. No backfill: a NULL never counts as stale, so nothing already
// in flight is handed out twice by this deploy.
export default Effect.flatMap(
  Effect.service(SqlClient.SqlClient),
  (sql) => sql`ALTER TABLE teams ADD COLUMN IF NOT EXISTS onboarding_sync_claimed_at TIMESTAMPTZ`,
);
