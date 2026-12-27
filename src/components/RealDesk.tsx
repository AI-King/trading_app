import {useEffect, useState} from 'react';
import type {RealSnapshot, V2Engine} from '../types';
import {bps, istTime, money, moneySigned, pnlColor} from '../utils';

export function RealDesk({v2}: {v2?: V2Engine[]}) {
  const [live, setLive] = useState<RealSnapshot | null>(null);
  const [err, setErr] = useState('');

  async function poll() {
    try {
      const res = await fetch('/api/live', {cache: 'no-store'});
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setLive(await res.json());
      setErr('');
    } catch {
      setErr('Unable to reach /api/live');
    }
  }

  useEffect(() => {
    void poll();
    const timer = window.setInterval(poll, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const s = live?.summary;
  const lockedPct = s && s.total_equity > 0 ? (s.total_locked_capital / s.total_equity) * 100 : null;

  return (
    <div className="desk-stack">
      {/* Strict Read-Only Safety Banner */}
      <section className="readonly-banner" role="status">
        <div className="readonly-left">
          <span className="lock-pill">READ-ONLY · NO ORDER ACTIONS</span>
          <span>
            Live Zerodha Kite account monitor — strictly passive observation (zero buy, sell, cancel, or exit controls).
          </span>
        </div>
        <span className={`avail-badge ${live?.connected ? 'ok' : 'off'}`}>
          {err || live?.status || 'Connecting to /api/live…'}
        </span>
      </section>

      {/* 5-Card Real Capital & P&L KPI Strip */}
      <section className="kpi-grid kpi-5" aria-label="Real account summary">
        <div className="kpi-card">
          <span className="kpi-label">Total Capital Locked</span>
          <strong className="kpi-value">{s ? money(s.total_locked_capital) : '—'}</strong>
          <span className="kpi-sub">
            {s && lockedPct !== null ? `${lockedPct.toFixed(1)}% of ${money(s.total_equity)} equity` : 'Used margin / open notional'}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Available Free Cash</span>
          <strong className="kpi-value">{s ? money(s.available_cash) : '—'}</strong>
          <span className="kpi-sub">Zerodha Equity live balance</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Running Open MTM</span>
          <strong className={`kpi-value ${pnlColor(s?.running_unrealized)}`}>
            {s ? moneySigned(s.running_unrealized) : '—'}
          </strong>
          <span className="kpi-sub">{s ? `${s.running_count} open live positions` : '—'}</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Exited Realized P&amp;L</span>
          <strong className={`kpi-value ${pnlColor(s?.exited_realized)}`}>
            {s ? moneySigned(s.exited_realized) : '—'}
          </strong>
          <span className="kpi-sub">
            {s ? `${s.exited_count} exited · Net Day ${moneySigned(s.total_day_pnl)}` : '—'}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Order Queue</span>
          <strong className="kpi-value">{s ? `${s.queued_count} Queued` : '—'}</strong>
          <span className="kpi-sub">
            {s ? `${s.running_count} running · ${s.exited_count} exited · ${s.rejected_count} rejected` : 'Auto-refreshing every 5s'}
          </span>
        </div>
      </section>

      {/* 1. Queued / Pending Orders (AMO, SL, Trigger Pending) */}
      <section className="panel">
        <div className="engine-head">
          <div className="engine-title">
            <span className="engine-tag">QUEUE</span>
            <h3>Queued &amp; Pending Orders</h3>
            <span className="schedule-text">AMO · Trigger Pending · Broker SL · Open Orders</span>
          </div>
          <span className="basket-meta">{live?.queued_orders.length ?? 0} orders</span>
        </div>

        {live && live.queued_orders.length > 0 ? (
          <div className="table-wrap">
            <table className="desk-table">
              <thead>
                <tr>
                  <th>Time (IST)</th>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th>Product</th>
                  <th>Type / Variety</th>
                  <th className="num">Qty (Fill/Tot)</th>
                  <th className="num">Limit Price</th>
                  <th className="num">Trigger</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {live.queued_orders.map(o => (
                  <tr key={o.order_id}>
                    <td className="num">{istTime(o.timestamp) || o.timestamp.slice(11, 19)}</td>
                    <td className="sym-cell"><strong>{o.symbol}</strong></td>
                    <td><span className={`side-pill side-${o.side.toLowerCase()}`}>{o.side}</span></td>
                    <td><span className="engine-tag">{o.product}</span></td>
                    <td>{o.order_type} · {o.variety.toUpperCase()}</td>
                    <td className="num">{o.filled_qty}/{o.qty}</td>
                    <td className="num">{o.price > 0 ? money(o.price) : 'MKT'}</td>
                    <td className="num">{o.trigger_price > 0 ? money(o.trigger_price) : '—'}</td>
                    <td><span className="status-pill st-open">{o.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-state">No queued or pending orders in Zerodha Kite right now.</p>
        )}
      </section>

      {/* 2. Running Open Positions */}
      <section className="panel">
        <div className="engine-head">
          <div className="engine-title">
            <span className="engine-tag">RUNNING</span>
            <h3>Running Live Positions</h3>
          </div>
          <strong className={`num ${pnlColor(s?.running_unrealized)}`}>
            {s && s.running_count > 0 ? moneySigned(s.running_unrealized) : '0 open'}
          </strong>
        </div>

        {live && live.running_positions.length > 0 ? (
          <div className="table-wrap">
            <table className="desk-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Product</th>
                  <th>Side</th>
                  <th className="num">Qty</th>
                  <th className="num">Avg Price</th>
                  <th className="num">Live LTP</th>
                  <th className="num">Notional Locked</th>
                  <th className="num">Return %</th>
                  <th className="num">Live MTM (₹)</th>
                </tr>
              </thead>
              <tbody>
                {live.running_positions.map(p => (
                  <tr key={`${p.symbol}-${p.product}`}>
                    <td className="sym-cell"><strong>{p.symbol}</strong></td>
                    <td><span className="engine-tag">{p.product}</span></td>
                    <td><span className={`side-pill side-${p.side === 'LONG' ? 'buy' : 'sell'}`}>{p.side}</span></td>
                    <td className="num">{p.qty}</td>
                    <td className="num">{money(p.avg_price)}</td>
                    <td className="num">{money(p.ltp)}</td>
                    <td className="num">{money(p.notional)}</td>
                    <td className={`num bold ${pnlColor(p.pnl_pct)}`}>
                      {p.pnl_pct > 0 ? '+' : ''}{p.pnl_pct.toFixed(2)}%
                    </td>
                    <td className={`num bold ${pnlColor(p.pnl)}`}>{moneySigned(p.pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-state">No active running positions right now.</p>
        )}
      </section>

      {/* 3. Exited / Closed Positions */}
      <section className="panel">
        <div className="engine-head">
          <div className="engine-title">
            <span className="engine-tag">EXITED</span>
            <h3>Exited Today (Realized)</h3>
          </div>
          <strong className={`num ${pnlColor(s?.exited_realized)}`}>
            {s && s.exited_count > 0 ? moneySigned(s.exited_realized) : '0 exited'}
          </strong>
        </div>

        {live && live.exited_positions.length > 0 ? (
          <div className="table-wrap">
            <table className="desk-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Product</th>
                  <th className="num">Closed Qty</th>
                  <th className="num">Buy Avg</th>
                  <th className="num">Sell Avg</th>
                  <th className="num">LTP</th>
                  <th className="num">Realized P&amp;L (₹)</th>
                </tr>
              </thead>
              <tbody>
                {live.exited_positions.map(p => (
                  <tr key={`${p.symbol}-${p.product}`}>
                    <td className="sym-cell"><strong>{p.symbol}</strong></td>
                    <td><span className="engine-tag">{p.product}</span></td>
                    <td className="num">{p.closed_qty}</td>
                    <td className="num">{money(p.buy_price)}</td>
                    <td className="num">{money(p.sell_price)}</td>
                    <td className="num">{money(p.ltp)}</td>
                    <td className={`num bold ${pnlColor(p.realized_pnl)}`}>{moneySigned(p.realized_pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-state">No exited real-money positions recorded today.</p>
        )}
      </section>

      {/* Paper vs Real Broker Fill Slippage Audit */}
      {(() => {
        const paperMap = new Map<string, {book: string; side: string; entry: number; exit: number | null}>();
        for (const eng of v2 ?? []) {
          for (const b of eng.baskets) {
            for (const t of b.trades) {
              if (t.entry !== null && !paperMap.has(t.symbol)) {
                paperMap.set(t.symbol, {book: b.book, side: t.side, entry: t.entry, exit: t.exit});
              }
            }
          }
        }
        const matched = (live?.running_positions ?? [])
          .filter(p => paperMap.has(p.symbol))
          .map(p => {
            const pp = paperMap.get(p.symbol)!;
            const sign = p.side === 'SHORT' ? -1 : 1;
            const slipBp = pp.entry > 0 ? sign * ((p.avg_price - pp.entry) / pp.entry) * 10000 : 0;
            return {symbol: p.symbol, side: p.side, book: pp.book, paperEntry: pp.entry, realEntry: p.avg_price, slipBp};
          });
        const avgSlip = matched.length ? matched.reduce((a, r) => a + r.slipBp, 0) / matched.length : null;
        return (
          <section className="panel">
            <div className="engine-head">
              <div>
                <h3>Paper vs. Real Broker Fill Slippage Audit</h3>
                <span className="basket-meta">Matches today&apos;s live Zerodha fills against V3/V2 paper entries by symbol</span>
              </div>
              <strong className={`num ${pnlColor(avgSlip !== null ? -avgSlip : null)}`}>
                {avgSlip !== null ? `Avg Slippage: ${bps(avgSlip)}` : '0 matched live fills today'}
              </strong>
            </div>
            {matched.length > 0 ? (
              <div className="table-wrap">
                <table className="desk-table">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Side</th>
                      <th>Paper Book</th>
                      <th className="num">Paper Entry</th>
                      <th className="num">Real Avg Fill</th>
                      <th className="num">Slippage (bp)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matched.map(r => (
                      <tr key={r.symbol}>
                        <td className="sym-cell"><strong>{r.symbol}</strong></td>
                        <td><span className={`side-pill side-${r.side === 'SHORT' ? 'sell' : 'buy'}`}>{r.side}</span></td>
                        <td>{r.book}</td>
                        <td className="num">{money(r.paperEntry)}</td>
                        <td className="num">{money(r.realEntry)}</td>
                        <td className={`num bold ${pnlColor(-r.slipBp)}`}>{bps(r.slipBp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty-state">No overlapping live Zerodha &amp; paper positions today — once your ₹25k live ramp starts, exact broker fill slippage (bp) appears here automatically.</p>
            )}
          </section>
        );
      })()}

      {/* 4. Completed / Cancelled / Rejected Order Audit Log */}
      <details className="panel" open={(live?.order_history.length ?? 0) > 0 && (live?.order_history.length ?? 0) <= 15}>
        <summary className="desk-basket-summary" style={{padding: 0}}>
          <div className="basket-summary-left">
            <span className="chevron" aria-hidden="true" />
            <div className="engine-title">
              <span className="engine-tag">AUDIT LOG</span>
              <h3>Completed, Cancelled &amp; Rejected Orders ({live?.order_history.length ?? 0})</h3>
            </div>
          </div>
        </summary>

        {live && live.order_history.length > 0 ? (
          <div className="table-wrap" style={{marginTop: 12}}>
            <table className="desk-table">
              <thead>
                <tr>
                  <th>Time (IST)</th>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th>Product</th>
                  <th>Type</th>
                  <th className="num">Qty</th>
                  <th className="num">Avg Fill</th>
                  <th>Status</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {live.order_history.map(o => (
                  <tr key={o.order_id}>
                    <td className="num">{istTime(o.timestamp) || o.timestamp.slice(11, 19)}</td>
                    <td className="sym-cell"><strong>{o.symbol}</strong></td>
                    <td><span className={`side-pill side-${o.side.toLowerCase()}`}>{o.side}</span></td>
                    <td><span className="engine-tag">{o.product}</span></td>
                    <td>{o.order_type}</td>
                    <td className="num">{o.filled_qty}/{o.qty}</td>
                    <td className="num">{o.average_price > 0 ? money(o.average_price) : '—'}</td>
                    <td>
                      <span className={`status-pill ${o.status === 'COMPLETE' ? 'st-closed' : o.status === 'REJECTED' ? 'st-rej' : 'st-other'}`}>
                        {o.status}
                      </span>
                    </td>
                    <td className="note-cell" title={o.status_message}>{o.status_message || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-state" style={{marginTop: 10}}>No completed or rejected orders today.</p>
        )}
      </details>
    </div>
  );
}
