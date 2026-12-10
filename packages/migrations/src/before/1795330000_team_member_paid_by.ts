import { Effect } from 'effect';
import { SqlClient } from 'effect/unstable/sql';

// Linked payer: a member whose fees another member of the same team pays.
// Same team is enforced here by the composite FK (team_id, paid_by_member_id) →
// team_members(team_id, id). Depth 1 and active are enforced in the repository under the
// per-team advisory lock (setPaidBy), not here.
export default Effect.flatMap(Effect.service(SqlClient.SqlClient), (sql) =>
  Effect.Do.pipe(
    Effect.tap(
      () => sql`
        ALTER TABLE team_members ADD COLUMN IF NOT EXISTS paid_by_member_id UUID
      `,
    ),
    // The composite FK target. `id` is already the primary key, so this never rejects a row.
    Effect.tap(
      () => sql`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint
                         WHERE conname = 'team_members_team_id_id_key') THEN
            ALTER TABLE team_members ADD CONSTRAINT team_members_team_id_id_key
              UNIQUE (team_id, id);
          END IF;
        END $$
      `,
    ),
    // `SET NULL (paid_by_member_id)` (Postgres 15+): a plain SET NULL on a composite FK would
    // also null the NOT NULL team_id.
    Effect.tap(
      () => sql`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint
                         WHERE conname = 'team_members_paid_by_same_team_fkey') THEN
            ALTER TABLE team_members ADD CONSTRAINT team_members_paid_by_same_team_fkey
              FOREIGN KEY (team_id, paid_by_member_id) REFERENCES team_members (team_id, id)
              ON DELETE SET NULL (paid_by_member_id);
          END IF;
        END $$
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
