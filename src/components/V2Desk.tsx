import {useState} from 'react';
import type {HorizonBucket, SegmentBucket, V2Engine} from '../types';
import {v2Books} from '../types';
import {bps, classifyV2, inrCompact, istTime, marketSessionNow, money, moneySigned, pnlColor, v2BookName} from '../utils';

type Props = {
  engines?: V2Engine[];
  quoteStatus?: string;
  mode?: 'v3' | 'v2' | 'short';
};

export function V2Desk({engines, quoteStatus, mode = 'v2'}: Props) {
  const shortOnly = mode === 'short';
  const v3Only = mode === 'v3';
  const [session, setSession] = useState('');
  const [filter, setFilter] = useState('');
  const [horizonFilter, setHorizonFilter] = useState<'ALL' | HorizonBucket>('ALL');
  const [segmentFilter, setSegmentFilter] = useState<'ALL' | SegmentBucket>('ALL');
  const [book, setBook] = useState(false);
  const [capital, setCapital] = useState(() => {
    try { return localStorage.getItem('v2-paper-capital') || '200000'; }
    catch { return '200000'; }
  });

  const capitalValue = Number(capital);
  const validCapital = Number.isFinite(capitalValue) && capitalValue > 0;

  const market = marketSessionNow();
  const scopedEngines = (engines ?? []).filter(e => {
    if (v3Only) return e.engine === 'v3_1330';
    if (mode === 'v2') return e.engine !== 'v3_1330';
    return e.engine !== 'm3b';
  });
  const activeDays = [...new Set(
    scopedEngines.flatMap(e =>
      e.baskets.flatMap(b => [b.day, ...b.trades.flatMap(t => (t.exit_ts ? [t.exit_ts.slice(0, 10)] : []))])
    )
  )].sort().reverse();
  const days = [...new Set([market.day, ...activeDays])].sort().reverse();
  const defaultDay = activeDays[0] ?? market.day;
  const day = days.includes(session) ? session : defaultDay;
  const entriesOnly = market.afterClose && day === market.day;

  const visibleEngineEntries = Object.entries(v2Books).filter(([key]) => {
    if (v3Only && key !== 'v3_1330') return false;
    if (mode === 'v2' && key === 'v3_1330') return false;
    if (filter && filter !== key) return false;
    if (shortOnly && key === 'm3b') return false;
    if (horizonFilter === 'BTST' && key !== 'm3b') return false;
    if (horizonFilter === 'Intraday' && key === 'm3b') return false;
    return true;
  });

  // Aggregate KPI metrics across visible engines for the selected session
  let totRealizedBp = 0, cntRealized = 0;
  let totUnrealBp = 0, cntUnreal = 0;
  let totEntered = 0, totLegs = 0, totBaskets = 0;

  const engineRows = visibleEngineEntries.map(([key, info]) => {
    const engine = engines?.find(e => e.engine === key);
    const matching = (engine?.baskets ?? [])
      .filter(b =>
        b.day === day ||
        b.trades.some(t => t.exit_ts?.slice(0, 10) === day) ||
        (b.status === 'OPEN' && b.day < day && b.planned_exit_day >= day)
      )
      .filter(b => !shortOnly || b.book.includes('ShortOnly') || b.book.includes('ChampB'))
      .filter(b => {
        const meta = classifyV2(key, b.book);
        return (horizonFilter === 'ALL' || meta.horizon === horizonFilter) &&
               (segmentFilter === 'ALL' || meta.segment === segmentFilter);
      });

    const baskets = entriesOnly
      ? matching
          .map(b => ({...b, trades: b.trades.filter(t => t.entry !== null && t.exit === null && t.entry_ts?.slice(0, 10) === day)}))
          .filter(b => b.trades.length > 0)
      : matching;

    for (const b of baskets) {
      totBaskets++;
      const entered = b.trades.filter(t => t.entry !== null);
      const open = entered.filter(t => t.exit === null);
      totEntered += entered.length;
      totLegs += b.trades.length;
      const closedVal = book ? b.basket_l5_net_bp : b.basket_net_bp;
      if (closedVal !== null) {
        totRealizedBp += closedVal;
        cntRealized++;
      }
      const valued = open.filter(t => (book ? t.open_l5_net_bp : t.open_net_bp) !== undefined);
      if (valued.length) {
        totUnrealBp += valued.reduce((s, t) => s + t.weight * (book ? t.open_l5_net_bp! : t.open_net_bp!), 0);
        cntUnreal++;
      }
    }

    const pending = !entriesOnly && day === market.day
      ? info.books.filter(name => (!shortOnly || name.includes('ShortOnly') || name.includes('ChampB')) && !matching.some(b => b.book === name))
      : [];

    return {key, info, engine, baskets, pending};
  });

  const avgRealizedBp = cntRealized ? totRealizedBp / cntRealized : null;
  const avgUnrealBp = cntUnreal ? totUnrealBp / cntUnreal : null;
  const totRealizedInr = cntRealized && validCapital ? (totRealizedBp * capitalValue) / 10000 : null;
  const totUnrealInr = cntUnreal && validCapital ? (totUnrealBp * capitalValue) / 10000 : null;

  return (
    <div className="desk-stack">
      {/* V3 Live Risk & Regime Banner */}
      {v3Only && (() => {
        const b0 = engineRows[0]?.baskets[0];
        const ratio = b0?.g6_shift_ratio;
        const mult = b0?.size_mult;
        const braked = mult !== null && mult !== undefined && mult < 1;
        return (
          <section className={`v3-regime-banner ${braked ? 'braked' : ''}`}>
            <div className="v3-regime-left">
              <span className="engine-tag">FULL NSE-4F-G6 ONNX</span>
              <span className="v3-regime-item">
                <strong>G6 Macro Shift:</strong>{' '}
                {ratio !== null && ratio !== undefined ? ratio.toFixed(2) : '—'}
                {' → '}
                <strong className={braked ? 'negative' : 'positive'}>
                  {mult !== null && mult !== undefined ? `${mult.toFixed(1)}× ${braked ? 'HALF-SIZE BRAKE' : 'Full Exposure'}` : '1.0×'}
                </strong>
              </span>
            </div>
            <div className="v3-regime-pills">
              <span className="guard-pill">5%-Band Skip</span>
              <span className="guard-pill">+4.5% Broker SL</span>
              <span className="guard-pill">+10% Outlier TP</span>
              <span className="guard-pill">13:30 IST Exit</span>
            </div>
          </section>
        );
      })()}

      {/* Executive KPI Strip */}
      <section className="kpi-grid" aria-label="Session summary">
        <div className="kpi-card">
          <span className="kpi-label">Avg Realized Net</span>
          <strong className={`kpi-value ${pnlColor(avgRealizedBp)}`}>{bps(avgRealizedBp)}</strong>
          <span className="kpi-sub">
            {totRealizedInr !== null ? `${moneySigned(totRealizedInr)} across ${cntRealized} books` : `${cntRealized} closed books`}
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Avg Live Unrealized</span>
          <strong className={`kpi-value ${pnlColor(avgUnrealBp)}`}>{bps(avgUnrealBp)}</strong>
          <span className="kpi-sub">
            {totUnrealInr !== null ? `${moneySigned(totUnrealInr)} across ${cntUnreal} open books` : `${cntUnreal} open books`}
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Execution Fill Rate</span>
          <strong className="kpi-value">{totLegs ? `${totEntered}/${totLegs}` : '0/0'}</strong>
          <span className="kpi-sub">{totBaskets} active baskets on {day}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Valuation Engine</span>
          <strong className="kpi-value kpi-sm">{book ? 'L5 Order Book' : 'LTP Net'}</strong>
          <span className="kpi-sub">{quoteStatus ?? 'Waiting for live quotes'}</span>
        </div>
      </section>

      {/* Unified Control Bar */}
      <section className="panel toolbar-panel">
        <div className="toolbar-head">
          <div>
            <h2>{v3Only ? 'System V3 Champion Desk (Full NSE-4F-G6)' : shortOnly ? 'Short-Only MIS Desk' : 'System V2 Execution Desk'}</h2>
            <p className="muted-sub">
              {v3Only
                ? 'Tree V1 + TapeFM v2 + 2D Heatmap + G5 Quantile + G6 Shift Brake · 09:15 → 13:30 IST · +4.5% SL'
                : 'Weighted net returns in basis points & simulated ₹ · All timestamps IST'}
            </p>
          </div>
          <div className="toolbar-controls">
            <label className="field-inline">
              <span>Session</span>
              <select value={day} onChange={e => setSession(e.target.value)}>
                {days.map(d => (
                  <option key={d} value={d}>{d === market.day ? `Today · ${d}` : d}</option>
                ))}
              </select>
            </label>

            {!entriesOnly && (
              <div className="field-inline">
                <span>Valuation</span>
                <div className="seg-group" role="group" aria-label="V2 valuation">
                  <button type="button" aria-pressed={!book} onClick={() => setBook(false)}>LTP</button>
                  <button type="button" aria-pressed={book} onClick={() => setBook(true)}>L5 Book</button>
                </div>
              </div>
            )}

            {!entriesOnly && (
              <label className="field-inline">
                <span>Capital / Basket (₹)</span>
                <input
                  type="number"
                  min="1"
                  step="10000"
                  inputMode="numeric"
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
            )}

            {!shortOnly && !v3Only && (
              <div className="field-inline">
                <span>Horizon</span>
                <div className="seg-group" role="group" aria-label="V2 horizon filter">
                  {(['ALL', 'Intraday', 'BTST'] as const).map(h => (
                    <button key={h} type="button" aria-pressed={horizonFilter === h} onClick={() => setHorizonFilter(h)}>
                      {h === 'ALL' ? 'All' : h}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!v3Only && (
              <div className="field-inline">
                <span>Segment</span>
                <div className="seg-group" role="group" aria-label="V2 segment filter">
                  {(['ALL', 'F&O', 'Non-F&O'] as const).map(s => (
                    <button key={s} type="button" aria-pressed={segmentFilter === s} onClick={() => setSegmentFilter(s)}>
                      {s === 'ALL' ? 'All' : s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!v3Only && (
              <label className="field-inline">
                <span>Engine</span>
                <select value={filter} onChange={e => setFilter(e.target.value)}>
                  <option value="">All engines</option>
                  {Object.entries(v2Books)
                    .filter(([k]) => (mode === 'v2' ? k !== 'v3_1330' : k !== 'm3b'))
                    .map(([k, info]) => (
                      <option key={k} value={k}>{info.label}</option>
                    ))}
                </select>
              </label>
            )}
          </div>
        </div>
        {entriesOnly && (
          <div className="info-banner">Market closed · Showing today’s newly entered overnight positions only.</div>
        )}
      </section>

      {/* Engine Sections */}
      {engineRows.map(({key, info, engine, baskets, pending}) => {
        if (entriesOnly && baskets.length === 0) return null;
        return (
          <section className="panel engine-panel" key={key}>
            <div className="engine-head">
              <div className="engine-title">
                <span className="engine-tag">{info.tag}</span>
                <h3>{info.label}</h3>
                <span className="schedule-text">{info.schedule}</span>
              </div>
              <span className={`avail-badge ${engine?.available ? 'ok' : 'off'}`}>
                {engine?.available ? `${baskets.length} active` : 'Ledger unavailable'}
              </span>
            </div>

            {baskets.length > 0 && (
              <div className="basket-list">
                {baskets.map((b, idx) => {
                  const entered = b.trades.filter(t => t.entry !== null);
                  const open = entered.filter(t => t.exit === null);
                  const valued = open.filter(t => (book ? t.open_l5_net_bp : t.open_net_bp) !== undefined);
                  const unrealBp = valued.length
                    ? valued.reduce((s, t) => s + t.weight * (book ? t.open_l5_net_bp! : t.open_net_bp!), 0)
                    : null;
                  const closedBp = book ? b.basket_l5_net_bp : b.basket_net_bp;
                  const primaryBp = closedBp ?? unrealBp;
                  const primaryInr = primaryBp !== null && validCapital ? (primaryBp * capitalValue) / 10000 : null;
                  const statusClass = b.status === 'OPEN' ? 'st-open' : b.status.includes('CLOSE') ? 'st-closed' : 'st-other';

                  return (
                    <details className="desk-basket" key={b.id} open={idx === 0 && baskets.length <= 4}>
                      <summary className="desk-basket-summary">
                        <div className="basket-summary-left">
                          <span className="chevron" aria-hidden="true" />
                          <div>
                            <div className="basket-name-row">
                              <strong>{v2BookName(b.book)}</strong>
                              <span className={`status-pill ${statusClass}`}>{b.status.replace(/_/g, ' ')}</span>
                            </div>
                            <span className="basket-meta">
                              {b.day} → {b.planned_exit_day} · {entered.length}/{b.trades.length} filled
                              {open.length > 0 && !entriesOnly ? ` · ${valued.length}/${open.length} quoted` : ''}
                            </span>
                          </div>
                        </div>

                        {!entriesOnly && (
                          <div className="basket-summary-right">
                            <div className="pnl-pill-block">
                              <span className="pnl-kind">{closedBp !== null ? 'Realized Net' : 'Unrealized Net'}</span>
                              <strong className={`pnl-num ${pnlColor(primaryBp)}`}>
                                {bps(primaryBp)}
                                {primaryInr !== null && <span className="pnl-inr"> ({moneySigned(primaryInr)})</span>}
                              </strong>
                            </div>
                          </div>
                        )}
                      </summary>

                      {/* Desktop Institutional Table */}
                      <div className="table-wrap desktop-only">
                        <table className="desk-table">
                          <thead>
                            <tr>
                              <th>Symbol</th>
                              <th>Side</th>
                              <th className="num">Weight</th>
                              {validCapital && <th className="num">Est. Qty</th>}
                              <th className="num">Entry (LTP)</th>
                              <th className="num">Entry (L5)</th>
                              {!entriesOnly && <th className="num">{book ? 'Best Exit Quote' : 'Live LTP'}</th>}
                              {!entriesOnly && <th className="num">Exit ({book ? 'L5' : 'LTP'})</th>}
                              {!entriesOnly && v3Only && <th>SL / TP Meter</th>}
                              {!entriesOnly && <th className="num">Net (bp)</th>}
                              {!entriesOnly && validCapital && <th className="num">Net (₹)</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {b.trades.map(t => {
                              const ret = t.exit !== null
                                ? (book ? t.l5_net_bp : t.net_bp)
                                : (book ? t.open_l5_net_bp : t.open_net_bp) ?? null;
                              const legInr = ret !== null && validCapital ? (capitalValue * t.weight * ret) / 10000 : null;
                              const allocInr = validCapital ? capitalValue * t.weight : null;
                              const refPx = t.entry ?? t.book_entry ?? t.mark ?? null;
                              const estQty = allocInr !== null && refPx && refPx > 0 ? Math.floor(allocInr / refPx) : null;
                              return (
                                <tr key={t.trade_id}>
                                  <td className="sym-cell"><strong>{t.symbol}</strong></td>
                                  <td><span className={`side-pill side-${t.side.toLowerCase()}`}>{t.side}</span></td>
                                  <td className="num">{(t.weight * 100).toFixed(1)}%</td>
                                  {validCapital && (
                                    <td className="num">
                                      <strong>{estQty !== null ? `${estQty.toLocaleString('en-IN')} sh` : '—'}</strong>
                                      {allocInr !== null && <small className="cell-ts">{inrCompact.format(allocInr)}</small>}
                                    </td>
                                  )}
                                  <td className="num">
                                    {money(t.entry)}
                                    {t.entry_ts && <small className="cell-ts">{t.entry_ts.slice(11, 19)}</small>}
                                  </td>
                                  <td className="num">{money(t.book_entry)}</td>
                                  {!entriesOnly && (
                                    <td className="num">
                                      {money((book ? t.book_mark : t.mark) ?? null)}
                                      {t.mark_at && <small className="cell-ts">{istTime(t.mark_at)}</small>}
                                    </td>
                                  )}
                                  {!entriesOnly && (
                                    <td className="num">
                                      {money(book ? t.book_exit : t.exit)}
                                      {t.exit_ts && <small className="cell-ts">{t.exit_ts.slice(11, 19)}{t.exit_reason ? ` · ${t.exit_reason}` : ''}</small>}
                                    </td>
                                  )}
                                  {!entriesOnly && v3Only && (() => {
                                    const curPx = t.exit ?? (book ? t.book_mark : t.mark) ?? null;
                                    const shortPct = t.entry && curPx ? ((t.entry - curPx) / t.entry) * 100 : null;
                                    // Map [-4.5% SL .. +10% TP] -> [0% .. 100%]
                                    const pos = shortPct !== null ? Math.max(0, Math.min(100, ((shortPct + 4.5) / 14.5) * 100)) : 31;
                                    const zeroPos = (4.5 / 14.5) * 100;
                                    return (
                                      <td className="sl-meter-cell">
                                        {shortPct !== null ? (
                                          <div className="sl-meter-wrap" title={`Short Move: ${shortPct >= 0 ? '+' : ''}${shortPct.toFixed(2)}% (SL -4.5% | TP +10%)`}>
                                            <div className="sl-meter-track">
                                              <span className="sl-zero-tick" style={{left: `${zeroPos}%`}} />
                                              <span
                                                className={`sl-meter-dot ${shortPct <= -3.0 ? 'danger' : shortPct >= 0 ? 'pos' : 'neg'}`}
                                                style={{left: `${pos}%`}}
                                              />
                                            </div>
                                            <small className={pnlColor(shortPct)}>{shortPct >= 0 ? '+' : ''}{shortPct.toFixed(1)}%</small>
                                          </div>
                                        ) : (
                                          <span className="muted-sub">Queued</span>
                                        )}
                                      </td>
                                    );
                                  })()}
                                  {!entriesOnly && <td className={`num bold ${pnlColor(ret)}`}>{bps(ret)}</td>}
                                  {!entriesOnly && validCapital && <td className={`num bold ${pnlColor(legInr)}`}>{moneySigned(legInr)}</td>}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile Clean Cards */}
                      <div className="mobile-cards mobile-only">
                        {b.trades.map(t => {
                          const ret = t.exit !== null
                            ? (book ? t.l5_net_bp : t.net_bp)
                            : (book ? t.open_l5_net_bp : t.open_net_bp) ?? null;
                          const legInr = ret !== null && validCapital ? (capitalValue * t.weight * ret) / 10000 : null;
                          return (
                            <div className="m-trade-card" key={t.trade_id}>
                              <div className="m-trade-top">
                                <div className="m-trade-sym">
                                  <strong>{t.symbol}</strong>
                                  <span className={`side-pill side-${t.side.toLowerCase()}`}>{t.side}</span>
                                  <span className="m-wt">{(t.weight * 100).toFixed(1)}%</span>
                                </div>
                                <div className="m-trade-pnl">
                                  {entriesOnly ? (
                                    <strong>{money(t.entry)}</strong>
                                  ) : (
                                    <>
                                      <strong className={pnlColor(ret)}>{bps(ret)}</strong>
                                      {legInr !== null && <small className={pnlColor(legInr)}>{moneySigned(legInr)}</small>}
                                    </>
                                  )}
                                </div>
                              </div>
                              <div className="m-trade-grid">
                                <div><span>Entry</span><strong>{money(t.entry)}</strong></div>
                                <div><span>L5 Entry</span><strong>{money(t.book_entry)}</strong></div>
                                {!entriesOnly && <div><span>Mark</span><strong>{money((book ? t.book_mark : t.mark) ?? null)}</strong></div>}
                                {!entriesOnly && <div><span>Exit</span><strong>{money(book ? t.book_exit : t.exit)}</strong></div>}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </details>
                  );
                })}
              </div>
            )}

            {pending.length > 0 && (
              <div className="pending-strip">
                {pending.map(name => (
                  <div className="pending-chip" key={name}>
                    <span className="pending-dot" />
                    <span>{v2BookName(name)}</span>
                    <small>{engine?.available ? 'Awaiting schedule' : 'Unavailable'}</small>
                  </div>
                ))}
              </div>
            )}

            {!baskets.length && !pending.length && (
              <p className="empty-state">No baskets recorded for this session.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
