import { Auth, Fee, FeeAssignment, Payment, Team, TeamMember } from '@sideline/domain';
import { Schemas } from '@sideline/effect-lib';
import { type DateTime, Effect, Layer, Option, Schema, ServiceMap } from 'effect';
import { SqlClient, SqlSchema } from 'effect/unstable/sql';
import { catchSqlErrors } from '~/repositories/catchSqlErrors.js';
import { payerGroupMembers } from '~/repositories/payerGroup.js';

// ---------------------------------------------------------------------------
// Row schemas
// ---------------------------------------------------------------------------

export class PaymentRow extends Schema.Class<PaymentRow>('PaymentRow')({
  id: Payment.PaymentId,
  fee_assignment_id: FeeAssignment.FeeAssignmentId,
  team_member_id: TeamMember.TeamMemberId,
  amount_minor: Fee.AmountMinor,
  method: Payment.PaymentMethod,
  paid_at: Schemas.DateTimeFromDate,
  note: Schema.OptionFromNullOr(Schema.String),
  recorded_by_user_id: Auth.UserId,
  voided_at: Schema.OptionFromNullOr(Schemas.DateTimeFromDate),
  voided_by_user_id: Schema.OptionFromNullOr(Auth.UserId),
  void_reason: Schema.OptionFromNullOr(Schema.String),
  created_at: Schemas.DateTimeFromDate,
}) {}

export class PaymentViewRow extends Schema.Class<PaymentViewRow>('PaymentViewRow')({
  id: Payment.PaymentId,
  fee_assignment_id: FeeAssignment.FeeAssignmentId,
  team_member_id: TeamMember.TeamMemberId,
  amount_minor: Fee.AmountMinor,
  method: Payment.PaymentMethod,
  paid_at: Schemas.DateTimeFromDate,
  note: Schema.OptionFromNullOr(Schema.String),
  recorded_by_user_id: Auth.UserId,
  voided_at: Schema.OptionFromNullOr(Schemas.DateTimeFromDate),
  voided_by_user_id: Schema.OptionFromNullOr(Auth.UserId),
  void_reason: Schema.OptionFromNullOr(Schema.String),
  created_at: Schemas.DateTimeFromDate,
  member_name: Schema.OptionFromNullOr(Schema.String),
  recorder_name: Schema.OptionFromNullOr(Schema.String),
}) {}

// ---------------------------------------------------------------------------
// make
// ---------------------------------------------------------------------------

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const insertQuery = SqlSchema.findOne({
    Request: Schema.Struct({
      fee_assignment_id: FeeAssignment.FeeAssignmentId,
      team_member_id: TeamMember.TeamMemberId,
      amount_minor: Fee.AmountMinor,
      method: Payment.PaymentMethod,
      paid_at: Schemas.DateTimeFromDate,
      note: Schema.OptionFromNullOr(Schema.String),
      recorded_by_user_id: Auth.UserId,
    }),
    Result: PaymentRow,
    execute: (input) => sql`
      INSERT INTO payments (fee_assignment_id, team_member_id, amount_minor, method, paid_at, note, recorded_by_user_id)
      VALUES (
        ${input.fee_assignment_id},
        ${input.team_member_id},
        ${input.amount_minor},
        ${input.method},
        ${input.paid_at},
        ${input.note},
        ${input.recorded_by_user_id}
      )
      RETURNING *
    `,
  });

  const findByIdQuery = SqlSchema.findOneOption({
    Request: Payment.PaymentId,
    Result: PaymentRow,
    execute: (id) => sql`SELECT * FROM payments WHERE id = ${id}`,
  });

  const findActiveByIdQuery = SqlSchema.findOneOption({
    Request: Payment.PaymentId,
    Result: PaymentRow,
    execute: (id) => sql`SELECT * FROM payments WHERE id = ${id} AND voided_at IS NULL`,
  });

  const findActiveByIdAndTeamQuery = SqlSchema.findOneOption({
    Request: Schema.Struct({
      id: Payment.PaymentId,
      team_id: Team.TeamId,
    }),
    Result: PaymentRow,
    execute: (input) => sql`
      SELECT p.*
      FROM payments p
      JOIN fee_assignments fa ON fa.id = p.fee_assignment_id
      JOIN fees f ON f.id = fa.fee_id
      WHERE p.id = ${input.id}
        AND p.voided_at IS NULL
        AND f.team_id = ${input.team_id}
    `,
  });

  const voidQuery = SqlSchema.findOneOption({
    Request: Schema.Struct({
      id: Payment.PaymentId,
      voided_by_user_id: Auth.UserId,
      void_reason: Schema.String,
      voided_at: Schemas.DateTimeFromDate,
    }),
    Result: PaymentRow,
    execute: (input) => sql`
      UPDATE payments SET
        voided_at = ${input.voided_at},
        voided_by_user_id = ${input.voided_by_user_id},
        void_reason = ${input.void_reason}
      WHERE id = ${input.id} AND voided_at IS NULL
      RETURNING *
    `,
  });

  // Test helper
  const hardDeleteQuery = SqlSchema.void({
    Request: Payment.PaymentId,
    execute: (id) => sql`DELETE FROM payments WHERE id = ${id}`,
  });

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  const insert = (input: {
    feeAssignmentId: FeeAssignment.FeeAssignmentId;
    teamMemberId: TeamMember.TeamMemberId;
    amountMinor: number;
    method: Payment.PaymentMethod;
    paidAt: DateTime.Utc;
    note: Option.Option<string>;
    recordedByUserId: Auth.UserId;
  }) =>
    insertQuery({
      fee_assignment_id: input.feeAssignmentId,
      team_member_id: input.teamMemberId,
      amount_minor: Schema.decodeSync(Fee.AmountMinor)(input.amountMinor),
      method: input.method,
      paid_at: input.paidAt,
      note: input.note,
      recorded_by_user_id: input.recordedByUserId,
    }).pipe(catchSqlErrors);

  const findById = (id: Payment.PaymentId) => findByIdQuery(id).pipe(catchSqlErrors);

  const findActiveById = (id: Payment.PaymentId) => findActiveByIdQuery(id).pipe(catchSqlErrors);

  const findActiveByIdAndTeam = (id: Payment.PaymentId, teamId: Team.TeamId) =>
    findActiveByIdAndTeamQuery({ id, team_id: teamId }).pipe(catchSqlErrors);

  // §6.4 — the one chokepoint both api/finance.ts's voidPayment AND
  // BankTransactionMatcher.unmatch call, so the credit-restore rule lives here, not in either
  // caller (root AGENTS.md's reasoning for why auto_match_suppressed is stamped by the trigger:
  // "there is more than one void path").
  const void_ = (
    id: Payment.PaymentId,
    input: {
      voidedByUserId: Auth.UserId;
      voidReason: string;
      voidedAt: DateTime.Utc;
    },
  ) =>
    sql
      .withTransaction(
        Effect.Do.pipe(
          // LOCK — member_credit_accounts, before the payments row (§3). Matches zero rows
          // (and takes zero locks) for a member who has never had credit, which is every
          // payment in production today. Re-entrant when unmatch already hoisted it (§3.2).
          Effect.tap(
            () => sql`
              SELECT 1 FROM member_credit_accounts a
               WHERE (a.team_member_id, a.currency) IN (
                 SELECT p.team_member_id, f.currency
                   FROM payments p
                   JOIN fee_assignments fa ON fa.id = p.fee_assignment_id
                   JOIN fees f ON f.id = fa.fee_id
                  WHERE p.id = ${id})
               ORDER BY a.team_member_id, a.currency
               FOR UPDATE
            `,
          ),
          Effect.bind('voided', () =>
            voidQuery({
              id,
              voided_by_user_id: input.voidedByUserId,
              void_reason: input.voidReason,
              voided_at: input.voidedAt,
            }),
          ),
          // Return the credit a 'credit'-method payment consumed. voidQuery's
          // `AND voided_at IS NULL` makes this exactly-once: a second void returns None and
          // this statement never runs.
          Effect.tap(({ voided }) =>
            Option.isNone(voided) || voided.value.method !== 'credit'
              ? Effect.void
              : sql`
                  UPDATE member_credit_accounts a
                     SET balance_minor = a.balance_minor + p.amount_minor, updated_at = now()
                    FROM payments p
                    JOIN fee_assignments fa ON fa.id = p.fee_assignment_id
                    JOIN fees f ON f.id = fa.fee_id
                   WHERE p.id = ${id} AND p.method = 'credit'
                     AND a.team_member_id = p.team_member_id AND a.currency = f.currency
                `,
          ),
          Effect.map(({ voided }) => voided),
        ),
      )
      .pipe(catchSqlErrors);

  const listByTeam = (
    teamId: Team.TeamId,
    filters: {
      // the payment names this member OR is on this member's fee (treasurer per-member view)
      memberId?: Option.Option<TeamMember.TeamMemberId>;
      // linked payer: payments on fees owned by the payer group of this member's root
      payerGroupOf?: Option.Option<TeamMember.TeamMemberId>;
      feeId?: Option.Option<Fee.FeeId>;
      from?: Option.Option<DateTime.Utc>;
      to?: Option.Option<DateTime.Utc>;
      includeVoided?: boolean;
    },
  ) => {
    const memberId = filters.memberId ?? Option.none<TeamMember.TeamMemberId>();
    const feeId = filters.feeId ?? Option.none<Fee.FeeId>();
    const from = filters.from ?? Option.none<DateTime.Utc>();
    const to = filters.to ?? Option.none<DateTime.Utc>();
    const noMemberId = Option.isNone(memberId);
    const memberIdVal = Option.getOrNull(memberId);
    const payerGroupOf = filters.payerGroupOf ?? Option.none<TeamMember.TeamMemberId>();
    const noPayerGroupOf = Option.isNone(payerGroupOf);
    const payerGroupOfVal = Option.getOrNull(payerGroupOf);
    const noFeeId = Option.isNone(feeId);
    const feeIdVal = Option.getOrNull(feeId);
    const noFrom = Option.isNone(from);
    const fromVal = Option.getOrNull(from);
    const noTo = Option.isNone(to);
    const toVal = Option.getOrNull(to);
    const includeVoided = filters.includeVoided ?? false;
    return sql`
      SELECT
        p.id, p.fee_assignment_id, p.team_member_id, p.amount_minor,
        p.method, p.paid_at, p.note, p.recorded_by_user_id,
        p.voided_at, p.voided_by_user_id, p.void_reason, p.created_at,
        COALESCE(mu.name, mu.discord_display_name, mu.discord_nickname, mu.username) AS member_name,
        ru.name AS recorder_name
      FROM payments p
      JOIN fee_assignments fa ON fa.id = p.fee_assignment_id
      JOIN fees f ON f.id = fa.fee_id
      LEFT JOIN team_members mtm ON mtm.id = p.team_member_id
      LEFT JOIN users mu ON mu.id = mtm.user_id
      LEFT JOIN users ru ON ru.id = p.recorded_by_user_id
      WHERE f.team_id = ${teamId}
        -- Linked payer: history follows the FEE. A payer's money on a linked member's fee names
        -- the payer, so both filters also match on the fee owner (fa.team_member_id).
        AND (${noMemberId} OR p.team_member_id = ${memberIdVal} OR fa.team_member_id = ${memberIdVal})
        AND (${noPayerGroupOf} OR fa.team_member_id IN (
              SELECT g.id
                FROM team_members r
               CROSS JOIN LATERAL ${sql.unsafe(payerGroupMembers('COALESCE(r.paid_by_member_id, r.id)'))} g
               WHERE r.id = ${payerGroupOfVal}
            ))
        AND (${noFeeId} OR fa.fee_id = ${feeIdVal})
        AND (${noFrom} OR p.paid_at >= ${fromVal})
        AND (${noTo} OR p.paid_at <= ${toVal})
        AND (${includeVoided} OR p.voided_at IS NULL)
      ORDER BY p.paid_at DESC
    `.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(PaymentViewRow))),
      catchSqlErrors,
    );
  };

  // Test helper
  const hardDeleteForTest = (id: Payment.PaymentId) => hardDeleteQuery(id).pipe(catchSqlErrors);

  return {
    insert,
    findById,
    findActiveById,
    findActiveByIdAndTeam,
    void_,
    listByTeam,
    hardDeleteForTest,
  };
});

export class PaymentsRepository extends ServiceMap.Service<
  PaymentsRepository,
  Effect.Success<typeof make>
>()('api/PaymentsRepository') {
  static readonly Default = Layer.effect(PaymentsRepository, make);
}
