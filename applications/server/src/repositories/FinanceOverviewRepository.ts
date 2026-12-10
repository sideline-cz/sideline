import { Auth, Fee, Team, TeamMember } from '@sideline/domain';
import { Schemas } from '@sideline/effect-lib';
import { Effect, Layer, Schema, ServiceMap } from 'effect';
import { SqlClient, SqlSchema } from 'effect/unstable/sql';
import { catchSqlErrors } from '~/repositories/catchSqlErrors.js';
import { payerGroupMembers } from '~/repositories/payerGroup.js';

// ---------------------------------------------------------------------------
// Row schemas
// ---------------------------------------------------------------------------

class OverviewRow extends Schema.Class<OverviewRow>('OverviewRow')({
  teamMemberId: TeamMember.TeamMemberId,
  memberName: Schema.OptionFromNullOr(Schema.String),
  currency: Fee.CurrencyCode,
  totalDueMinor: Schema.Number,
  totalPaidMinor: Schema.Number,
  overdueCount: Schema.Number,
  pendingCount: Schema.Number,
  partialCount: Schema.Number,
  paidCount: Schema.Number,
  // this row's currency, 0 when none (§6.3)
  creditMinor: Schema.Number,
  paidByMemberId: Schema.OptionFromNullOr(TeamMember.TeamMemberId),
}) {}

class SeasonSummaryRow extends Schema.Class<SeasonSummaryRow>('SeasonSummaryRow')({
  seasonStartsAt: Schemas.DateTimeFromDate,
  currency: Fee.CurrencyCode,
  paidMinor: Schema.Number,
  outstandingMinor: Schema.Number,
  waivedMinor: Schema.Number,
  expensesMinor: Schema.Number,
}) {}

// ---------------------------------------------------------------------------
// make
// ---------------------------------------------------------------------------

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // §6.3 — driven off a UNION of keys (assignment currencies + credit-holding currencies), not
  // fee_assignment_status_v alone: a member with credit and NO assignments used to produce no
  // row at all, making a prepayment invisible to the treasurer.
  //
  // COUNT(v.assignment_id), never COUNT(*): the LEFT JOIN makes COUNT(*) return 1 for a
  // credit-only row (the single most likely off-by-one in this change).
  const overviewByTeamQuery = SqlSchema.findAll({
    Request: Team.TeamId,
    Result: OverviewRow,
    execute: (teamId) => sql`
      WITH keys AS (
        SELECT fa.team_member_id, v.currency
          FROM fee_assignment_status_v v
          JOIN fee_assignments fa ON fa.id = v.assignment_id
         WHERE v.team_id = ${teamId}
        UNION
        SELECT a.team_member_id, a.currency
          FROM member_credit_accounts a
          JOIN team_members tm ON tm.id = a.team_member_id
         WHERE tm.team_id = ${teamId} AND a.balance_minor > 0
      )
      SELECT
        k.team_member_id AS "teamMemberId",
        COALESCE(u.name, u.discord_display_name, u.discord_nickname, u.username) AS "memberName",
        k.currency AS currency,
        -- A waiver forgives only the unpaid rest: money already received stays counted, and the
        -- waived row owes exactly what it was paid.
        COALESCE(SUM(CASE WHEN v.status = 'waived' THEN v.paid_minor ELSE v.due_minor END), 0)::int AS "totalDueMinor",
        COALESCE(SUM(v.paid_minor), 0)::int AS "totalPaidMinor",
        COUNT(v.assignment_id) FILTER (WHERE v.status = 'overdue')::int AS "overdueCount",
        COUNT(v.assignment_id) FILTER (WHERE v.status IN ('pending', 'partial'))::int AS "pendingCount",
        COUNT(v.assignment_id) FILTER (WHERE v.status = 'partial')::int AS "partialCount",
        COUNT(v.assignment_id) FILTER (WHERE v.status = 'paid')::int AS "paidCount",
        COALESCE(MAX(a.balance_minor), 0)::int AS "creditMinor",
        tm.paid_by_member_id AS "paidByMemberId"
      FROM keys k
      LEFT JOIN team_members tm ON tm.id = k.team_member_id
      LEFT JOIN users u ON u.id = tm.user_id
      LEFT JOIN fee_assignments fa ON fa.team_member_id = k.team_member_id
      LEFT JOIN fee_assignment_status_v v
             ON v.assignment_id = fa.id AND v.currency = k.currency AND v.team_id = ${teamId}
      LEFT JOIN member_credit_accounts a
             ON a.team_member_id = k.team_member_id AND a.currency = k.currency
      GROUP BY k.team_member_id, k.currency, u.name, u.discord_display_name, u.discord_nickname, u.username,
               tm.paid_by_member_id
      ORDER BY 2 ASC, k.currency ASC
    `,
  });

  // Linked payer: a member-facing read, rooted at the caller's ROOT (the payer when linked), so
  // payer and linked member see the same group (payerGroup.ts). member_name names each fee's owner.
  const myStatusQuery = SqlSchema.findAll({
    Request: Schema.Struct({ team_id: Team.TeamId, user_id: Auth.UserId }),
    Result: Schema.Struct({
      team_member_id: TeamMember.TeamMemberId,
      assignment_id: Schema.String,
      fee_id: Schema.String,
      fee_name: Schema.String,
      currency: Fee.CurrencyCode,
      // BIGINT columns, and the pg driver hands int8 back as a string — `Fee.AmountMinor`
      // accepts both, plain `Schema.Number` does not. `overviewByTeamQuery` gets away with
      // `Schema.Number` only because every money column there is cast `::int` in SQL.
      due_minor: Fee.AmountMinor,
      paid_minor: Fee.AmountMinor,
      status: Schema.String,
      effective_due_at: Schema.OptionFromNullOr(Schema.Date),
      waived_reason: Schema.OptionFromNullOr(Schema.String),
      member_name: Schema.OptionFromNullOr(Schema.String),
    }),
    execute: (input) => sql`
      SELECT
        fa.team_member_id,
        v.assignment_id,
        v.fee_id,
        v.fee_name,
        v.currency,
        v.due_minor,
        v.paid_minor,
        v.status,
        v.effective_due_at,
        v.waived_reason,
        COALESCE(u.name, u.discord_display_name, u.discord_nickname, u.username) AS member_name
      FROM team_members me
      CROSS JOIN LATERAL ${sql.unsafe(payerGroupMembers('COALESCE(me.paid_by_member_id, me.id)'))} g
      JOIN team_members tm ON tm.id = g.id
      JOIN fee_assignments fa ON fa.team_member_id = tm.id
      JOIN fee_assignment_status_v v ON v.assignment_id = fa.id
      LEFT JOIN users u ON u.id = tm.user_id
      WHERE me.team_id = ${input.team_id}
        AND me.user_id = ${input.user_id}
      ORDER BY v.currency ASC, fa.created_at ASC
    `,
  });

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  const overviewByTeam = (teamId: Team.TeamId) => overviewByTeamQuery(teamId).pipe(catchSqlErrors);

  const myStatus = (teamId: Team.TeamId, userId: Auth.UserId) =>
    myStatusQuery({ team_id: teamId, user_id: userId }).pipe(
      Effect.map((rows) => {
        // Group by currency
        const byCurrency = new Map<
          string,
          {
            currency: Fee.CurrencyCode;
            assignments: typeof rows;
            totalOutstandingMinor: number;
            creditMinor: number;
          }
        >();

        for (const row of rows) {
          const existing = byCurrency.get(row.currency);
          if (existing) {
            existing.assignments.push(row);
            if (row.status !== 'waived' && row.status !== 'paid') {
              existing.totalOutstandingMinor += Math.max(0, row.due_minor - row.paid_minor);
            }
          } else {
            byCurrency.set(row.currency, {
              currency: row.currency,
              assignments: [row],
              totalOutstandingMinor:
                row.status !== 'waived' && row.status !== 'paid'
                  ? Math.max(0, row.due_minor - row.paid_minor)
                  : 0,
              creditMinor: 0,
            });
          }
        }

        return Array.from(byCurrency.values());
      }),
      catchSqlErrors,
    );

  // A fee belongs to its own season (membership fees) or else to the season in effect on its
  // due date (or creation date); an expense to the season in effect on its spent_at. Rows from
  // before the first season are left out.
  const seasonSummaryQuery = SqlSchema.findAll({
    Request: Team.TeamId,
    Result: SeasonSummaryRow,
    execute: (teamId) => sql`
      WITH income AS (
        SELECT COALESCE(f.season_id, s.id) AS season_id, v.currency,
               v.paid_minor AS paid,
               CASE WHEN v.status IN ('paid', 'waived') THEN 0
                    ELSE GREATEST(v.due_minor - v.paid_minor, 0) END AS outstanding,
               CASE WHEN v.status = 'waived'
                    THEN GREATEST(v.due_minor - v.paid_minor, 0) ELSE 0 END AS waived,
               0 AS expenses
          FROM fee_assignment_status_v v
          JOIN fees f ON f.id = v.fee_id
          LEFT JOIN LATERAL (
            SELECT id FROM seasons
             WHERE team_id = f.team_id AND starts_at <= COALESCE(f.due_at, f.created_at)
             ORDER BY starts_at DESC LIMIT 1
          ) s ON f.season_id IS NULL
         WHERE v.team_id = ${teamId} AND f.archived_at IS NULL
        UNION ALL
        SELECT s.id, e.currency, 0, 0, 0, e.amount_minor
          FROM expenses e
          JOIN LATERAL (
            SELECT id FROM seasons
             WHERE team_id = e.team_id AND starts_at <= e.spent_at
             ORDER BY starts_at DESC LIMIT 1
          ) s ON true
         WHERE e.team_id = ${teamId}
      )
      SELECT se.starts_at AS "seasonStartsAt", i.currency,
             SUM(i.paid)::int AS "paidMinor",
             SUM(i.outstanding)::int AS "outstandingMinor",
             SUM(i.waived)::int AS "waivedMinor",
             SUM(i.expenses)::int AS "expensesMinor"
        FROM income i
        JOIN seasons se ON se.id = i.season_id
       GROUP BY se.starts_at, i.currency
       ORDER BY se.starts_at, i.currency
    `,
  });

  const seasonSummary = (teamId: Team.TeamId) => seasonSummaryQuery(teamId).pipe(catchSqlErrors);

  return {
    seasonSummary,
    overviewByTeam,
    myStatus,
  };
});

export class FinanceOverviewRepository extends ServiceMap.Service<
  FinanceOverviewRepository,
  Effect.Success<typeof make>
>()('api/FinanceOverviewRepository') {
  static readonly Default = Layer.effect(FinanceOverviewRepository, make);
}
