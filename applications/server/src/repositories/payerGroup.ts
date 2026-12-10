/**
 * Linked payer ("joint account") — the ONE definition of a payer group. A member P is a payer when
 * other members point at it with `team_members.paid_by_member_id = P`. Depth is 1 by rule
 * (`TeamMembersRepository.setPaidBy` refuses chains under the per-team advisory lock).
 *
 * The group of a root R is R itself plus every ACTIVE member whose payer is R. Money-write paths
 * root the group at the member they already act on (settle target, VS-resolved member), so
 * `settle(L)` and L's own VS stay `{L}`. Member-facing reads root it at the caller's root
 * (`COALESCE(paid_by_member_id, id)`, see `loadPayerGroup().rootId`).
 *
 * `payerGroupMembers` is a ROW SOURCE, spliced as `CROSS JOIN LATERAL ... g` (or `JOIN LATERAL
 * ... g ON true`), never a correlated `IN` predicate: Postgres cannot hash a correlated subplan,
 * and `findAutoApplyCandidates` runs it per account every minute. Same splice style as
 * `effectiveRoles.ts`: the argument is an SQL expression chosen in source, never user input.
 *
 * It reads `team_members` with a plain read. A caller that locks rows from a query with this row
 * source MUST lock with `FOR UPDATE OF fa` (never a bare `FOR UPDATE`), so `team_members` does
 * not enter the money-path lock order.
 *
 * Call sites: `MemberCreditsRepository` settle lockAssignments and findAutoApplyCandidates (x2),
 * `BankTransactionMatcher` fetchCandidates and lockCreditCandidates, `api/bank-sync.ts`
 * fetchCandidateAssignments, `FinanceOverviewRepository` myStatusQuery,
 * `FeeAssignmentsRepository.findByTeamMember` (payerGroup option), `PaymentsRepository.listByTeam`
 * (payerGroupOf filter).
 */
import { TeamMember } from '@sideline/domain';
import { Effect, Schema } from 'effect';
import { type SqlClient, SqlSchema } from 'effect/unstable/sql';

/** Row source: one row (`id`) per member of the payer group rooted at `payerCol`. */
export const payerGroupMembers = (payerCol: string): string =>
  `(SELECT ${payerCol} AS id UNION ALL ` +
  `SELECT pg.id FROM team_members pg WHERE pg.paid_by_member_id = ${payerCol} AND pg.active)`;

/** Boolean: the member at alias `tm` is in a group (has a payer, or pays for an active member). */
export const inGroupSql = (tm: string): string =>
  `(${tm}.paid_by_member_id IS NOT NULL OR EXISTS (SELECT 1 FROM team_members gx ` +
  `WHERE gx.paid_by_member_id = ${tm}.id AND gx.active))`;

export interface PayerGroupMemberView {
  readonly memberId: TeamMember.TeamMemberId;
  readonly name: string;
}

export interface LoadedPayerGroup {
  // the member the group is rooted at: my payer when I am linked, else me
  readonly rootId: TeamMember.TeamMemberId;
  // my payer, when I am linked
  readonly payer: PayerGroupMemberView | null;
  // the active members whose payer is me, when I am a payer
  readonly paysFor: ReadonlyArray<PayerGroupMemberView>;
}

const PayerGroupRow = Schema.Struct({
  member_id: TeamMember.TeamMemberId,
  name: Schema.String,
  is_my_payer: Schema.Boolean,
});

/**
 * The single data source for "who pays for me / whom do I pay for" (plan D9). A plain function
 * over `sql`, not a repository method: no `as any` mock breaks, and `FinanceRpcLive` needs no new
 * service bind. Zero rows (also the generic SQL stub in unit tests) → not in a group.
 */
export const loadPayerGroup = (sql: SqlClient.SqlClient, memberId: TeamMember.TeamMemberId) =>
  SqlSchema.findAll({
    Request: TeamMember.TeamMemberId,
    Result: PayerGroupRow,
    execute: (id) => sql`
      SELECT m.id::text AS member_id,
             COALESCE(u.name, u.discord_display_name, u.discord_nickname, u.username) AS name,
             (m.id IS NOT DISTINCT FROM me.paid_by_member_id) AS is_my_payer
        FROM team_members me
        JOIN team_members m ON m.team_id = me.team_id
         AND (m.id = me.paid_by_member_id OR (m.paid_by_member_id = me.id AND m.active))
        JOIN users u ON u.id = m.user_id
       WHERE me.id = ${id}
       ORDER BY 2 ASC, 1 ASC
    `,
  })(memberId).pipe(
    Effect.map((rows): LoadedPayerGroup => {
      const payerRow = rows.find((r) => r.is_my_payer);
      const payer =
        payerRow === undefined ? null : { memberId: payerRow.member_id, name: payerRow.name };
      return {
        rootId: payer?.memberId ?? memberId,
        payer,
        paysFor: rows
          .filter((r) => !r.is_my_payer)
          .map((r) => ({ memberId: r.member_id, name: r.name })),
      };
    }),
  );
