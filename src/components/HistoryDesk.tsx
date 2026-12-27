import {useState} from 'react';
import type {HistoryBasket, HistoryLeg, Snapshot} from '../types';
import {ENABLE_KOTAK_UI, isDiscardedClock} from '../types';
import {bps, clockBasketName, closedPnl, exitSession, inrCompact, istTime, marketSessionNow, money, moneySigned, pnlColor, v2BookName} from '../utils';

type Props = {data: Snapshot};

type ExtendedBasket = HistoryBasket & {capital: number};

function EquityChart({points, title}: {points: {day: string; daily: number; cum: number}[]; title: string}) {
  if (points.length < 1) {
    return (
      <div className="chart-box">
        <p className="empty-state">No realized sessions in the selected strategy &amp; date window.</p>
      </div>
    );
  }
  if (points.length === 1) {
    return (
      <div className="chart-box">
        <div className="chart-head">
          <span>{title} (1 session: {points[0].day})</span>
          <strong className={pnlColor(points[0].cum)}>{moneySigned(points[0].cum)}</strong>
        </div>
      </div>
    );
  }

  const W = 760, H = 195, PAD_L = 62, PAD_R = 14, PAD_T = 14, PAD_B = 26;
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  const cums = points.map(p => p.cum);
  const minY = Math.min(0, ...cums);
  const maxY = Math.max(0, ...cums);
  const spanY = Math.max(1, maxY - minY);
  const maxAbsDaily = Math.max(1, ...points.map(p => Math.abs(p.daily)));

  const xAt = (i: number) => PAD_L + (i / (points.length - 1)) * innerW;
  const yAt = (v: number) => PAD_T + (1 - (v - minY) / spanY) * innerH;
  const zeroY = yAt(0);

  const linePts = points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.cum).toFixed(1)}`).join(' ');
  const areaPts = `${xAt(0).toFixed(1)},${zeroY.toFixed(1)} ${linePts} ${xAt(points.length - 1).toFixed(1)},${zeroY.toFixed(1)}`;
  const barW = Math.max(4, Math.min(18, innerW / points.length - 3));
  const lastCum = points[points.length - 1].cum;

  return (
    <div className="chart-box">
      <div className="chart-head">
        <span>{title} · {points.length} sessions ({points[0].day} → {points[points.length - 1].day})</span>
        <strong className={pnlColor(lastCum)}>{moneySigned(lastCum)}</strong>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="equity-svg" role="img" aria-label="Cumulative P&L chart">
        <defs>
          <linearGradient id="eqGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={lastCum >= 0 ? '#10b981' : '#f43f5e'} stopOpacity="0.28" />
            <stop offset="100%" stopColor={lastCum >= 0 ? '#10b981' : '#f43f5e'} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line x1={PAD_L} y1={zeroY} x2={W - PAD_R} y2={zeroY} className="chart-zero" />
        <text x={PAD_L - 6} y={PAD_T + 10} textAnchor="end" className="chart-axis">{inrCompact.format(maxY)}</text>
        <text x={PAD_L - 6} y={zeroY + 4} textAnchor="end" className="chart-axis">₹0</text>
        {minY < 0 && <text x={PAD_L - 6} y={H - PAD_B} textAnchor="end" className="chart-axis">{inrCompact.format(minY)}</text>}

        {points.map((p, i) => {
          const bh = (Math.abs(p.daily) / maxAbsDaily) * (innerH * 0.28);
          const x = xAt(i) - barW / 2;
          const y = p.daily >= 0 ? zeroY - bh : zeroY;
          return (
            <rect
              key={p.day}
              x={x}
              y={y}
              width={barW}
              height={Math.max(1.5, bh)}
              rx="1.5"
              className={p.daily >= 0 ? 'bar-pos' : 'bar-neg'}
            >
              <title>{`${p.day}: Daily ${moneySigned(p.daily)} | Cum ${moneySigned(p.cum)}`}</title>
            </rect>
          );
        })}

        <polygon points={areaPts} fill="url(#eqGrad)" />
        <polyline points={linePts} fill="none" stroke={lastCum >= 0 ? '#10b981' : '#f43f5e'} strokeWidth="2.2" />

        <text x={PAD_L} y={H - 6} className="chart-axis">{points[0].day}</text>
        <text x={W - PAD_R} y={H - 6} textAnchor="end" className="chart-axis">{points[points.length - 1].day}</text>
      </svg>
    </div>
  );
}

function calcMetrics(rows: ExtendedBasket[]) {
  const days = [...new Set(rows.map(b => b.day))].sort();
  let cum = 0;
  let peak = 0;
  let maxDd = 0;
  let maxDailyCap = 0;
  const dailyVals: number[] = [];
  const points: {day: string; daily: number; cum: number}[] = [];

  for (const d of days) {
    const dayRows = rows.filter(b => b.day === d);
    const daily = dayRows.reduce((s, b) => s + b.legs.reduce((p, l) => p + l.pnl, 0), 0);
    const dayCap = dayRows.reduce((s, b) => s + b.capital, 0);
    if (dayCap > maxDailyCap) maxDailyCap = dayCap;
    dailyVals.push(daily);
    cum += daily;
    if (cum > peak) peak = cum;
    const dd = cum - peak;
    if (dd < maxDd) maxDd = dd;
    points.push({day: d, daily, cum});
  }

  const n = dailyVals.length;
  const mean = n ? dailyVals.reduce((a, b) => a + b, 0) / n : 0;
  const variance = n > 1 ? dailyVals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0;
  const std = Math.sqrt(variance);
  const sharpe = n > 1 && std > 1e-6 ? (mean / std) * Math.sqrt(245) : null;

  const greenDays = dailyVals.filter(v => v > 0).length;
  const winDayPct = n ? (greenDays / n) * 100 : null;

  const allLegs = rows.flatMap(b => b.legs);
  const winLegs = allLegs.filter(l => l.pnl > 0).length;
  const winLegPct = allLegs.length ? (winLegs / allLegs.length) * 100 : null;

  const retPct = maxDailyCap > 0 ? (cum / maxDailyCap) * 100 : null;
  const ddPct = maxDailyCap > 0 ? (maxDd / maxDailyCap) * 100 : null;

  const bestDay = points.length ? points.reduce((a, b) => (b.daily > a.daily ? b : a)) : null;
  const worstDay = points.length ? points.reduce((a, b) => (b.daily < a.daily ? b : a)) : null;

  return {
    points,
    nDays: n,
    nLegs: allLegs.length,
    cum,
    maxDd,
    ddPct,
    maxDailyCap,
    retPct,
    sharpe,
    greenDays,
    winDayPct,
    winLegs,
    winLegPct,
    bestDay,
    worstDay,
  };
}

export function HistoryDesk({data}: Props) {
  const market = marketSessionNow();
  const [session, setSession] = useState('');
  const [broker, setBroker] = useState('zerodha');
  const [book, setBook] = useState(false);
  const [strategyFilter, setStrategyFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [uptoDate, setUptoDate] = useState('');
  const [capital, setCapital] = useState(() => {
    try { return localStorage.getItem('v2-paper-capital') || '200000'; }
    catch { return '200000'; }
  });

  const capitalValue = Number(capital);
  const validCapital = Number.isFinite(capitalValue) && capitalValue > 0;
  const history = new Map<string, ExtendedBasket>();
  const groups = ['V2', 'V1', 'Opening'] as const;

  function addLeg(group: HistoryBasket['group'], id: string, name: string, leg: HistoryLeg, cap: number) {
    const day = exitSession(leg.exitAt);
    const key = `${day}:${group}:${id}`;
    if (!history.has(key)) history.set(key, {day, key, name, group, legs: [], capital: cap});
    history.get(key)!.legs.push(leg);
  }

  const opening = broker === 'kotak'
    ? (book ? data.kotak_book_baskets : data.kotak_baskets)
    : (book ? data.book_baskets : data.baskets);

  for (const b of opening ?? []) {
    for (const t of b.trades) {
      if (t.exit_at && t.net !== null && t.entry !== null && t.exit !== null) {
        addLeg('Opening', String(b.id), `${b.category} · K=${b.k}`, {symbol: t.symbol, side: t.side, exitAt: t.exit_at, pnl: t.net}, b.margin || 100000);
      }
    }
  }
  for (const b of data.multiclock ?? []) {
    if (isDiscardedClock(b.clock_tag, b.name)) continue;
    const estCap = b.trades.reduce((s, t) => s + (t.entry_price ? t.entry_price * t.qty : 0), 0) || 100000;
    for (const t of b.trades) {
      const pnl = closedPnl(t);
      if (t.exit_at && pnl !== null) {
        addLeg('V1', String(b.id), clockBasketName(b.name), {symbol: t.symbol, side: t.side, exitAt: t.exit_at, pnl}, estCap);
      }
    }
  }
  for (const engine of data.v2 ?? []) {
    if (engine.engine === 'wolfpack') continue;
    for (const b of engine.baskets) {
      for (const t of b.trades) {
        const ret = book ? t.l5_net_bp : t.net_bp;
        if (validCapital && t.exit_ts && t.entry !== null && t.exit !== null && ret !== null) {
          const bp = ret * t.weight;
          addLeg('V2', `${engine.engine}:${b.id}`, v2BookName(b.book), {
            symbol: t.symbol, side: t.side, exitAt: t.exit_ts, bp, pnl: (bp * capitalValue) / 10000,
          }, capitalValue);
        }
      }
    }
  }

  const allBaskets = [...history.values()];
  const allDatesAsc = [...new Set(allBaskets.map(b => b.day))].sort();
  const stratOptions = [...new Set(allBaskets.map(b => `${b.group}::${b.name}`))].sort();

  // Apply Date Range (From -> Up To) & Strategy Filter
  const dateFiltered = allBaskets.filter(b =>
    (!fromDate || b.day >= fromDate) && (!uptoDate || b.day <= uptoDate)
  );
  const filteredBaskets = dateFiltered.filter(b => {
    if (strategyFilter === 'ALL') return true;
    if (strategyFilter === 'GROUP:V2') return b.group === 'V2';
    if (strategyFilter === 'GROUP:V1') return b.group === 'V1';
    if (strategyFilter === 'GROUP:Opening') return b.group === 'Opening';
    return `${b.group}::${b.name}` === strategyFilter;
  });

  const metrics = calcMetrics(filteredBaskets);

  // Per-strategy leaderboard (within the selected date range!)
  const stratKeysInRange = [...new Set(dateFiltered.map(b => `${b.group}::${b.name}`))];
  const leaderboard = stratKeysInRange.map(sk => {
    const [grp, name] = sk.split('::');
    const rows = dateFiltered.filter(b => `${b.group}::${b.name}` === sk);
    const m = calcMetrics(rows);
    return {sk, grp, name, ...m};
  }).sort((a, b) => b.cum - a.cum);

  const activeDates = [...new Set(filteredBaskets.map(b => b.day))].sort().reverse();
  const dates = activeDates.length ? activeDates : [market.day];
  const day = dates.includes(session) ? session : dates[0];
  const selected = filteredBaskets.filter(b => b.day === day);
  const sum = (rows: ExtendedBasket[]) => rows.reduce((tot, b) => tot + b.legs.reduce((p, l) => p + l.pnl, 0), 0);

  const groupLabel: Record<HistoryBasket['group'], string> = {
    V2: 'System V2 · Estimated Net',
    V1: 'System V1 · Recorded Gross',
    Opening: 'Opening Baskets · Net',
  };

  const activeTitle =
    strategyFilter === 'ALL' ? 'All Strategies' :
    strategyFilter.startsWith('GROUP:') ? `${strategyFilter.replace('GROUP:', '')} Group` :
    strategyFilter.split('::')[1];

  return (
    <div className="desk-stack">
      {/* 6-Card Quant Analytics KPI Strip */}
      <section className="kpi-grid kpi-6" aria-label="Strategy analytics summary">
        <div className="kpi-card">
          <span className="kpi-label">Total Net Return</span>
          <strong className={`kpi-value ${pnlColor(metrics.nDays ? metrics.cum : null)}`}>
            {metrics.nDays ? moneySigned(metrics.cum) : '—'}
          </strong>
          <span className={`kpi-sub ${pnlColor(metrics.retPct)}`}>
            {metrics.retPct !== null ? `${metrics.retPct > 0 ? '+' : ''}${metrics.retPct.toFixed(2)}% on capital` : 'No realized trades'}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Sharpe Ratio (Ann.)</span>
          <strong className={`kpi-value ${pnlColor(metrics.sharpe)}`}>
            {metrics.sharpe !== null ? metrics.sharpe.toFixed(2) : '—'}
          </strong>
          <span className="kpi-sub">Across {metrics.nDays} active sessions</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Win Rate (Days / Legs)</span>
          <strong className="kpi-value">
            {metrics.winDayPct !== null ? `${metrics.winDayPct.toFixed(1)}%` : '—'}
          </strong>
          <span className="kpi-sub">
            {metrics.nDays ? `${metrics.greenDays}/${metrics.nDays}d · ${metrics.winLegPct?.toFixed(0) ?? 0}% legs (${metrics.winLegs}/${metrics.nLegs})` : '—'}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Max Drawdown</span>
          <strong className={`kpi-value ${metrics.maxDd < 0 ? 'negative' : 'neutral'}`}>
            {metrics.nDays ? moneySigned(metrics.maxDd) : '—'}
          </strong>
          <span className="kpi-sub">
            {metrics.ddPct !== null ? `${metrics.ddPct.toFixed(2)}% of peak capital` : 'Peak-to-trough'}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Total Capital Base</span>
          <strong className="kpi-value kpi-sm">{metrics.maxDailyCap ? money(metrics.maxDailyCap) : '—'}</strong>
          <span className="kpi-sub">Peak single-day deployed</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Best / Worst Day</span>
          <strong className="kpi-value kpi-sm positive">{metrics.bestDay ? moneySigned(metrics.bestDay.daily) : '—'}</strong>
          <span className={`kpi-sub ${pnlColor(metrics.worstDay?.daily)}`}>
            Worst: {metrics.worstDay ? `${moneySigned(metrics.worstDay.daily)} (${metrics.worstDay.day.slice(5)})` : '—'}
          </span>
        </div>
      </section>

      {/* Filter & Controls Toolbar + Equity Curve */}
      <section className="panel toolbar-panel">
        <div className="toolbar-head">
          <div>
            <h2>Analytics &amp; Strategy Explorer</h2>
            <p className="muted-sub">Filter by strategy, group, or date window (overall or up to any date) · ITM excluded</p>
          </div>
          <div className="toolbar-controls">
            <label className="field-inline">
              <span>Strategy</span>
              <select className="strat-select" value={strategyFilter} onChange={e => setStrategyFilter(e.target.value)}>
                <option value="ALL">All Strategies (Overall)</option>
                <option value="GROUP:V2">── System V2 Only</option>
                <option value="GROUP:V1">── System V1 Only</option>
                <option value="GROUP:Opening">── Opening Baskets Only</option>
                {stratOptions.map(sk => {
                  const [g, name] = sk.split('::');
                  return <option key={sk} value={sk}>[{g}] {name}</option>;
                })}
              </select>
            </label>

            <label className="field-inline">
              <span>From Date</span>
              <select value={fromDate} onChange={e => setFromDate(e.target.value)}>
                <option value="">Start ({allDatesAsc[0] ?? '—'})</option>
                {allDatesAsc.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>

            <label className="field-inline">
              <span>Up To Date</span>
              <select value={uptoDate} onChange={e => setUptoDate(e.target.value)}>
                <option value="">Latest ({allDatesAsc[allDatesAsc.length - 1] ?? '—'})</option>
                {[...allDatesAsc].reverse().map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>

            <div className="field-inline">
              <span>Price Model</span>
              <div className="seg-group">
                <button type="button" aria-pressed={!book} onClick={() => setBook(false)}>LTP</button>
                <button type="button" aria-pressed={book} onClick={() => setBook(true)}>L5 Book</button>
              </div>
            </div>

            {ENABLE_KOTAK_UI && (
              <label className="field-inline">
                <span>Broker</span>
                <select value={broker} onChange={e => setBroker(e.target.value)}>
                  <option value="zerodha">Zerodha</option>
                  <option value="kotak">Kotak Neo</option>
                </select>
              </label>
            )}

            <label className="field-inline">
              <span>V2 Capital (₹)</span>
              <input
                type="number"
                min="1"
                step="10000"
                className="capital-input"
                value={capital}
                onChange={e => {
                  setCapital(e.target.value);
                  if (Number(e.target.value) > 0) {
                    try { localStorage.setItem('v2-paper-capital', e.target.value); } catch { /* ignore */ }
                  }
                }}
              />
            </label>

            {(strategyFilter !== 'ALL' || fromDate || uptoDate) && (
              <button
                type="button"
                className="reset-btn"
                onClick={() => { setStrategyFilter('ALL'); setFromDate(''); setUptoDate(''); }}
              >
                Reset
              </button>
            )}
          </div>
        </div>
        <EquityChart points={metrics.points} title={activeTitle} />
      </section>

      {/* Clickable Strategy Comparison Leaderboard */}
      {leaderboard.length > 0 && (
        <section className="panel">
          <div className="engine-head">
            <div>
              <h3>Strategy Leaderboard ({fromDate || allDatesAsc[0] || 'Start'} → {uptoDate || allDatesAsc[allDatesAsc.length - 1] || 'Latest'})</h3>
              <span className="basket-meta">Click any strategy row to filter the chart, KPIs, and session ledger</span>
            </div>
            <span className="basket-meta">{leaderboard.length} strategies</span>
          </div>
          <div className="table-wrap">
            <table className="desk-table">
              <thead>
                <tr>
                  <th>Strategy</th>
                  <th>Group</th>
                  <th className="num">Days</th>
                  <th className="num">Capital Base</th>
                  <th className="num">Net P&amp;L (₹)</th>
                  <th className="num">Return %</th>
                  <th className="num">Sharpe</th>
                  <th className="num">Win Days</th>
                  <th className="num">Max DD</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map(row => (
                  <tr
                    key={row.sk}
                    className={`clickable-row ${strategyFilter === row.sk ? 'selected-row' : ''}`}
                    onClick={() => setStrategyFilter(strategyFilter === row.sk ? 'ALL' : row.sk)}
                  >
                    <td className="sym-cell"><strong>{row.name}</strong></td>
                    <td><span className="engine-tag">{row.grp}</span></td>
                    <td className="num">{row.nDays}</td>
                    <td className="num">{money(row.maxDailyCap)}</td>
                    <td className={`num bold ${pnlColor(row.cum)}`}>{moneySigned(row.cum)}</td>
                    <td className={`num bold ${pnlColor(row.retPct)}`}>
                      {row.retPct !== null ? `${row.retPct > 0 ? '+' : ''}${row.retPct.toFixed(2)}%` : '—'}
                    </td>
                    <td className={`num bold ${pnlColor(row.sharpe)}`}>
                      {row.sharpe !== null ? row.sharpe.toFixed(2) : '—'}
                    </td>
                    <td className="num">{row.winDayPct !== null ? `${row.winDayPct.toFixed(0)}% (${row.greenDays}/${row.nDays})` : '—'}</td>
                    <td className={`num ${row.maxDd < 0 ? 'negative' : 'neutral'}`}>{moneySigned(row.maxDd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Split Session Explorer */}
      <div className="history-split">
        <section className="panel history-sidebar">
          <div className="engine-head">
            <h3>Sessions ({activeDates.length})</h3>
          </div>
          <div className="date-list">
            {dates.map(d => {
              const rows = filteredBaskets.filter(b => b.day === d);
              const val = rows.length ? sum(rows) : null;
              return (
                <button
                  key={d}
                  type="button"
                  className={`date-row ${day === d ? 'active' : ''}`}
                  aria-pressed={day === d}
                  onClick={() => setSession(d)}
                >
                  <div>
                    <strong>{d === market.day ? `Today · ${d}` : d}</strong>
                    <small>{rows.length} baskets</small>
                  </div>
                  <strong className={`num ${pnlColor(val)}`}>{moneySigned(val)}</strong>
                </button>
              );
            })}
          </div>
        </section>

        <section className="panel history-detail">
          <div className="detail-banner">
            <div>
              <span className="kpi-label">{day} · {activeTitle}</span>
              <strong className={`detail-total ${pnlColor(selected.length ? sum(selected) : null)}`}>
                {selected.length ? moneySigned(sum(selected)) : '—'}
              </strong>
            </div>
            <span className="basket-meta">
              {selected.length} baskets · {selected.reduce((n, b) => n + b.legs.length, 0)} closed legs
            </span>
          </div>

          {groups.map(group => {
            const rows = selected.filter(b => b.group === group);
            if (!rows.length) return null;
            return (
              <div className="history-section" key={group}>
                <div className="engine-head">
                  <h4>{groupLabel[group]}</h4>
                  <strong className={`num ${pnlColor(sum(rows))}`}>{moneySigned(sum(rows))}</strong>
                </div>
                <div className="basket-list">
                  {rows.map(b => (
                    <details className="desk-basket" key={b.key}>
                      <summary className="desk-basket-summary">
                        <div className="basket-summary-left">
                          <span className="chevron" aria-hidden="true" />
                          <div>
                            <strong>{b.name}</strong>
                            <span className="basket-meta">{b.legs.length} closed legs · Cap {money(b.capital)}</span>
                          </div>
                        </div>
                        <div className="basket-summary-right">
                          <div className="pnl-pill-block">
                            <strong className={`pnl-num ${pnlColor(sum([b]))}`}>{moneySigned(sum([b]))}</strong>
                            {group === 'V2' && (
                              <span className="pnl-kind">{bps(b.legs.reduce((n, t) => n + (t.bp ?? 0), 0))}</span>
                            )}
                          </div>
                        </div>
                      </summary>
                      <div className="table-wrap">
                        <table className="desk-table">
                          <thead>
                            <tr>
                              <th>Symbol</th>
                              <th>Side</th>
                              <th>Exit Time (IST)</th>
                              <th className="num">Realized P&amp;L</th>
                            </tr>
                          </thead>
                          <tbody>
                            {b.legs.map((t, i) => (
                              <tr key={i}>
                                <td className="sym-cell"><strong>{t.symbol}</strong></td>
                                <td><span className={`side-pill side-${t.side.toLowerCase()}`}>{t.side}</span></td>
                                <td className="num">{/(?:Z|[+-]\d{2}:\d{2})$/.test(t.exitAt) ? istTime(t.exitAt) : t.exitAt.slice(11, 19)}</td>
                                <td className={`num bold ${pnlColor(t.pnl)}`}>{moneySigned(t.pnl)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  ))}
                </div>
              </div>
            );
          })}
          {!selected.length && <p className="empty-state">No realized paper positions recorded for {day}.</p>}
        </section>
      </div>
    </div>
  );
}
