import type { DateTime } from 'effect';
import { formatMoney } from '~/lib/finance/formatMoney.js';
import { tr } from '~/lib/translations.js';

export type SeasonFinanceRow = {
  seasonStartsAt: DateTime.Utc;
  currency: string;
  paidMinor: number;
  outstandingMinor: number;
  waivedMinor: number;
  expensesMinor: number;
};

// Fee bar segments, bottom to top, then the expense bar beside it.
const SERIES = [
  { key: 'paidMinor', labelKey: 'finance_seasonChart_paid', className: 'fill-emerald-500' },
  {
    key: 'outstandingMinor',
    labelKey: 'finance_seasonChart_outstanding',
    className: 'fill-amber-400',
  },
  { key: 'waivedMinor', labelKey: 'finance_seasonChart_waived', className: 'fill-slate-400' },
  { key: 'expensesMinor', labelKey: 'finance_seasonChart_expenses', className: 'fill-rose-500' },
] as const;

const seasonLabel = (d: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    d.epochMilliseconds,
  );

const H = 160;
const BAR = 18;
const GAP = 4;
const GROUP = BAR * 2 + GAP + 28;

function CurrencyChart({
  currency,
  rows,
}: {
  currency: string;
  rows: ReadonlyArray<SeasonFinanceRow>;
}) {
  const max = Math.max(
    1,
    ...rows.map((r) => Math.max(r.paidMinor + r.outstandingMinor + r.waivedMinor, r.expensesMinor)),
  );
  const scale = (v: number) => (v / max) * H;
  const width = rows.length * GROUP;

  return (
    <figure className='flex flex-col gap-2'>
      <figcaption className='text-sm font-medium'>
        {tr('finance_seasonChart_title', { currency })}
      </figcaption>
      <div className='overflow-x-auto'>
        <svg
          role='img'
          aria-label={tr('finance_seasonChart_title', { currency })}
          width={width}
          height={H + 20}
          viewBox={`0 0 ${width} ${H + 20}`}
        >
          {rows.map((r, i) => {
            const x = i * GROUP + 14;
            let y = H;
            return (
              <g key={r.seasonStartsAt.epochMilliseconds}>
                {SERIES.slice(0, 3).map((s) => {
                  const h = scale(r[s.key]);
                  y -= h;
                  return (
                    <rect key={s.key} x={x} y={y} width={BAR} height={h} className={s.className}>
                      <title>{`${tr(s.labelKey)}: ${formatMoney(r[s.key], currency, 'en')}`}</title>
                    </rect>
                  );
                })}
                <rect
                  x={x + BAR + GAP}
                  y={H - scale(r.expensesMinor)}
                  width={BAR}
                  height={scale(r.expensesMinor)}
                  className={SERIES[3].className}
                >
                  <title>
                    {`${tr(SERIES[3].labelKey)}: ${formatMoney(r.expensesMinor, currency, 'en')}`}
                  </title>
                </rect>
                <text
                  x={x + BAR + GAP / 2}
                  y={H + 14}
                  textAnchor='middle'
                  className='fill-muted-foreground text-[10px]'
                >
                  {seasonLabel(r.seasonStartsAt)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}

/** One chart per currency (amounts in different currencies are never added together). */
export function SeasonFinanceChart({ rows }: { rows: ReadonlyArray<SeasonFinanceRow> }) {
  if (rows.length === 0) return null;
  const currencies = [...new Set(rows.map((r) => r.currency))];
  return (
    <div className='flex flex-col gap-4 rounded-lg border p-4'>
      {currencies.map((c) => (
        <CurrencyChart key={c} currency={c} rows={rows.filter((r) => r.currency === c)} />
      ))}
      <ul className='flex flex-wrap gap-4 text-xs text-muted-foreground'>
        {SERIES.map((s) => (
          <li key={s.key} className='flex items-center gap-1'>
            <svg width='10' height='10' aria-hidden='true'>
              <rect width='10' height='10' className={s.className} />
            </svg>
            {tr(s.labelKey)}
          </li>
        ))}
      </ul>
    </div>
  );
}
