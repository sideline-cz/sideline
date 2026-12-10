import { Effect } from 'effect';
import { SqlClient } from 'effect/unstable/sql';

// Linked payer: a member whose fees another member of the same team pays.
// Depth 1, same team and active are enforced in the repository under the
// per-team advisory lock (setPaidBy), not here.
export default Effect.flatMap(Effect.service(SqlClient.SqlClient), (sql) =>
  Effect.Do.pipe(
    Effect.tap(
      () => sql`
        ALTER TABLE team_members
          ADD COLUMN IF NOT EXISTS paid_by_member_id UUID
            REFERENCES team_members(id) ON DELETE SET NULL
      `,
    ),
    Effect.tap(
      () => sql`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint
                         WHERE conname = 'team_members_paid_by_not_self') THEN
            ALTER TABLE team_members ADD CONSTRAINT team_members_paid_by_not_self
              CHECK (paid_by_member_id IS NULL OR paid_by_member_id <> id);
          END IF;
        END $$
      `,
    ),
    Effect.tap(
      () => sql`
        CREATE INDEX IF NOT EXISTS idx_team_members_paid_by
          ON team_members (paid_by_member_id)
          WHERE paid_by_member_id IS NOT NULL
      `,
    ),
  ),
);
