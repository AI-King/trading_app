import {useState} from 'react';
import type {FormEvent} from 'react';
import type {Snapshot, StrategyGroup, Trade} from '../types';
import {ENABLE_KOTAK_UI, strategyGroups} from '../types';
import {bps, istTime, marketSessionNow, money, moneySigned, pnlColor, sessionDefault, strategyGroup} from '../utils';

type Props = {
  data: Snapshot;
  onRefresh: () => Promise<void>;
  onOpenV1: () => void;
};

export function OpeningDesk({data, onRefresh, onOpenV1}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [k, setK] = useState(5);
  const [category, setCategory] = useState('Top 500');
  const [selected, setSelected] = useState<number | null>(null);
  const [dayFilter, setDayFilter] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [prediction, setPrediction] = useState<Trade | null>(null);
  const [fillMethod, setFillMethod] = useState<'last' | 'book'>('last');
  const [broker, setBroker] = useState<'zerodha' | 'kotak'>('zerodha');
  const [group, setGroup] = useState<StrategyGroup>('All');

  const kotak = broker === 'kotak';
  const zerodhaBaskets = fillMethod === 'book' ? (data.book_baskets ?? []) : data.baskets;
  const kotakBaskets = (fillMethod === 'book' ? data.kotak_book_baskets : data.kotak_baskets) ?? [];
  const baskets = kotak ? kotakBaskets : zerodhaBaskets;

  const market = marketSessionNow();
  const today = market.day;
  const sessions = [...new Set([...(market.afterClose ? [today] : []), ...baskets.map(b => b.day)])];
  const visibleDay = sessions.includes(dayFilter) ? dayFilter : (sessions.includes(today) ? today : sessions[0]);
  const dayBaskets = baskets.filter(b => b.day === visibleDay);
  const openingEntriesOnly = market.afterClose && visibleDay === today;
  const matching = dayBaskets.filter(b => group === 'All' || strategyGroup(b) === group);
  const basketSections = (['Control', 'Optimized', 'Blended'] as const)
    .map(label => ({label, baskets: matching.filter(b => strategyGroup(b) === label)}))
    .filter(s => s.baskets.length > 0);
  const active = matching.find(b => b.id === selected) ?? matching[0];
  const brokerComparison = (['Zerodha', 'Kotak Neo'] as const).map((label, i) => ({
    label,
    basket: (i === 0 ? zerodhaBaskets : kotakBaskets).find(b => b.id === active?.id),
  }));

  async function queue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || pending) return;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/baskets', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          day: fields.get('day'),
          leverage: fields.get('leverage'),
          fee: fields.get('fee'),
          category,
          k,
          source: file.name,
          csv: await file.text(),
        }),
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      setSelected(value.id);
      setDayFilter(String(fields.get('day')));
      setGroup('All');
      setPrediction(null);
      setMessage(`Queued ${k * 2} paper orders for broker comparison.`);
      await onRefresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to queue the basket.');
    } finally {
      setPending(false);
    }
  }

  function chooseFile(next: File | null) {
    setFile(next);
    if (!next) return;
    const match = next.name.match(/_K(\d+)_/i);
    if (match) setK(Number(match[1]));
    if (next.name.includes('_top500_')) setCategory('Top 500');
    else if (next.name.includes('_liq10_')) setCategory('Liquidity ≥ ₹10 Cr');
  }

  if (openingEntriesOnly) {
    return (
      <section className="panel">
        <div className="toolbar-head">
          <div>
            <h2>New Opening Positions</h2>
            <p className="muted-sub">Market closed · {kotak ? 'Kotak Neo' : 'Zerodha'} · {fillMethod === 'book' ? 'Order book' : 'Last price'}</p>
          </div>
          <label className="field-inline">
            <span>Session</span>
            <select value={visibleDay} onChange={e => setDayFilter(e.target.value)}>
              {sessions.map(d => <option key={d}>{d}</option>)}
            </select>
          </label>
        </div>
        {dayBaskets.some(b => b.trades.some(t => t.entry !== null && t.exit === null)) ? (
          <div className="basket-list">
            {dayBaskets.map(b => {
              const entries = b.trades.filter(t => t.entry !== null && t.exit === null);
              if (!entries.length) return null;
              return (
                <details className="desk-basket" key={b.id} open>
                  <summary className="desk-basket-summary">
                    <div className="basket-summary-left">
                      <span className="chevron" aria-hidden="true" />
                      <strong>{b.category} · K={b.k}</strong>
                    </div>
                    <span className="basket-meta">{entries.length} open legs</span>
                  </summary>
                  <div className="table-wrap">
                    <table className="desk-table">
                      <thead><tr><th>Symbol</th><th>Side</th><th className="num">Qty</th><th className="num">Entry</th></tr></thead>
                      <tbody>
                        {entries.map(t => (
                          <tr key={t.symbol}>
                            <td className="sym-cell"><strong>{t.symbol}</strong></td>
                            <td><span className={`side-pill side-${t.side.toLowerCase()}`}>{t.side}</span></td>
                            <td className="num">{t.qty}</td>
                            <td className="num">{money(t.entry)}<small className="cell-ts">{istTime(t.entry_at)}</small></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              );
            })}
          </div>
        ) : (
          <p className="empty-state">No new open positions in opening baskets today.</p>
        )}
        <button type="button" className="text-btn" onClick={onOpenV1}>Switch to System V1 multi-clock →</button>
      </section>
    );
  }

  return (
    <div className="desk-stack">
      <section className="panel toolbar-panel">
        <div className="toolbar-head">
          <div>
            <h2>Opening Baskets &amp; Broker Comparison</h2>
            <p className="muted-sub">
              {kotak
                ? (data.kotak_last_quote ? `Kotak quote ${new Date(data.kotak_last_quote).toLocaleString('en-IN', {timeZone: 'Asia/Kolkata'})} IST` : 'Waiting for Kotak market data')
                : `${data.feed}${data.checked_at ? ` · Checked ${istTime(data.checked_at)} IST` : ''}`}
            </p>
          </div>
          <div className="toolbar-controls">
            {ENABLE_KOTAK_UI && (
              <div className="field-inline">
                <span>Broker</span>
                <div className="seg-group">
                  <button type="button" aria-pressed={!kotak} onClick={() => { setBroker('zerodha'); setPrediction(null); }}>Zerodha</button>
                  <button type="button" aria-pressed={kotak} onClick={() => { setBroker('kotak'); setPrediction(null); }}>Kotak Neo</button>
                </div>
              </div>
            )}
            <div className="field-inline">
              <span>Fill Model</span>
              <div className="seg-group">
                <button type="button" aria-pressed={fillMethod === 'last'} onClick={() => { setFillMethod('last'); setPrediction(null); }}>LTP</button>
                <button type="button" aria-pressed={fillMethod === 'book'} onClick={() => { setFillMethod('book'); setPrediction(null); }}>Order Book</button>
              </div>
            </div>
            {sessions.length > 0 && (
              <label className="field-inline">
                <span>Session</span>
                <select value={visibleDay} onChange={e => { setDayFilter(e.target.value); setPrediction(null); }}>
                  {sessions.map(d => <option key={d}>{d}</option>)}
                </select>
              </label>
            )}
          </div>
        </div>

        {dayBaskets.length > 0 && (
          <div className="pill-filter-row" role="group" aria-label="Strategy group">
            {strategyGroups.map(f => (
              <button
                key={f}
                type="button"
                className={`filter-pill ${group === f ? 'active' : ''}`}
                onClick={() => { setGroup(f); setPrediction(null); }}
              >
                {f} <span>{dayBaskets.filter(b => f === 'All' || strategyGroup(b) === f).length}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {basketSections.length ? (
        basketSections.map(section => (
          <section className="panel" key={section.label}>
            <div className="engine-head">
              <h3>{section.label} Baskets</h3>
              <span className="basket-meta">{section.baskets.length} books</span>
            </div>
            <div className="opening-grid">
              {section.baskets.map(b => {
                const closedPnlVal = b.closed ? b.net : null;
                return (
                  <button
                    key={b.id}
                    type="button"
                    className={`opening-card ${active?.id === b.id ? 'active' : ''}`}
                    aria-pressed={active?.id === b.id}
                    onClick={() => { setSelected(b.id); setPrediction(null); }}
                  >
                    <div className="opening-card-top">
                      <strong>{b.category.replace(/^(OPT|BLEND) /, '')}</strong>
                      <span className="engine-tag">K={b.k}</span>
                    </div>
                    <span className="basket-meta">{b.entry_count}/{b.trades.length} filled · {b.closed} closed</span>
                    <div className="opening-metrics">
                      <div><small>Open P&amp;L</small><strong className={pnlColor(b.unrealized)}>{moneySigned(b.unrealized)}</strong></div>
                      <div><small>Closed Net</small><strong className={pnlColor(closedPnlVal)}>{moneySigned(closedPnlVal)}</strong></div>
                      <div><small>Entry Slip</small><strong>{bps(b.mean_slippage_bps)}</strong></div>
                    </div>
                    <div className="opening-foot">
                      <span>Margin {money(b.margin)}</span>
                      <strong>{b.closed && b.margin ? `${((100 * b.net) / b.margin).toFixed(2)}%` : '—'}</strong>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ))
      ) : (
        <section className="panel">
          <p className="empty-state">No opening baskets recorded for this session.</p>
        </section>
      )}

      {active && (
        <section className="panel" id="basket-stocks">
          <div className="engine-head">
            <div>
              <h3>{active.category} · K={active.k}</h3>
              <span className="basket-meta">{active.source} · {active.leverage}× leverage · {money(active.fee)}/fill</span>
            </div>
          </div>

          {ENABLE_KOTAK_UI && brokerComparison.every(item => item.basket) && (
            <div className="table-wrap" style={{marginBottom: 14}}>
              <table className="desk-table">
                <thead>
                  <tr><th>Broker Comparison</th>{brokerComparison.map(({label}) => <th className="num" key={label}>{label}</th>)}</tr>
                </thead>
                <tbody>
                  <tr><td>Entries</td>{brokerComparison.map(({label, basket}) => <td className="num" key={label}>{basket?.entry_count}/{basket?.trades.length}</td>)}</tr>
                  <tr><td>Mean Entry Slip</td>{brokerComparison.map(({label, basket}) => <td className="num" key={label}>{bps(basket?.mean_slippage_bps ?? null)}</td>)}</tr>
                  <tr><td>Open P&amp;L</td>{brokerComparison.map(({label, basket}) => <td className={`num bold ${pnlColor(basket?.unrealized)}`} key={label}>{moneySigned(basket?.unrealized)}</td>)}</tr>
                  <tr><td>Closed Net P&amp;L</td>{brokerComparison.map(({label, basket}) => <td className={`num bold ${pnlColor(basket?.closed ? basket.net : null)}`} key={label}>{moneySigned(basket?.closed ? basket.net : null)}</td>)}</tr>
                </tbody>
              </table>
            </div>
          )}

          <div className="table-wrap">
            <table className="desk-table">
              <thead>
                <tr>
                  <th>Symbol</th><th>Side</th><th className="num">Qty</th><th className="num">Score</th>
                  <th className="num">Entry</th><th className="num">Open</th><th className="num">Slip</th>
                  <th className="num">Mark</th><th className="num">Exit</th><th className="num">Open P&amp;L</th>
                  <th className="num">Net P&amp;L</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {active.trades.map(t => (
                  <tr key={t.symbol}>
                    <td className="sym-cell"><button type="button" className="text-btn" onClick={() => setPrediction(t)}>{t.symbol}</button></td>
                    <td><span className={`side-pill side-${t.side.toLowerCase()}`}>{t.side}</span></td>
                    <td className="num">{t.qty}</td>
                    <td className="num">{t.score?.toFixed(3) ?? '—'}</td>
                    <td className="num">{money(t.entry)}<small className="cell-ts">{istTime(t.entry_at)}</small></td>
                    <td className="num">{money(t.session_open)}</td>
                    <td className="num">{bps(t.slippage_bps)}</td>
                    <td className="num">{money(t.mark)}</td>
                    <td className="num">{money(t.exit)}</td>
                    <td className={`num bold ${pnlColor(t.unrealized)}`}>{moneySigned(t.unrealized)}</td>
                    <td className={`num bold ${pnlColor(t.net)}`}>{moneySigned(t.net)}</td>
                    <td><span className="status-pill st-other">{t.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {prediction && (
        <section className="panel">
          <div className="engine-head">
            <h3>{prediction.symbol} Model Features</h3>
            <button type="button" className="text-btn" onClick={() => setPrediction(null)}>Close ✕</button>
          </div>
          <div className="kv-grid">
            {Object.entries(prediction.prediction).filter(([, v]) => v).map(([key, val]) => (
              <div className="kv-item" key={key}><span>{key}</span><strong>{val}</strong></div>
            ))}
          </div>
        </section>
      )}

      {data.read_only === false && (
        <details className="panel" id="basket-upload">
          <summary className="desk-basket-summary">
            <div className="basket-summary-left"><span className="chevron" aria-hidden="true" /><strong>Queue a New Opening Basket CSV</strong></div>
          </summary>
          <form className="queue-form" onSubmit={queue}>
            <label>Champion picks CSV<input required type="file" accept=".csv,text/csv" onChange={e => chooseFile(e.target.files?.[0] ?? null)} /></label>
            <div className="queue-row">
              <label>Session (IST)<input required type="date" name="day" defaultValue={sessionDefault()} /></label>
              <label>Category<input required value={category} onChange={e => setCategory(e.target.value)} maxLength={60} /></label>
              <label>K per side<input required type="number" min={1} max={100} value={k} onChange={e => setK(Number(e.target.value))} /></label>
              <label>Leverage<input required type="number" name="leverage" min={1} max={5} step=".1" defaultValue={5} /></label>
              <label>Fee / fill (₹)<input required type="number" name="fee" min={0} step=".01" defaultValue={0} /></label>
            </div>
            <button className="primary-btn" disabled={!file || pending}>{pending ? 'Queuing…' : 'Queue Paper Orders'}</button>
            {message && <p className="positive">{message}</p>}
            {error && <p className="negative">{error}</p>}
          </form>
        </details>
      )}
    </div>
  );
}
