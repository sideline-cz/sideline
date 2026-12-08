import { Effect } from 'effect';
import { SqlClient } from 'effect/unstable/sql';

// A treasurer can split one member's assignment into installments, each with its own amount and
// due date. Payments still go to the assignment: an installment is covered once the assignment's
// paid_minor reaches the running total up to and including it. That keeps every payment path
// (manual, bank matcher, settle-all, credit) untouched and keeps UNIQUE (fee_id, team_member_id).
//
// The view's columns, names and order are unchanged (CREATE OR REPLACE requires it). Only two
// derivations change, and only for assignments that have installments:
//   effective_due_at = due date of the first installment not yet covered. When every installment
//                      is covered but the amount is still higher (it was raised after the split),
//                      the last installment's date owns the rest.
//   status           = 'overdue' when that next installment is past due, even with some money
//                      paid. Without installments a part-paid row stays 'partial', as before.
// The running total is capped at amount_minor, so a split that sums above a later-lowered amount
// cannot keep a paid row open.
// NOTE: never use backticks in these SQL comments - the queries are template literals.
export default Effect.flatMap(Effect.service(SqlClient.SqlClient), (sql) =>
  sql`
    CREATE TABLE IF NOT EXISTS fee_assignment_installments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      fee_assignment_id UUID NOT NULL REFERENCES fee_assignments(id) ON DELETE CASCADE,
      amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
      due_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `.pipe(
    Effect.andThen(
      () => sql`
        CREATE INDEX IF NOT EXISTS idx_fee_assignment_installments_assignment
          ON fee_assignment_installments(fee_assignment_id, due_at)
      `,
    ),
    Effect.andThen(
      () => sql`
        CREATE OR REPLACE VIEW fee_assignment_status_v AS
        SELECT
          fa.id              AS assignment_id,
          fa.fee_id,
          f.team_id,
          fa.team_member_id,
          fa.amount_minor    AS due_minor,
          fa.paid_minor      AS paid_minor,
          COALESCE(inst.next_due_at, fa.due_at, f.due_at) AS effective_due_at,
          CASE
            WHEN fa.stored_status = 'waived' THEN 'waived'
            WHEN fa.paid_minor >= fa.amount_minor THEN 'paid'
            WHEN inst.next_due_at IS NOT NULL AND inst.next_due_at < now() THEN 'overdue'
            WHEN fa.paid_minor > 0 THEN 'partial'
            WHEN COALESCE(fa.due_at, f.due_at) IS NOT NULL
                 AND COALESCE(fa.due_at, f.due_at) < now() THEN 'overdue'
            ELSE 'pending'
          END AS status,
          f.currency,
          f.name AS fee_name,
          fa.stored_status,
          fa.waived_reason
        FROM fee_assignments fa
        JOIN fees f ON f.id = fa.fee_id
        LEFT JOIN LATERAL (
          SELECT COALESCE(
                   MIN(i.due_at) FILTER (WHERE LEAST(i.running_minor, fa.amount_minor) > fa.paid_minor),
                   MAX(i.due_at)
                 ) AS next_due_at
            FROM (
              SELECT due_at,
                     SUM(amount_minor) OVER (ORDER BY due_at, id) AS running_minor
                FROM fee_assignment_installments
               WHERE fee_assignment_id = fa.id
            ) i
        ) inst ON true
      `,
    ),
  ),
);
