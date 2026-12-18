import { useMemo, useState } from 'react';
import { BASE_CURRENCY, coverageText, flows, groupSum, inPeriod, MARKET_RATE, periodKey, saleGains, unavailable, yearlyReturn, type Grain } from '../domain/calc';
import { abs, neg, pct, sub, sum } from '../domain/decimal';
import type { Metric } from '../domain/types';
import { CATEGORY_LABEL } from '../domain/classify';
import type { Txn } from '../domain/types';
import { useApp } from '../store/AppContext';
import { Banner, Card, ColumnPicker, DataTable, decNum, Dialog, KeyValues, MoneyCell, Seg, Stat, type Col } from '../ui/components';
import { ChartCard, PeriodBars, RankBars } from '../ui/charts';
import { DASH, useFmt, useLabel } from '../ui/format';
import { usePeriod } from '../ui/period';

const DEFAULT_COLS = ['date', 'category', 'symbol', 'action', 'quantity', 'price', 'fees', 'amount'];
const UNRESOLVED = new Set(['transfer', 'corporate_action', 'unknown']);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
// Rolling windows ending today; these ignore the page filters so the numbers stay fixed.
const PROFIT_WINDOWS: [string, () => string | null][] = [
  ['Past 7 days', () => daysAgo(7)], ['Past 30 days', () => daysAgo(30)], ['Year to date', () => `${daysAgo(0).slice(0, 4)}-01-01`],
  ['Past 12 months', () => daysAgo(365)], ['All imported history', () => null],
];

/** Estimated sale profit since `start` (null = everything), noting sales whose cost is unknown. */
export function profitSince(sales: ReturnType<typeof saleGains>, start: string | null): Metric {
  const after = (d: string | null) => !start || (!!d && d >= start);
  const gains = sales.gains.filter((g) => after(g.txn.date));
  const missing = sales.unknown.filter((t) => after(t.date)).length;
  const note = missing ? `${missing} sale(s) left out, no cost known` : undefined;
  return gains.length ? { value: sum(gains.map((g) => g.gain)), source: 'calculated', coverage: `${gains.length} sale(s)`, limitation: note } : unavailable(note ?? 'No sales in this window');
}

/** "12 days", "5 months" or "2.3 years" between two YYYY-MM-DD dates. */
export function spanText(from: string, to: string) {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  if (days < 60) return `${days} day${days === 1 ? '' : 's'}`;
  if (days < 730) return `${Math.round(days / 30.44)} months`;
  return `${(days / 365.25).toFixed(1)} years`;
}

const FLOW_SERIES = [{ key: 'in', name: 'Credited', color: 'var(--pos-bar)' }, { key: 'out', name: 'Debited', color: 'var(--neg-bar)' }];

/** Credited (positive Amount) and debited (negative Amount, shown positive) per period. Settled base-currency rows only. */
export function flowByPeriod(txns: Txn[], grain: Grain) {
  const dated = txns.filter((t) => t.date && t.amount !== null);
  const add = (side: 'in' | 'out', sign: 1 | -1) => groupSum(dated.filter((t) => Math.sign(Number(t.amount)) === sign), (t) => periodKey(t.date!, grain), (t) => (sign < 0 ? neg(t.amount) : t.amount)).map((g) => [g.key, side, Number(g.total)] as const);
  const out = new Map<string, Record<string, string | number>>();
  for (const [period, side, v] of [...add('in', 1), ...add('out', -1)]) out.set(period, { ...(out.get(period) ?? { period }), [side]: v });
  return [...out.values()].sort((a, b) => String(a.period).localeCompare(String(b.period)));
}

export function Activity() {
  const { data, coverage, prefs, setPref } = useApp();
  const f = useFmt();
  const l = useLabel();
  const period = usePeriod();
  const [q, setQ] = useState('');
  const [symbol, setSymbol] = useState('all');
  const [cat, setCat] = useState('all');
  const [open, setOpen] = useState<Txn | null>(null);
  const [grain, setGrain] = useState<Grain>('month');
  const [day, setDay] = useState<string | null>(null);

  const cols: Col<Txn>[] = useMemo(() => [
    { id: 'date', label: l.explained ? 'Run date' : 'Date', value: (t) => t.date, render: (t) => (t.pending ? <span className="badge">Pending</span> : f.date(t.date)) },
    { id: 'settlement', label: 'Settlement', value: (t) => t.settlementDate, render: (t) => f.date(t.settlementDate) },
    { id: 'category', label: 'Type', value: (t) => CATEGORY_LABEL[t.category], render: (t) => <span className={UNRESOLVED.has(t.category) ? 'badge warn' : ''}>{CATEGORY_LABEL[t.category]}</span> },
    { id: 'symbol', label: 'Symbol', value: (t) => t.symbol, render: (t) => (t.symbol ? <a href={`#/holdings/${encodeURIComponent(t.symbol)}`}>{t.symbol}</a> : DASH) },
    { id: 'action', label: 'Action', value: (t) => t.action, render: (t) => <button type="button" className="linkish clip" title="Show original fields" onClick={() => setOpen(t)}>{f.raw('action', t.action)}</button> },
    { id: 'quantity', label: 'Qty', num: true, value: (t) => decNum(t.quantity), render: (t) => f.qty(t.quantity) },
    { id: 'price', label: 'Price', num: true, value: (t) => decNum(t.price), render: (t) => <MoneyCell v={t.price} /> },
    { id: 'commission', label: 'Commission', num: true, value: (t) => decNum(t.commission), render: (t) => <MoneyCell v={t.commission} /> },
    { id: 'fees', label: 'Fees', num: true, value: (t) => decNum(t.fees), render: (t) => <MoneyCell v={t.fees} /> },
    { id: 'interest', label: 'Accrued interest', num: true, value: (t) => decNum(t.accruedInterest), render: (t) => <MoneyCell v={t.accruedInterest} /> },
    { id: 'amount', label: 'Amount', num: true, value: (t) => decNum(t.amount), render: (t) => <MoneyCell v={t.amount} signed /> },
    { id: 'balance', label: 'Cash balance', num: true, value: (t) => decNum(t.cashBalance), render: (t) => <MoneyCell v={t.cashBalance} /> },
    { id: 'description', label: 'Description', value: (t) => t.description, render: (t) => <span className="clip">{t.description ?? DASH}</span> },
  ], [f, l.explained]);

  const symbols = useMemo(() => [...new Set(data.transactions.map((t) => t.symbol).filter((s): s is string => !!s))].sort(), [data.transactions]);
  const cats = useMemo(() => [...new Set(data.transactions.map((t) => t.category))].sort(), [data.transactions]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const bounded = period.start || period.end;
    return data.transactions.filter((t) =>
      (!bounded || inPeriod(t.date, period.start, period.end) || (t.pending && !t.date))
      && (symbol === 'all' || t.symbol === symbol)
      && (cat === 'all' || (cat === 'unresolved' ? UNRESOLVED.has(t.category) : cat === 'pending' ? t.pending : t.category === cat))
      && (!s || `${t.action} ${t.description ?? ''} ${t.symbol ?? ''}`.toLowerCase().includes(s)));
  }, [data.transactions, q, symbol, cat, period.start, period.end]);
  // Charts follow the filters; pending and other-currency rows stay out, as in the totals above.
  const charted = useMemo(() => rows.filter((t) => !t.pending && t.currency === BASE_CURRENCY), [rows]);
  const byPeriod = useMemo(() => flowByPeriod(charted, grain), [charted, grain]);
  const byType = useMemo(() => groupSum(charted, (t) => CATEGORY_LABEL[t.category], (t) => t.amount).sort((a, b) => Number(b.total) - Number(a.total)), [charted]);
  const sales = useMemo(() => saleGains(data), [data]);
  const market = useMemo(() => {
    const g = sales.gains.filter((x) => x.marketGain !== null);
    const yours = sum(g.map((x) => x.gain)), theirs = sum(g.map((x) => x.marketGain));
    const rate = yearlyReturn(g);
    const days = g.length ? Math.max(...g.map((x) => Date.parse(x.txn.date!))) - Math.min(...g.flatMap((x) => x.lots!.map((l) => Date.parse(l.date)))) : 0;
    const cost = sum(g.flatMap((x) => x.lots!.map((l) => l.cost)));
    const since = g.length ? g.flatMap((x) => x.lots!.map((l) => l.date)).sort()[0] : null;
    return { total: pct(yours, cost), since, rate, short: days < 365 * 86400000, count: g.length, left: sales.gains.length - g.length + sales.unknown.length, yours, theirs, beat: yours === null || theirs === null ? null : sub(yours, theirs) };
  }, [sales]);
  const profit = useMemo(() => {
    const ids = new Set(charted.map((t) => t.id));
    const gains = sales.gains.filter((g) => ids.has(g.txn.id));
    return {
      gains, unknown: sales.unknown.filter((t) => ids.has(t.id)).length,
      byDay: groupSum(gains, (g) => g.txn.date!, (g) => g.gain).sort((a, b) => a.key.localeCompare(b.key)).map((d) => ({ period: d.key, gain: Number(d.total), exact: d.total, count: d.count })),
    };
  }, [sales, charted]);
  const flow = useMemo(() => flows(data.transactions, coverage, period.start, period.end), [data.transactions, coverage, period.start, period.end]);

  if (data.transactions.length === 0) return <Card title="Activity"><p className="muted">Import an activity/history CSV to see transactions.</p></Card>;
  const visible = (prefs.activityCols ?? DEFAULT_COLS).filter((id) => cols.some((c) => c.id === id));
  const unresolved = rows.filter((t) => UNRESOLVED.has(t.category)).length;
  return (
    <div className="page">
      <div className="page-head"><h1>Activity</h1></div>
      <p className="muted">Coverage of imported activity: <strong>{coverageText(coverage)}</strong>. Anything outside that is unknown to FolioFish, so totals here are “recorded”, not lifetime.</p>
      {coverage.length > 1 && <Banner tone="warn">There are gaps between your imported periods. Totals do not include those gaps.</Banner>}
      <div className="stats">
        <Stat k="deposits" m={flow.deposits} />
        <Stat k="withdrawals" m={flow.withdrawals} />
        <Stat k="netExternal" m={flow.netExternal} signed />
        <Stat k="purchases" m={flow.purchases} />
        <Stat k="saleProceeds" m={flow.saleProceeds} />
        <Stat k="reinvested" m={flow.reinvested} />
      </div>
      {(flow.excludedCount > 0 || flow.pendingCount > 0 || flow.otherCurrencyCount > 0) && (
        <Banner>
          {flow.excludedCount > 0 && <>{flow.excludedCount} transfer, corporate action or unknown record(s) are kept and shown, and left out of these totals because their effect cannot be interpreted. </>}
          {flow.pendingCount > 0 && <>{flow.pendingCount} pending record(s) are left out until they settle. </>}
          {flow.otherCurrencyCount > 0 && <>{flow.otherCurrencyCount} non-USD record(s) are left out; currencies are never combined.</>}
        </Banner>
      )}
      <div className="filters">
        {period.control}
        <input type="search" placeholder="Search actions and descriptions" aria-label="Search transactions" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Filter by symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
          <option value="all">All symbols</option>
          {symbols.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Filter by type" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="all">All types</option>
          <option value="unresolved">Unresolved only</option>
          <option value="pending">Pending only</option>
          {cats.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
        <ColumnPicker all={cols} visible={visible} onChange={(v) => setPref('activityCols', v)} onReset={() => setPref('activityCols', null)} />
        <span className="muted small">{rows.length} of {data.transactions.length}{unresolved ? `, ${unresolved} unresolved` : ''}</span>
      </div>
      <h2 className="group">Profit from selling (estimated)</h2>
      <div className="stats">
        {PROFIT_WINDOWS.map(([label, start]) => <Stat key={label} k="saleProfit" label={label} m={profitSince(sales, start())} signed delta />)}
      </div>
      <h2 className="group">Your sales versus the market ({Number(MARKET_RATE) * 100}% a year, assumed)</h2>
      <div className="stats">
        <Stat k="vsYours" label="Your profit from these sales" m={market.yours === null ? unavailable('No sales with imported buy dates') : { value: market.yours, source: 'calculated', coverage: `${market.count} sale(s)` }} signed delta />
        <Stat k="vsMarket" label={`Same money at ${Number(MARKET_RATE) * 100}% a year, sold today`} m={market.theirs === null ? unavailable('No sales with imported buy dates') : { value: market.theirs, source: 'calculated' }} signed delta />
        <Stat k="vsTotal" label="Total return on these sales" m={market.total === null || !market.since ? unavailable('Needs sales with imported buy dates') : { value: market.total, source: 'calculated', coverage: `Over ${spanText(market.since, daysAgo(0))} of investing, since ${f.date(market.since)}` }} pct signed delta />
        <Stat k="vsRate" label="Your average yearly return on these sales" m={market.rate === null ? unavailable('Needs sales with imported buy dates') : { value: market.rate, source: 'calculated', coverage: `Market assumed: ${Number(MARKET_RATE) * 100}% a year` }} pct signed delta />
        <Stat k="vsBeat" label="Ahead (+) or behind (−) the market" m={market.beat === null ? unavailable('No sales with imported buy dates') : { value: market.beat, source: 'calculated' }} signed delta />
      </div>
      <p className="muted small">
        For each sale, the money you paid for those shares is imagined going into a market earning {Number(MARKET_RATE) * 100}% a year on the day you bought them, and sold today.
        Shares you still hold are not included. The yearly return weighs each dollar by how long it was invested, from each buy date to the sale.
        {market.short && market.rate !== null && <> These sales span less than a year, so the yearly figure scales a short result up to a full year and can look extreme.</>}{market.left > 0 && <> {market.left} sale(s) are left out because their buy dates are not in your imported activity.</>}
      </p>
      <ChartCard
        id="act-sale-profit" title="Profit from selling, by day" coverage={`${profit.gains.length} sale(s) matching the filters${profit.unknown ? `; ${profit.unknown} left out, no cost known` : ''}`}
        note="Click a bar to see that day's sales. Estimated: sale amount minus shares sold × average cost per share. Average cost comes from your imported buys, or else from the Average Cost Basis in your last positions import before the sale. Your broker may match specific lots instead, so its tax figures can differ."
        table={<DataTable caption="Profit from selling, by day" rowKey={(g) => g.txn.id} rows={profit.gains} initialSort="date" cols={[
          { id: 'date', label: 'Date', value: (g) => g.txn.date, render: (g) => f.date(g.txn.date) },
          { id: 'symbol', label: 'Symbol', value: (g) => g.txn.symbol },
          { id: 'amount', label: 'Sale amount', num: true, value: (g) => decNum(g.txn.amount), render: (g) => <MoneyCell v={g.txn.amount} /> },
          { id: 'gain', label: 'Profit', num: true, value: (g) => decNum(g.gain), render: (g) => <MoneyCell v={g.gain} signed /> },
          { id: 'basis', label: 'Cost from', value: (g) => g.basis },
        ]} />}
      >
        {profit.byDay.length ? <PeriodBars name="Profit from selling, by day" rows={profit.byDay} series={[{ key: 'gain', name: 'Profit', color: 'var(--pos-bar)' }]} diverging onPick={setDay} /> : <p className="muted">No sales with a known cost match these filters.</p>}
      </ChartCard>
      <div className="grid2">
        <ChartCard
          id="act-flow-period" title="Credited and debited by period" coverage={`${charted.length} settled record(s) matching the filters`}
          note="From each record's Amount: credits add cash to the account, debits take it out. Trades count too, so this is not contributions."
          table={<DataTable caption="Credited and debited by period" rowKey={(r) => String(r.period)} rows={byPeriod} initialSort="period" cols={[
            { id: 'period', label: 'Period', value: (r) => String(r.period) },
            ...FLOW_SERIES.map((s) => ({ id: s.key, label: s.name, num: true, value: (r: Record<string, string | number>) => (r[s.key] === undefined ? null : Number(r[s.key])), render: (r: Record<string, string | number>) => <MoneyCell v={r[s.key] === undefined ? null : String(r[s.key])} why="None recorded" /> })),
          ]} />}
        >
          <Seg label="Group by" value={grain} onChange={setGrain} options={[{ value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' }]} />
          {byPeriod.length ? <PeriodBars name="Credited and debited by period" rows={byPeriod} series={FLOW_SERIES} /> : <p className="muted">No settled records match these filters.</p>}
        </ChartCard>
        <ChartCard
          id="act-net-type" title="Net amount by type" coverage={`${charted.length} settled record(s) matching the filters`}
          note="Sum of the Amount column per transaction type. Negative means cash left the account."
          table={<DataTable caption="Net amount by type" rowKey={(r) => r.key} rows={byType} initialSort="total" cols={[
            { id: 'key', label: 'Type', value: (r) => r.key },
            { id: 'count', label: 'Records', num: true, value: (r) => r.count },
            { id: 'total', label: 'Net amount', num: true, value: (r) => decNum(r.total), render: (r) => <MoneyCell v={r.total} signed /> },
          ]} />}
        >
          {byType.length ? <RankBars name="Net amount by type" kind="money" diverging rows={byType.map((r) => ({ label: r.key, value: Number(r.total) }))} /> : <p className="muted">No settled records match these filters.</p>}
        </ChartCard>
      </div>
      <DataTable cols={visible.map((id) => cols.find((c) => c.id === id)!)} rows={rows} rowKey={(t) => t.id} caption="Transactions" initialSort="date" empty="No transactions match these filters." />
      <Dialog open={day !== null} title={`Sales on ${f.date(day)}`} onClose={() => setDay(null)}>
        {day && (() => {
          const sold = profit.gains.filter((g) => g.txn.date === day);
          return (
            <>
              <p className="muted small">Estimated profit for the day: <MoneyCell v={profit.byDay.find((d) => d.period === day)?.exact ?? null} signed /></p>
              <DataTable caption={`Sales on ${day}`} rowKey={(g) => g.txn.id} rows={sold} initialSort="gain" cols={[
                { id: 'symbol', label: 'Symbol', value: (g) => g.txn.symbol, render: (g) => <a href={`#/holdings/${encodeURIComponent(g.txn.symbol!)}`}>{g.txn.symbol}</a> },
                { id: 'quantity', label: 'Shares', num: true, value: (g) => decNum(abs(g.txn.quantity)), render: (g) => f.qty(abs(g.txn.quantity)) },
                { id: 'amount', label: 'Sale amount', num: true, value: (g) => decNum(g.txn.amount), render: (g) => <MoneyCell v={g.txn.amount} /> },
                { id: 'gain', label: 'Profit', num: true, value: (g) => decNum(g.gain), render: (g) => <MoneyCell v={g.gain} signed /> },
                { id: 'market', label: `At ${Number(MARKET_RATE) * 100}% a year, sold today`, num: true, value: (g) => decNum(g.marketGain), render: (g) => <MoneyCell v={g.marketGain} signed why="Buy dates not imported" /> },
                { id: 'basis', label: 'Cost from', value: (g) => g.basis },
              ]} />
            </>
          );
        })()}
      </Dialog>
      <Dialog open={open !== null} title="Original fields" onClose={() => setOpen(null)}>
        {open && (
          <>
            <p className="muted small">Classified as <strong>{CATEGORY_LABEL[open.category]}</strong>. Supported by {open.importIds.length} import{open.importIds.length === 1 ? '' : 's'}.</p>
            <KeyValues items={Object.entries(open.raw).filter(([, v]) => v.trim()).map(([k, v]) => [k, f.raw(k, v)])} />
          </>
        )}
      </Dialog>
    </div>
  );
}
