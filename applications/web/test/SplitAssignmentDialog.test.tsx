import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('~/lib/translations.js', () => ({
  tr: (key: string) => key,
  setTranslationOverrides: vi.fn(),
}));

const { SplitAssignmentDialog, parseSplitRows } = await import(
  '~/components/organisms/SplitAssignmentDialog.js'
);

describe('parseSplitRows', () => {
  it('parses rows that sum to the amount', () => {
    const result = parseSplitRows(
      [
        { amount: '4.00', date: '2027-01-10' },
        { amount: '6.00', date: '2027-02-10' },
      ],
      1000,
      'CZK',
    );
    expect(typeof result).not.toBe('string');
    expect((result as ReadonlyArray<{ amountMinor: number }>).map((i) => i.amountMinor)).toEqual([
      400, 600,
    ]);
  });

  it('flags a missing date, a single row, and a wrong sum', () => {
    expect(parseSplitRows([{ amount: '10', date: '2027-01-10' }], 1000, 'CZK')).toBe('incomplete');
    expect(
      parseSplitRows(
        [
          { amount: '5', date: '' },
          { amount: '5', date: '2027-01-10' },
        ],
        1000,
        'CZK',
      ),
    ).toBe('incomplete');
    expect(
      parseSplitRows(
        [
          { amount: '4', date: '2027-01-10' },
          { amount: '5', date: '2027-02-10' },
        ],
        1000,
        'CZK',
      ),
    ).toBe('sumMismatch');
  });
});

describe('SplitAssignmentDialog', () => {
  it('starts as two halves and saves once both dates are set', () => {
    const onSubmit = vi.fn();
    render(
      <SplitAssignmentDialog
        feeName='Season'
        dueMinor={1001}
        currency='CZK'
        initial={[]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );
    const save = screen.getByRole('button', { name: 'split_dialog_submit' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    const dates = screen.getAllByLabelText('split_dialog_dueDate');
    fireEvent.change(dates[0], { target: { value: '2027-01-10' } });
    fireEvent.change(dates[1], { target: { value: '2027-02-10' } });
    fireEvent.click(save);

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0][0].map((i: { amountMinor: number }) => i.amountMinor)).toEqual([
      500, 501,
    ]);
  });
});
