import { fireEvent, render, screen } from '@testing-library/react';
import { Option } from 'effect';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('~/lib/translations.js', () => ({
  tr: (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
  setTranslationOverrides: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href='/'>{children}</a>,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// A native select stands in for the popover picker.
vi.mock('~/components/atoms/SearchableSelect', () => ({
  SearchableSelect: (p: {
    options: ReadonlyArray<{ value: string; label: string }>;
    value: string;
    onValueChange: (v: string) => void;
  }) => (
    <select data-testid='picker' value={p.value} onChange={(e) => p.onValueChange(e.target.value)}>
      <option value='' />
      {p.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

let failReason: string | null = null;
const onRefresh = vi.fn();

vi.mock('~/lib/runtime', async () => {
  const { Effect, Option: O } = await import('effect');
  return {
    ApiClient: {
      asEffect: () =>
        Effect.succeed({
          finance: {
            setMemberPayer: () =>
              failReason === null
                ? Effect.void
                : Effect.fail({ _tag: 'InvalidPayer', reason: failReason }),
          },
        }),
    },
    // Runs the real pipe, so the component's own catchTag maps the error.
    useRun: () => () => (eff: Parameters<typeof Effect.runPromise>[0]) =>
      Effect.runPromise(eff).then(O.some),
  };
});

const { MemberPayerRow } = await import('~/components/organisms/MemberPayerRow.js');

const TEAM_ID = '00000000-0000-0000-0000-000000000001';
const MEMBER_ID = '00000000-0000-0000-0000-000000000002';
const PAYER_ID = '00000000-0000-0000-0000-000000000003';

const renderRow = (canManage: boolean, payer = Option.none<{ memberId: string; name: string }>()) =>
  render(
    <MemberPayerRow
      teamId={TEAM_ID}
      memberId={MEMBER_ID}
      payerGroup={{ payer, paysFor: [] }}
      canManage={canManage}
      candidates={[{ value: PAYER_ID, label: 'Jan' }]}
      onRefresh={onRefresh}
    />,
  );

beforeEach(() => {
  failReason = null;
  onRefresh.mockClear();
});

describe('MemberPayerRow', () => {
  it('read-only (no finance:manage_fees): shows the payer name, no edit buttons', () => {
    renderRow(false, Option.some({ memberId: PAYER_ID, name: 'Jan' }));

    expect(screen.getByText('Jan')).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('InvalidPayer payer_has_payer → names the picked payer in the inline error', async () => {
    failReason = 'payer_has_payer';
    renderRow(true);

    fireEvent.click(screen.getByText('member_finance_paidBy_set'));
    fireEvent.change(screen.getByTestId('picker'), { target: { value: PAYER_ID } });
    fireEvent.click(screen.getByText('member_finance_paidBy_save'));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('member_finance_paidBy_error_payerHasPayer:{"name":"Jan"}');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('save succeeds → refreshes and leaves edit mode', async () => {
    renderRow(true);

    fireEvent.click(screen.getByText('member_finance_paidBy_set'));
    fireEvent.change(screen.getByTestId('picker'), { target: { value: PAYER_ID } });
    fireEvent.click(screen.getByText('member_finance_paidBy_save'));

    await vi.waitFor(() => expect(onRefresh).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('picker')).toBeNull();
  });
});
