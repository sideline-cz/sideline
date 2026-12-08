import type { DateTime } from 'effect';
import React from 'react';
import { Button } from '~/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { dateOnlyToUtcNoon, formatUtcDate } from '~/lib/datetime.js';
import { formatMoney } from '~/lib/finance/formatMoney.js';
import { parseAmount } from '~/lib/finance/parseAmount.js';
import { tr } from '~/lib/translations.js';

export type SplitInstallment = { amountMinor: number; dueAt: DateTime.Utc };

type Row = { amount: string; date: string };

// All supported currencies have 2 decimals (see parseAmount's MINOR_UNITS).
const toMajor = (minor: number) => (minor / 100).toFixed(2);

const defaultRows = (dueMinor: number): ReadonlyArray<Row> => {
  const first = Math.floor(dueMinor / 2);
  return [
    { amount: toMajor(first), date: '' },
    { amount: toMajor(dueMinor - first), date: '' },
  ];
};

/** Parses the rows, or returns why they cannot be saved. Mirrors the server's isValidSplit. */
export const parseSplitRows = (
  rows: ReadonlyArray<Row>,
  dueMinor: number,
  currency: string,
): ReadonlyArray<SplitInstallment> | 'incomplete' | 'sumMismatch' => {
  if (rows.length < 2 || rows.some((r) => r.date === '')) return 'incomplete';
  const parsed: Array<SplitInstallment> = [];
  for (const r of rows) {
    try {
      parsed.push({
        amountMinor: parseAmount(r.amount, currency),
        dueAt: dateOnlyToUtcNoon(r.date),
      });
    } catch {
      return 'incomplete';
    }
  }
  const sum = parsed.reduce((s, i) => s + i.amountMinor, 0);
  return sum === dueMinor ? parsed : 'sumMismatch';
};

interface SplitAssignmentDialogProps {
  memberName?: string;
  feeName: string;
  dueMinor: number;
  currency: string;
  /** The current split; empty when the assignment is not split yet. */
  initial: ReadonlyArray<SplitInstallment>;
  onSubmit: (installments: ReadonlyArray<SplitInstallment>) => void;
  onCancel: () => void;
}

export function SplitAssignmentDialog({
  memberName,
  feeName,
  dueMinor,
  currency,
  initial,
  onSubmit,
  onCancel,
}: SplitAssignmentDialogProps) {
  const [rows, setRows] = React.useState<ReadonlyArray<Row>>(() =>
    initial.length > 0
      ? initial.map((i) => ({ amount: toMajor(i.amountMinor), date: formatUtcDate(i.dueAt) }))
      : defaultRows(dueMinor),
  );
  const result = parseSplitRows(rows, dueMinor, currency);

  const setRow = (index: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const title = [tr('split_dialog_title'), memberName, feeName].filter(Boolean).join(' — ');

  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) onCancel();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {tr('split_dialog_description', { total: formatMoney(dueMinor, currency, 'en') })}
          </DialogDescription>
        </DialogHeader>
        <form
          className='flex flex-col gap-3'
          onSubmit={(e) => {
            e.preventDefault();
            if (typeof result !== 'string') onSubmit(result);
          }}
        >
          {rows.map((row, i) => (
            // Rows have no identity beyond their position; the list only grows/shrinks at the end.
            // biome-ignore lint/suspicious/noArrayIndexKey: positional rows
            <div key={i} className='flex items-center gap-2'>
              <Input
                type='number'
                step='0.01'
                min='0.01'
                aria-label={tr('split_dialog_amount', { n: i + 1 })}
                value={row.amount}
                onChange={(e) => setRow(i, { amount: e.target.value })}
                className='w-32'
              />
              <Input
                type='date'
                aria-label={tr('split_dialog_dueDate', { n: i + 1 })}
                value={row.date}
                onChange={(e) => setRow(i, { date: e.target.value })}
              />
              {rows.length > 2 && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  aria-label={tr('split_dialog_removeRow', { n: i + 1 })}
                  onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                >
                  ×
                </Button>
              )}
            </div>
          ))}
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='self-start'
            onClick={() => setRows((prev) => [...prev, { amount: '', date: '' }])}
          >
            {tr('split_dialog_addRow')}
          </Button>
          {result === 'sumMismatch' && (
            <p className='text-sm text-destructive'>
              {tr('split_dialog_sumMismatch', { total: formatMoney(dueMinor, currency, 'en') })}
            </p>
          )}
          <DialogFooter className='gap-2'>
            {initial.length > 0 && (
              <Button type='button' variant='outline' onClick={() => onSubmit([])}>
                {tr('split_dialog_removeSplit')}
              </Button>
            )}
            <Button type='button' variant='outline' onClick={onCancel}>
              {tr('split_dialog_cancel')}
            </Button>
            <Button type='submit' disabled={typeof result === 'string'}>
              {tr('split_dialog_submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
