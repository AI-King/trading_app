import {useState} from 'react';
import {btstReplay} from '../btstReplay';
import type {HorizonBucket, SegmentBucket, Snapshot} from '../types';
import {clockNames, isDiscardedClock} from '../types';
import {classifyV1, clockBasketName, closedPnl, istTime, marketSessionNow, money, moneySigned, openPnl, pnlColor} from '../utils';

type Props = {
  baskets: Snapshot['multiclock'];
  quoteStatus?: string;
};

export function V1Desk({baskets, quoteStatus}: Props) {
  const replayLink = window.location.hash === '#btst-replay';
  const [session, setSession] = useState(replayLink ? btstReplay.date : '');
  const [clock, setClock] = useState(replayLink ? 'BTST_ENTRY_1520' : '');
  const [horizonFilter, setHorizonFilter] = useState<'ALL' | HorizonBucket>('ALL');
  const [segmentFilter, setSegmentFilter] = useState<'ALL' | SegmentBucket>('ALL');
  const [book, setBook] = useState(false);

  const market = marketSessionNow();
  const cleanBaskets = (baskets ?? []).filter(b => !isDiscardedClock(b.clock_tag, b.name));
  const activeDays = [...new Set(
    cleanBaskets.flatMap(b => [b.trade_day, ...b.trades.flatMap(t => (t.exit_at ? [t.exit_at.slice(0, 10)] : []))])
  )].sort().reverse();
  const days = [...new Set([market.day, ...activeDays])].sort().reverse();
  const day = days.includes(session) ? session : (activeDays[0] ?? market.day);
  const entriesOnly = market.afterClose && day === market.day;

  const sessionBaskets = cleanBaskets.filter(
    b => b.trade_day === day || b.trades.some(t => t.exit_at?.slice(0, 10) === day)
  );
  const today = entriesOnly
    ? sessionBaskets
        .map(b => ({...b, trades: b.trades.filter(t => t.entry_price !== null && t.exit_price === null && t.entry_at?.slice(0, 10) === day)}))
        .filter(b => b.trades.length > 0)
    : sessionBaskets;

  const clocks = [...new Set(today.map(b => b.clock_tag))];
  const currentClock = clocks.includes(clock) ? clock : '';
  const visible = today.filter(b => {
    if (currentClock && b.clock_tag !== currentClock) return false;
    const meta = classifyV1(b.clock_tag, b.name);
    if (horizonFilter !== 'ALL' && meta.horizon !== horizonFilter) return false;
    if (segmentFilter !== 'ALL' && meta.segment !== segmentFilter) return false;
    return true;
  });

  let totRealized = 0, hasRealized = false;
  let totOpen = 0, hasOpen = false;
  let totFilled = 0, totLegs = 0;

  for (const b of visible) {
    totLegs += b.trades.length;
    totFilled += b.trades.filter(t => t.entry_price !== null).length;
    for (const t of b.trades) {
      const c = closedPnl(t);
      if (c !== null) { totRealized += c; hasRealized = true; }
      const o = openPnl(t, book);
      if (o !== null) { totOpen += o; hasOpen = true; }
    }
  }

  return (
    <div className="desk-stack">
      <section className="kpi-grid" aria-label="System V1 summary">
        <div className="kpi-card">
          <span className="kpi-label">Realized Gross P&amp;L</span>
          <strong className={`kpi-value ${pnlColor(hasRealized ? totRealized : null)}`}>
            {hasRealized ? moneySigned(totRealized) : '—'}
          </strong>
          <span className="kpi-sub">Across {visible.length} baskets</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Open Unrealized P&amp;L</span>
          <strong className={`kpi-value ${pnlColor(hasOpen ? totOpen : null)}`}>
            {hasOpen ? moneySigned(totOpen) : '—'}
          </strong>
          <span className="kpi-sub">{book ? 'Full-quantity book exit' : 'Live LTP mark'}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Filled Legs</span>
          <strong className="kpi-value">{totFilled}/{totLegs}</strong>
          <span className="kpi-sub">Session {day}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Quote Feed</span>
          <strong className="kpi-value kpi-sm">{book ? 'Order Book' : 'LTP'}</strong>
          <span className="kpi-sub">{quoteStatus ?? 'Waiting for quotes'}</span>
        </div>
      </section>

      <section className="panel toolbar-panel">
        <div className="toolbar-head">
          <div>
            <h2>System V1 Multi-Clock Desk</h2>
            <p className="muted-sub">Zerodha paper trading ledger · All times IST</p>
          </div>
          <div className="toolbar-controls">
            {days.length > 0 && (
              <label className="field-inline">
                <span>Session</span>
                <select value={day} onChange={e => setSession(e.target.value)}>
                  {days.map(d => (
                    <option key={d} value={d}>{d === market.day ? `Today · ${d}` : d}</option>
                  ))}
                </select>
              </label>
            )}
            <div className="field-inline">
              <span>Horizon</span>
              <div className="seg-group" role="group" aria-label="V1 horizon filter">
                {(['ALL', 'Intraday', 'BTST'] as const).map(h => (
                  <button key={h} type="button" aria-pressed={horizonFilter === h} onClick={() => setHorizonFilter(h)}>
                    {h === 'ALL' ? 'All' : h}
                  </button>
                ))}
              </div>
            </div>
            <div className="field-inline">
              <span>Segment</span>
              <div className="seg-group" role="group" aria-label="V1 segment filter">
                {(['ALL', 'F&O', 'Non-F&O'] as const).map(s => (
                  <button key={s} type="button" aria-pressed={segmentFilter === s} onClick={() => setSegmentFilter(s)}>
                    {s === 'ALL' ? 'All' : s}
                  </button>
                ))}
              </div>
            </div>
            {!entriesOnly && (
              <div className="field-inline">
                <span>Mark</span>
                <div className="seg-group" role="group" aria-label="Unrealized P&L marks">
                  <button type="button" aria-pressed={!book} onClick={() => setBook(false)}>LTP</button>
                  <button type="button" aria-pressed={book} onClick={() => setBook(true)}>Order Book</button>
                </div>
              </div>
            )}
          </div>
        </div>

        {clocks.length > 0 && (
          <div className="pill-filter-row" role="group" aria-label="Multi-clock strategy">
            <button type="button" className={`filter-pill ${!currentClock ? 'active' : ''}`} onClick={() => setClock('')}>
              All Clocks <span>{today.length}</span>
            </button>
            {clocks.map(tag => (
              <button
                type="button"
                key={tag}
                className={`filter-pill ${currentClock === tag ? 'active' : ''}`}
                onClick={() => setClock(tag)}
              >
                {clockNames[tag] ?? tag} <span>{today.filter(b => b.clock_tag === tag).length}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {!visible.length ? (
        <section className="panel">
          <p className="empty-state">
            {baskets
              ? entriesOnly ? 'No new open positions recorded today.' : 'No multi-clock baskets for this session.'
              : 'Waiting for the multi-clock ledger.'}
          </p>
        </section>
      ) : (
        <section className="panel engine-panel">
          <div className="basket-list">
            {visible.map((b, idx) => {
              const replay = b.trade_day === btstReplay.date ? btstReplay.prices[b.id] : undefined;
              const recorded = b.trades.filter(t => t.entry_price !== null).length;
              const estimated = b.trades.filter(t => t.entry_price === null && replay?.[t.symbol] !== undefined).length;
              const closed = b.trades.map(closedPnl).filter((v): v is number => v !== null);
              const open = b.trades.map(t => openPnl(t, book)).filter((v): v is number => v !== null);
              const active = b.trades.filter(t => t.entry_price !== null && t.exit_price === null).length;
              const live = open.length ? open.reduce((a, n) => a + n, 0) : null;
              const realizedSum = closed.length ? closed.reduce((a, n) => a + n, 0) : null;

              return (
                <details className="desk-basket" key={b.id} open={idx === 0}>
                  <summary className="desk-basket-summary">
                    <div className="basket-summary-left">
                      <span className="chevron" aria-hidden="true" />
                      <div>
                        <div className="basket-name-row">
                          <strong>{clockNames[b.clock_tag] ?? b.clock_tag}</strong>
                          <span className="engine-tag">{clockBasketName(b.name)}</span>
                        </div>
                        <span className="basket-meta">
                          Planned {b.planned_entry_ist} → {b.planned_exit_ist} · {recorded}/{b.trades.length} filled · {closed.length} closed
                          {replay ? ` · Replay ${recorded + estimated}/${b.trades.length}` : ''}
                        </span>
                      </div>
                    </div>

                    {!entriesOnly && (
                      <div className="basket-summary-right">
                        {active > 0 && (
                          <div className="pnl-pill-block">
                            <span className="pnl-kind">Open P&amp;L ({open.length}/{active})</span>
                            <strong className={`pnl-num ${pnlColor(live)}`}>{moneySigned(live)}</strong>
                          </div>
                        )}
                        {realizedSum !== null && (
                          <div className="pnl-pill-block">
                            <span className="pnl-kind">Realized</span>
                            <strong className={`pnl-num ${pnlColor(realizedSum)}`}>{moneySigned(realizedSum)}</strong>
                          </div>
                        )}
                      </div>
                    )}
                  </summary>

                  {replay && (
                    <p className="info-banner">Replay estimates use historical last traded prices; ask depth was unverified.</p>
                  )}

                  <div className="table-wrap desktop-only">
                    <table className="desk-table">
                      <thead>
                        <tr>
                          <th>Symbol</th>
                          <th>Side</th>
                          <th className="num">Qty</th>
                          <th className="num">Entry</th>
                          {replay && <th className="num">Replay</th>}
                          {!entriesOnly && <th className="num">{book ? 'Book Mark' : 'LTP'}</th>}
                          {!entriesOnly && <th className="num">Exit</th>}
                          {!entriesOnly && <th className="num">Open P&amp;L</th>}
                          {!entriesOnly && <th className="num">Realized</th>}
                          <th>Note</th>
                        </tr>
                      </thead>
                      <tbody>
                        {b.trades.map((t, i) => (
                          <tr key={i}>
                            <td className="sym-cell"><strong>{t.symbol}</strong></td>
                            <td><span className={`side-pill side-${t.side.toLowerCase()}`}>{t.side}</span></td>
                            <td className="num">{t.qty}</td>
                            <td className="num">
                              {money(t.entry_price)}
                              {t.entry_at && <small className="cell-ts">{t.entry_at.slice(11, 19)}</small>}
                            </td>
                            {replay && (
                              <td className="num">{money(t.entry_price ?? replay[t.symbol] ?? null)}</td>
                            )}
                            {!entriesOnly && (
                              <td className="num">
                                {money((book ? t.book_mark : t.mark) ?? null)}
                                <small className="cell-ts">{istTime((book ? t.book_mark_at : t.mark_at) ?? null)}</small>
                              </td>
                            )}
                            {!entriesOnly && (
                              <td className="num">
                                {money(t.exit_price)}
                                {t.exit_at && <small className="cell-ts">{t.exit_at.slice(11, 19)}</small>}
                              </td>
                            )}
                            {!entriesOnly && <td className={`num bold ${pnlColor(openPnl(t, book))}`}>{moneySigned(openPnl(t, book))}</td>}
                            {!entriesOnly && <td className={`num bold ${pnlColor(closedPnl(t))}`}>{moneySigned(closedPnl(t))}</td>}
                            <td className="note-cell">{t.guardrail_note || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="mobile-cards mobile-only">
                    {b.trades.map((t, i) => {
                      const realized = closedPnl(t);
                      const pnl = realized ?? openPnl(t, book);
                      return (
                        <div className="m-trade-card" key={i}>
                          <div className="m-trade-top">
                            <div className="m-trade-sym">
                              <strong>{t.symbol}</strong>
                              <span className={`side-pill side-${t.side.toLowerCase()}`}>{t.side}</span>
                              <span className="m-wt">Qty {t.qty}</span>
                            </div>
                            <div className="m-trade-pnl">
                              <strong className={entriesOnly ? '' : pnlColor(pnl)}>
                                {entriesOnly ? money(t.entry_price) : moneySigned(pnl)}
                              </strong>
                              <small>{entriesOnly ? 'Entry' : realized !== null ? 'Realized' : 'Open P&L'}</small>
                            </div>
                          </div>
                          <div className="m-trade-grid">
                            <div><span>Entry</span><strong>{money(t.entry_price)}</strong></div>
                            {!entriesOnly && <div><span>Mark</span><strong>{money((book ? t.book_mark : t.mark) ?? null)}</strong></div>}
                            {!entriesOnly && <div><span>Exit</span><strong>{money(t.exit_price)}</strong></div>}
                            {t.guardrail_note && <div><span>Note</span><strong>{t.guardrail_note}</strong></div>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </details>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
