import { type DateTime, Option } from 'effect';
import {
  ListToolbar,
  listHeaderClass,
  listScrollClass,
} from '~/components/molecules/ListToolbar.js';
import { Button } from '~/components/ui/button';
import { formatLocalDate } from '~/lib/datetime.js';
import { formatMoney } from '~/lib/finance/formatMoney.js';
import { tr } from '~/lib/translations.js';
import { useListFilter } from '~/lib/useListFilter.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type FeeView = {
  feeId: string;
  teamId: string;
  name: string;
  description: Option.Option<string>;
  amountMinor: number;
  currency: string;
  dueAt: Option.Option<DateTime.Utc>;
  targetScope: string;
  archivedAt: Option.Option<unknown>;
  assignmentCount: number;
  paidCount: number;
  pendingCount: number;
  overdueCount: number;
};

interface FeeManagementPageProps {
  fees: ReadonlyArray<FeeView>;
  canManageFees: boolean;
  onCreateFee?: () => void;
  onImportFees?: () => void;
  onEditFee?: (fee: FeeView) => void;
  onArchiveFee?: (feeId: string) => void;
  onAssignMembers?: (fee: FeeView) => void;
}

// ---------------------------------------------------------------------------
// Toolbar config — module scope: `useListFilter` memoises on these.
// ---------------------------------------------------------------------------

// `paidCount` already counts waived assignments as settled. A fee with no assignments yet is
// not settled — it still needs members, so it stays in the default view.
const isUnpaid = (f: FeeView) => f.assignmentCount === 0 || f.paidCount < f.assignmentCount;

const FEE_FILTERS = [
  { value: 'unpaid', labelKey: 'fee_management_filterUnpaid', predicate: isUnpaid },
  { value: 'all', labelKey: 'list_filter_all', predicate: () => true },
] as const;

const feeSearchFields = (f: FeeView) => [f.name];

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function FeeManagementPage({
  fees,
  canManageFees,
  onCreateFee,
  onImportFees,
  onEditFee,
  onArchiveFee,
  onAssignMembers,
}: FeeManagementPageProps) {
  // Filter out archived fees
  const activeFees = fees.filter((f) => Option.isNone(f.archivedAt));
  const list = useListFilter(activeFees, { searchOf: feeSearchFields, filters: FEE_FILTERS });

  if (activeFees.length === 0) {
    return (
      <div className='flex flex-col items-center justify-center gap-4 py-16 text-center'>
        <h1 className='text-2xl font-bold'>{tr('fee_management_title')}</h1>
        <p className='text-muted-foreground'>{tr('fee_management_empty')}</p>
        {canManageFees && (
          <div className='flex gap-2'>
            <Button type='button' variant='outline' onClick={onImportFees}>
              {tr('fee_import_button')}
            </Button>
            <Button type='button' onClick={onCreateFee}>
              {tr('fee_management_createFee')}
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className='mb-4 flex flex-wrap items-center justify-between gap-2'>
        <h1 className='text-2xl font-bold'>{tr('fee_management_title')}</h1>
        {canManageFees && (
          <div className='flex gap-2'>
            <Button type='button' variant='outline' onClick={onImportFees}>
              {tr('fee_import_button')}
            </Button>
            <Button type='button' onClick={onCreateFee}>
              {tr('fee_management_createFee')}
            </Button>
          </div>
        )}
      </div>

      <ListToolbar
        className='mb-4'
        search={list.search}
        onSearchChange={list.setSearch}
        searchPlaceholderKey='fee_management_searchPlaceholder'
        filters={FEE_FILTERS}
        filter={list.filter}
        onFilterChange={list.setFilter}
      />

      {list.filtered.length === 0 ? (
        <p className='text-muted-foreground'>{tr('list_noMatches')}</p>
      ) : (
        <div className={listScrollClass}>
          <table className='w-full text-sm'>
            <thead className={listHeaderClass}>
              <tr className='border-b'>
                <th className='py-2 px-3 text-left font-medium'>{tr('fee_management_colName')}</th>
                <th className='py-2 px-3 text-right font-medium'>
                  {tr('fee_management_colAmount')}
                </th>
                <th className='py-2 px-3 text-left font-medium'>{tr('fee_management_colDue')}</th>
                <th className='py-2 px-3 text-left font-medium'>
                  {tr('fee_management_colProgress')}
                </th>
                {canManageFees && (
                  <th className='py-2 px-3 text-left font-medium'>
                    {tr('fee_management_actions')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {list.filtered.map((fee) => {
                const dueLabel = Option.isSome(fee.dueAt) ? formatLocalDate(fee.dueAt.value) : '—';

                return (
                  <tr key={fee.feeId} className='border-b hover:bg-muted/50'>
                    <td className='py-3 px-3 font-medium'>{fee.name}</td>
                    <td className='py-3 px-3 text-right tabular-nums'>
                      {formatMoney(fee.amountMinor, fee.currency, 'en')}
                    </td>
                    <td className='py-3 px-3 text-muted-foreground'>{dueLabel}</td>
                    <td className='py-3 px-3'>
                      {fee.paidCount} / {fee.assignmentCount}
                    </td>
                    {canManageFees && (
                      <td className='py-3 px-3'>
                        <div className='flex gap-2 items-center'>
                          {fee.targetScope === 'all_members' ? (
                            <span className='text-xs text-muted-foreground px-2 py-0.5 rounded-full border'>
                              {tr('fee_management_autoAssigned')}
                            </span>
                          ) : (
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              onClick={() => onAssignMembers?.(fee)}
                            >
                              {tr('fee_management_assignMembers')}
                            </Button>
                          )}
                          <Button
                            type='button'
                            size='sm'
                            variant='outline'
                            onClick={() => onEditFee?.(fee)}
                          >
                            {tr('fee_management_editFee')}
                          </Button>
                          <Button
                            type='button'
                            size='sm'
                            variant='outline'
                            onClick={() => onArchiveFee?.(fee.feeId)}
                          >
                            {tr('fee_management_archiveFee')}
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
