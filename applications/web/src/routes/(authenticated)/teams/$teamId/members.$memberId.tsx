import type { Auth, GroupApi } from '@sideline/domain';
import {
  type ActivityLog,
  ActivityLogApi,
  type ActivityType,
  GroupModel,
  Role,
  Roster,
  RosterModel,
  Team,
  TeamMember,
} from '@sideline/domain';
import { createFileRoute, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { Effect, Option, Schema } from 'effect';
import React from 'react';
import { MemberPayerRow } from '~/components/organisms/MemberPayerRow';
import { MyPaymentsPage } from '~/components/pages/MyPaymentsPage';
import type { PlayerEditValues } from '~/components/pages/PlayerDetailPage';
import { PlayerDetailPage } from '~/components/pages/PlayerDetailPage';
import { isUnknownSeason, toSeasonSearch, validateSeasonSearch } from '~/lib/activitySeason.js';
import type { Client } from '~/lib/runtime';
import { ApiClient, ClientError, SilentClientError, useRun, warnAndCatchAll } from '~/lib/runtime';
import { tr } from '~/lib/translations.js';

const emptyLogs = new ActivityLogApi.ActivityLogListResponse({ logs: [], seasons: [] });

export const Route = createFileRoute('/(authenticated)/teams/$teamId/members/$memberId')({
  ssr: false,
  validateSearch: validateSeasonSearch,
  component: MemberDetailRoute,
  loaderDeps: ({ search }) => ({ season: search.season }),
  loader: async ({ params, context, deps }) => {
    const teamId = Schema.decodeSync(Team.TeamId)(params.teamId);
    const memberId = Schema.decodeSync(TeamMember.TeamMemberId)(params.memberId);
    const season = Option.fromUndefinedOr(deps.season);
    return ApiClient.asEffect().pipe(
      Effect.flatMap((api) =>
        api.auth.myTeams().pipe(
          Effect.flatMap((myTeams) => {
            const myPermissions =
              myTeams.find((t: Auth.UserTeam) => t.teamId === params.teamId)?.permissions ?? [];
            const canEdit = myPermissions.includes('member:edit');
            const canViewRosters = myPermissions.includes('roster:view');
            const canManageGroups = myPermissions.includes('group:manage');
            const canManageFees = myPermissions.includes('finance:manage_fees');
            return Effect.all({
              player: api.roster.getMember({ params: { teamId, memberId } }),
              myTeams: Effect.succeed(myTeams),
              roles: api.role.listRoles({ params: { teamId } }),
              activityStats: api.activityStats.getMemberStats({
                params: { teamId, memberId },
                query: { season },
              }),
              activityLogs: api.activityLog
                .listLogs({ params: { teamId, memberId }, query: { season } })
                .pipe(
                  Effect.map((list) => ({ list, failed: false })),
                  Effect.tapError((e) => Effect.logWarning('Failed to load activity logs', e)),
                  // No access to this member's logs is not a failure: keep the empty card
                  Effect.catchTags({
                    ActivityLogForbidden: () => Effect.succeed({ list: emptyLogs, failed: false }),
                    ActivityLogMemberNotFound: () =>
                      Effect.succeed({ list: emptyLogs, failed: false }),
                  }),
                  Effect.catch(() => Effect.succeed({ list: emptyLogs, failed: true })),
                ),
              activityTypes: api.activityType.listActivityTypes({ params: { teamId } }),
              rating: canEdit
                ? api.playerRating.getMemberRating({ params: { teamId, memberId } }).pipe(
                    Effect.tapError((e) => Effect.logWarning('Failed to load member rating', e)),
                    Effect.catch(() => Effect.succeed(undefined)),
                  )
                : Effect.succeed(undefined),
              rosterList: canViewRosters
                ? api.roster.listRosters({ params: { teamId } })
                : Effect.succeed(new Roster.RosterListResponse({ canManage: false, rosters: [] })),
              memberRosters: api.roster.listMemberRosters({ params: { teamId, memberId } }),
              groups: canManageGroups
                ? api.group.listGroups({ params: { teamId } })
                : Effect.succeed([]),
              memberGroups: api.group.listMemberGroups({ params: { teamId, memberId } }),
              // 403 for everyone but the member, a treasurer or a coach: no finance card then.
              financeStatus: api.finance
                .memberStatus({ params: { teamId, memberId } })
                .pipe(Effect.catch(() => Effect.succeed(null))),
              // Linked payer. A failure only hides the "Paid by" rows. A plain member viewing
              // another member gets 403 by design — not worth a warning.
              payerGroup: api.finance
                .getPayerGroup({ params: { teamId }, query: { memberId: Option.some(memberId) } })
                .pipe(
                  Effect.catchTag('FinanceForbidden', () => Effect.succeed(null)),
                  Effect.tapError((e) => Effect.logWarning('Failed to load payer group', e)),
                  Effect.catch(() => Effect.succeed(null)),
                ),
              payerCandidates: canManageFees
                ? api.roster.listMembers({ params: { teamId } }).pipe(
                    Effect.map((roster) =>
                      roster
                        .filter((m) => m.active && m.memberId !== memberId)
                        .map((m) => ({ value: m.memberId, label: m.displayName })),
                    ),
                    Effect.tapError((e) => Effect.logWarning('Failed to load payer candidates', e)),
                    Effect.catch(() => Effect.succeed([])),
                  )
                : Effect.succeed([]),
              canManageFees: Effect.succeed(canManageFees),
            }).pipe(
              // listLogs succeeds for every member:view holder, so it cannot tell "own profile"
              Effect.map((data) => ({
                ...data,
                activityLogs: data.activityLogs.list,
                activityLogsError: data.activityLogs.failed,
                isOwnProfile: data.player.userId === context.user.id,
              })),
            );
          }),
        ),
      ),
      warnAndCatchAll,
      context.run,
    );
  },
});

function MemberDetailRoute() {
  const { teamId: teamIdRaw, memberId: memberIdRaw } = Route.useParams();
  const teamId = Schema.decodeSync(Team.TeamId)(teamIdRaw);
  const memberId = Schema.decodeSync(TeamMember.TeamMemberId)(memberIdRaw);
  const router = useRouter();
  const run = useRun();
  const {
    player,
    myTeams,
    roles: roleListResponse,
    activityStats,
    activityLogs,
    activityLogsError,
    activityTypes: fetchedActivityTypes,
    rating,
    rosterList,
    memberRosters,
    groups,
    memberGroups,
    isOwnProfile,
    financeStatus,
    payerGroup,
    payerCandidates,
    canManageFees,
  } = Route.useLoaderData();
  const { season } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const isPending = useRouterState({ select: (s) => s.status === 'pending' });
  const handleSeasonChange = React.useCallback(
    (v: string | undefined) => {
      navigate({ search: (prev) => ({ ...prev, season: toSeasonSearch(v) }) });
    },
    [navigate],
  );
  // A well-formed id outside the loaded seasons has no picker option; fall back to the default.
  const loadedSeasons = activityLogs.seasons;
  React.useEffect(() => {
    if (isUnknownSeason(loadedSeasons, season)) {
      navigate({ search: (prev) => ({ ...prev, season: undefined }), replace: true });
    }
  }, [loadedSeasons, season, navigate]);
  const roles = roleListResponse.roles;

  const memberRosterIds = new Set(memberRosters.map((r: Roster.RosterInfo) => r.rosterId));
  // Inactive rosters are archived, not assignable — `memberRosters` still renders the
  // member's existing memberships in one, so nothing already assigned disappears.
  const assignableRosters = rosterList.rosters.filter(
    (r: Roster.RosterInfo) => r.active && !memberRosterIds.has(r.rosterId),
  );
  const memberGroupIds = new Set(memberGroups.map((g: GroupApi.GroupInfo) => g.groupId));
  const assignableGroups = groups.filter((g: GroupApi.GroupInfo) => !memberGroupIds.has(g.groupId));

  const activityTypes = React.useMemo(
    () =>
      fetchedActivityTypes.activityTypes.filter(
        (t: { slug: Option.Option<string> }) =>
          Option.isNone(t.slug) || t.slug.value !== 'training',
      ),
    [fetchedActivityTypes],
  );

  // Use the current user's permissions for this team, not the target player's
  const myPermissions =
    myTeams.find((t: Auth.UserTeam) => t.teamId === teamIdRaw)?.permissions ?? [];
  const canEdit = myPermissions.includes('member:edit');
  const canManageRoles = myPermissions.includes('role:manage');
  const canManageRosters = myPermissions.includes('roster:manage');
  const canManageGroups = myPermissions.includes('group:manage');
  const canRemoveMember = myPermissions.includes('member:remove');

  // Shared shape for the mutation handlers below: run an API call through the Effect
  // runtime, map failures to a ClientError with the given message, show a success toast,
  // and invalidate the route loader data on success. Returns whether the call succeeded.
  const runMutation = React.useCallback(
    async (options: {
      readonly apiCall: (api: Client) => Effect.Effect<unknown, unknown>;
      readonly errorMessage: string;
      readonly successMessage: string;
    }): Promise<boolean> => {
      const result = await ApiClient.asEffect().pipe(
        Effect.flatMap(options.apiCall),
        Effect.mapError(() => ClientError.make(options.errorMessage)),
        run({ success: options.successMessage }),
      );
      if (Option.isSome(result)) {
        router.invalidate();
        return true;
      }
      return false;
    },
    [run, router],
  );

  const [vsConflict, setVsConflict] = React.useState<{
    holderMemberId: string;
    holderName: string | null;
    holderActive: boolean;
  } | null>(null);

  const handleSave = React.useCallback(
    async (values: PlayerEditValues) => {
      setVsConflict(null);
      const result = await ApiClient.asEffect().pipe(
        Effect.flatMap((api) =>
          api.roster.updateMember({
            params: { teamId, memberId },
            payload: {
              name: Option.fromNullishOr(values.name),
              variableSymbol: Option.fromNullishOr(values.variableSymbol),
              birthDate: values.birthDate ? Option.some(values.birthDate) : Option.none(),
              gender: Option.fromNullishOr(values.gender),
              jerseyNumber: Option.fromNullishOr(values.jerseyNumber),
            },
          }),
        ),
        // 409 VariableSymbolTaken renders as a field-level message under the input (a toast
        // would vanish before the treasurer read the other member's name) — never a toast.
        Effect.catchTag('VariableSymbolTaken', (e) => {
          setVsConflict({
            holderMemberId: e.holderMemberId,
            holderName: Option.getOrNull(e.holderName),
            holderActive: e.holderActive,
          });
          return Effect.fail(new SilentClientError({ message: 'VariableSymbolTaken' }));
        }),
        Effect.mapError((e) =>
          e._tag === 'SilentClientError' ? e : ClientError.make(tr('members_saveFailed')),
        ),
        run({ success: tr('members_playerSaved') }),
      );
      if (Option.isSome(result)) {
        router.invalidate();
        return true;
      }
      return false;
    },
    [teamId, memberId, run, router],
  );

  const handleAssignRole = React.useCallback(
    async (roleId: string) => {
      await runMutation({
        apiCall: (api) =>
          api.role.assignRole({
            params: { teamId, memberId },
            payload: { roleId: Schema.decodeSync(Role.RoleId)(roleId) },
          }),
        errorMessage: tr('roles_assignFailed'),
        successMessage: tr('role_roleAssigned'),
      });
    },
    [teamId, memberId, runMutation],
  );

  const handleUnassignRole = React.useCallback(
    async (roleId: string) => {
      await runMutation({
        apiCall: (api) =>
          api.role.unassignRole({
            params: { teamId, memberId, roleId: Schema.decodeSync(Role.RoleId)(roleId) },
          }),
        errorMessage: tr('roles_unassignFailed'),
        successMessage: tr('role_roleUnassigned'),
      });
    },
    [teamId, memberId, runMutation],
  );

  const handleAddToRoster = React.useCallback(
    async (rosterIdRaw: string) => {
      await runMutation({
        apiCall: (api) =>
          api.roster.addRosterMember({
            params: { teamId, rosterId: Schema.decodeSync(RosterModel.RosterId)(rosterIdRaw) },
            payload: { memberId },
          }),
        errorMessage: tr('roster_updateFailed'),
        successMessage: tr('roster_memberAdded'),
      });
    },
    [teamId, memberId, runMutation],
  );

  const handleRemoveFromRoster = React.useCallback(
    async (rosterIdRaw: string) => {
      await runMutation({
        apiCall: (api) =>
          api.roster.removeRosterMember({
            params: {
              teamId,
              rosterId: Schema.decodeSync(RosterModel.RosterId)(rosterIdRaw),
              memberId,
            },
          }),
        errorMessage: tr('roster_updateFailed'),
        successMessage: tr('roster_memberRemoved'),
      });
    },
    [teamId, memberId, runMutation],
  );

  const handleAddToGroup = React.useCallback(
    async (groupIdRaw: string) => {
      await runMutation({
        apiCall: (api) =>
          api.group.addGroupMember({
            params: { teamId, groupId: Schema.decodeSync(GroupModel.GroupId)(groupIdRaw) },
            payload: { memberId },
          }),
        errorMessage: tr('group_updateFailed'),
        successMessage: tr('group_memberAdded'),
      });
    },
    [teamId, memberId, runMutation],
  );

  const handleRemoveFromGroup = React.useCallback(
    async (groupIdRaw: string) => {
      await runMutation({
        apiCall: (api) =>
          api.group.removeGroupMember({
            params: {
              teamId,
              groupId: Schema.decodeSync(GroupModel.GroupId)(groupIdRaw),
              memberId,
            },
          }),
        errorMessage: tr('group_updateFailed'),
        successMessage: tr('group_memberRemoved'),
      });
    },
    [teamId, memberId, runMutation],
  );

  const handleDeactivate = React.useCallback(
    () =>
      runMutation({
        apiCall: (api) => api.roster.deactivateMember({ params: { teamId, memberId } }),
        errorMessage: tr('members_deactivateFailed'),
        successMessage: tr('members_deactivated'),
      }),
    [teamId, memberId, runMutation],
  );

  const handleReactivate = React.useCallback(
    () =>
      runMutation({
        apiCall: (api) => api.roster.reactivateMember({ params: { teamId, memberId } }),
        errorMessage: tr('members_reactivateFailed'),
        successMessage: tr('members_reactivated'),
      }),
    [teamId, memberId, runMutation],
  );

  const handleCreateLog = React.useCallback(
    async (input: {
      activityTypeId: ActivityType.ActivityTypeId;
      durationMinutes: Option.Option<number>;
      note: Option.Option<string>;
      loggedAtDate: Option.Option<string>;
    }) => {
      const result = await ApiClient.asEffect().pipe(
        Effect.flatMap((api) =>
          api.activityLog.createLog({
            params: { teamId, memberId },
            payload: {
              activityTypeId: input.activityTypeId,
              durationMinutes: input.durationMinutes,
              note: input.note,
              loggedAtDate: input.loggedAtDate,
            },
          }),
        ),
        Effect.catchTag('ActivityLogInvalidLoggedAtDate', () =>
          Effect.fail(ClientError.make(tr('activityLog_invalidDate'))),
        ),
        Effect.mapError((err) =>
          err._tag === 'ClientError' ? err : ClientError.make(tr('activityLog_logFailed')),
        ),
        run({ success: tr('activityLog_logged') }),
      );
      if (Option.isSome(result)) {
        router.invalidate();
      }
    },
    [teamId, memberId, run, router],
  );

  const handleUpdateLog = React.useCallback(
    async (
      logId: ActivityLog.ActivityLogId,
      input: {
        activityTypeId: Option.Option<ActivityType.ActivityTypeId>;
        durationMinutes: Option.Option<Option.Option<number>>;
        note: Option.Option<Option.Option<string>>;
        loggedAtDate: Option.Option<string>;
      },
    ) => {
      const result = await ApiClient.asEffect().pipe(
        Effect.flatMap((api) =>
          api.activityLog.updateLog({
            params: { teamId, memberId, logId },
            payload: {
              activityTypeId: input.activityTypeId,
              durationMinutes: input.durationMinutes,
              note: input.note,
              loggedAtDate: input.loggedAtDate,
            },
          }),
        ),
        Effect.catchTag('ActivityLogInvalidLoggedAtDate', () =>
          Effect.fail(ClientError.make(tr('activityLog_invalidDate'))),
        ),
        Effect.mapError((err) =>
          err._tag === 'ClientError' ? err : ClientError.make(tr('activityLog_updateFailed')),
        ),
        run({ success: tr('activityLog_updated') }),
      );
      if (Option.isSome(result)) {
        router.invalidate();
      }
    },
    [teamId, memberId, run, router],
  );

  const handleDeleteLog = React.useCallback(
    async (logId: ActivityLog.ActivityLogId) => {
      const result = await ApiClient.asEffect().pipe(
        Effect.flatMap((api) =>
          api.activityLog.deleteLog({
            params: { teamId, memberId, logId },
          }),
        ),
        Effect.mapError(() => ClientError.make(tr('activityLog_deleteFailed'))),
        run({ success: tr('activityLog_deleted') }),
      );
      if (Option.isSome(result)) {
        router.invalidate();
      }
    },
    [teamId, memberId, run, router],
  );

  const handleRefresh = React.useCallback(() => {
    router.invalidate();
  }, [router]);

  // Reuses the bulk dialog's generator rather than a second "next free symbol" rule — the two
  // must never disagree about what `{year}{seq3}` means. The endpoint only proposes for members
  // who have NO symbol yet, so prefer this member's own entry and fall back to the first
  // proposal, which is free by construction. `null` means it had nothing to offer.
  const handleSuggestVariableSymbol = React.useCallback(async (): Promise<string | null> => {
    const result = await ApiClient.asEffect().pipe(
      Effect.flatMap((api) => api.bankSync.suggestVariableSymbols({ params: { teamId } })),
      Effect.mapError(() => ClientError.make(tr('members_saveFailed'))),
      run({}),
    );
    if (Option.isNone(result)) return null;
    const mine = result.value.find((s) => s.memberId === memberIdRaw);
    return (mine ?? result.value[0])?.suggestedVariableSymbol ?? null;
  }, [teamId, memberIdRaw, run]);

  return (
    <PlayerDetailPage
      teamId={teamIdRaw}
      finance={
        financeStatus === null ? undefined : (
          <>
            {payerGroup !== null && (
              <MemberPayerRow
                teamId={teamIdRaw}
                memberId={memberIdRaw}
                payerGroup={payerGroup}
                canManage={canManageFees}
                candidates={payerCandidates}
                onRefresh={handleRefresh}
              />
            )}
            <MyPaymentsPage teamId={teamIdRaw} myStatus={financeStatus} readOnly />
          </>
        )
      }
      player={player}
      canEdit={canEdit}
      canManageRoles={canManageRoles}
      availableRoles={roles}
      memberRosters={memberRosters}
      assignableRosters={assignableRosters}
      memberGroups={memberGroups}
      assignableGroups={assignableGroups}
      canManageRosters={canManageRosters}
      canManageGroups={canManageGroups}
      canRemoveMember={canRemoveMember}
      activityStats={activityStats}
      achievements={activityStats.achievements}
      isOwnProfile={isOwnProfile}
      activityLogs={activityLogs}
      activityLogsError={activityLogsError}
      season={season}
      onSeasonChange={handleSeasonChange}
      isActivityPending={isPending}
      activityTypes={activityTypes}
      rating={rating}
      teamMemberId={memberIdRaw}
      onRefresh={handleRefresh}
      onSave={handleSave}
      variableSymbolConflict={vsConflict}
      onSuggestVariableSymbol={handleSuggestVariableSymbol}
      onAssignRole={handleAssignRole}
      onUnassignRole={handleUnassignRole}
      onAddToRoster={handleAddToRoster}
      onRemoveFromRoster={handleRemoveFromRoster}
      onAddToGroup={handleAddToGroup}
      onRemoveFromGroup={handleRemoveFromGroup}
      onDeactivate={handleDeactivate}
      onReactivate={handleReactivate}
      onCreateLog={handleCreateLog}
      onUpdateLog={handleUpdateLog}
      onDeleteLog={handleDeleteLog}
    />
  );
}
