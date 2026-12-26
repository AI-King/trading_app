import {useEffect, useState} from 'react';
import type {FormEvent} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import {btstReplay} from './btstReplay';

type Trade = {
  symbol: string; side: 'BUY' | 'SELL'; qty: number; score: number | null;
  reference: number; entry: number | null; exit: number | null; margin: number;
  net: number | null; status: string; entry_at: string | null; exit_at: string | null;
  session_open: number | null; slippage_bps: number | null; entry_delay_s: number | null;
  mark: number | null; mark_at: string | null; unrealized: number | null;
  prediction: Record<string, string>;
};
type Basket = {
  id: number; day: string; category: string; k: number; source: string;
  leverage: number; fee: number; margin: number; net: number; gross: number;
  entry_count: number; closed: number; trades: Trade[];
  unrealized: number | null; mean_slippage_bps: number | null;
};
type Snapshot = {
  multiclock?: ClockBasket[] | null;
  v2?: V2Engine[];
  clock_quote_status?: string;
  baskets: Basket[]; book_baskets?: Basket[]; kotak_baskets?: Basket[]; kotak_book_baskets?: Basket[];
  kotak_last_quote?: string | null; feed: string; checked_at: string | null; read_only?: boolean;
};
type V2Trade = {
  trade_id: number; symbol: string; side: 'BUY' | 'SELL'; weight: number;
  entry: number | null; book_entry: number | null; exit: number | null; book_exit: number | null;
  entry_ts: string | null; exit_ts: string | null; net_bp: number | null; l5_net_bp: number | null;
  mark?: number; book_mark?: number; mark_at?: string; open_net_bp?: number; open_l5_net_bp?: number;
};
type V2Basket = {
  id: number; day: string; planned_exit_day: string; book: string; status: string;
  basket_net_bp: number | null; basket_l5_net_bp: number | null; trades: V2Trade[];
};
type V2Engine = {engine: string; available: boolean; baskets: V2Basket[]};
const v2Books: Record<string, {label: string; schedule: string; books: string[]}> = {
  short: {label: 'CL99 short-only MIS', schedule: '09:15 → 15:15', books: [
    'V2_0915_ShortOnly_Top500_Equal', 'V2_0915_ShortOnly_Top500_Boltz',
    'V2_0915_ShortOnly_Top180_Equal', 'V2_0915_ShortOnly_Top180_Boltz',
  ]},
  wolfpack: {label: 'Wolf-Pack MIS', schedule: '10:30 → 15:15', books: [
    'V2_1030_WolfPack_NonFO_LS_K5', 'V2_1030_WolfPack_NonFO_ShortOnly_K5',
  ]},
  m3b: {label: 'M3b 5-tier BTST', schedule: '15:20 → next session 09:20', books: [
    'V2_Top500_M3b_Boltz', 'V2_Top750_M3b_Boltz', 'V2_Top1000_M3b_Boltz',
    'V2_Top1500_excl2k_M3b_Boltz', 'V2_Top2000_incl2k_M3b_Boltz',
  ]},
};
function v2BookName(name: string) {
  return name.replace(/^V2_(?:0915_|1030_)?/, '').replace(/_/g, ' ');
}
function V2Results({engines, quoteStatus, shortOnly = false}: {engines?: V2Engine[]; quoteStatus?: string; shortOnly?: boolean}) {
  const [session, setSession] = useState('');
  const [filter, setFilter] = useState('');
  const [book, setBook] = useState(false);
  const [capital, setCapital] = useState(() => {
    try { return localStorage.getItem('v2-paper-capital') || '200000'; }
    catch { return '200000'; }
  });
  const capitalValue = Number(capital);
  const validCapital = Number.isFinite(capitalValue) && capitalValue > 0;
  function returnLabel(value: number | null, weight = 1) {
    if (value === null) return '—';
    return validCapital ? `${bps(value)} (${money(capitalValue * weight * value / 10000)})` : bps(value);
  }
  const market = marketSessionNow();
  const days = [...new Set([market.day, ...(engines ?? []).flatMap(e => e.baskets.flatMap(b =>
    [b.day, ...b.trades.flatMap(t => t.exit_ts ? [t.exit_ts.slice(0,10)] : [])]))])].sort().reverse();
  const day = days.includes(session) ? session : market.day;
  const entriesOnly = market.afterClose && day === market.day;
  return <section className="panel clock-panel">
    <div className="section-head"><div><h2>{shortOnly ? 'V2 short-only paper trades' : 'System V2 paper trading'}</h2><p className="brand-context">Weighted net returns in basis points · IST</p></div>
      <label className="control-field">Session<select value={day} onChange={e => setSession(e.target.value)}>
        {days.map(d => <option key={d}>{d}</option>)}</select></label>
    </div>
    {entriesOnly ? <p className="clock-close-note">Market closed · Today’s new overnight positions</p> :
      <div className="clock-mark-toolbar">
        <div className="fill-methods" role="group" aria-label="V2 valuation">
          <button aria-pressed={!book} onClick={() => setBook(false)}>LTP net</button>
          <button aria-pressed={book} onClick={() => setBook(true)}>L5 net</button>
        </div>
        <small role="status">{quoteStatus ?? 'Waiting for quotes'}{book ? ' · Best bid/ask estimate' : ''}</small>
      </div>}
    {!entriesOnly && <label className="control-field v2-filter">Paper capital per basket (₹)
      <input type="number" min="1" step="1000" inputMode="numeric" value={capital}
        onChange={e => {
          setCapital(e.target.value);
          if (Number(e.target.value) > 0) {
            try { localStorage.setItem('v2-paper-capital', e.target.value); } catch { /* Device storage may be unavailable. */ }
          }
        }}/>
    </label>}
    <label className="control-field v2-filter">Engine<select value={filter} onChange={e => setFilter(e.target.value)}>
      <option value="">All engines</option>{Object.entries(v2Books).filter(([key]) => !shortOnly || key !== 'm3b').map(([key, info]) => <option key={key} value={key}>{info.label}</option>)}
    </select></label>
    {Object.entries(v2Books).filter(([key]) => (!filter || filter === key) && (!shortOnly || key !== 'm3b')).map(([key, info]) => {
      const engine = engines?.find(e => e.engine === key);
      const matching = (engine?.baskets ?? []).filter(b => b.day === day ||
        b.trades.some(t => t.exit_ts?.slice(0,10) === day) || (b.status === 'OPEN' && b.day < day && b.planned_exit_day >= day))
        .filter(b => !shortOnly || b.book.includes('ShortOnly'));
      const baskets = entriesOnly ? matching.map(b => ({...b, trades: b.trades.filter(t =>
        t.entry !== null && t.exit === null && t.entry_ts?.slice(0,10) === day)})).filter(b => b.trades.length) : matching;
      if (entriesOnly && baskets.length === 0) return null;
      const pending = !entriesOnly && day === market.day ? info.books.filter(name => (!shortOnly || name.includes('ShortOnly')) && !matching.some(b => b.book === name)) : [];
      return <section className="v2-engine" key={key}>
        <div className="section-head"><div><h3>{info.label}</h3><small>{info.schedule}</small></div>
          <small>{engine?.available ? baskets.length + ' baskets' : 'Ledger unavailable'}</small></div>
        {baskets.map(b => {
          const entered = b.trades.filter(t => t.entry !== null);
          const open = entered.filter(t => t.exit === null);
          const valued = open.filter(t => (book ? t.open_l5_net_bp : t.open_net_bp) !== undefined);
          const pnl = valued.length ? valued.reduce((sum, t) => sum + t.weight * (book ? t.open_l5_net_bp! : t.open_net_bp!), 0) : null;
          const closed = book ? b.basket_l5_net_bp : b.basket_net_bp;
          return <details className="clock-basket" key={b.id}><summary>
            <div className="clock-heading"><strong>{v2BookName(b.book)}</strong></div>
            <small className="clock-planned">{b.day} → {b.planned_exit_day}</small>
            <small className="clock-count">{entered.length}/{b.trades.length} entered · {b.status.replace(/_/g,' ')}</small>
            {!entriesOnly && open.length > 0 && <span className="clock-pnl">Unrealized <strong className={pnlColor(pnl)}>{returnLabel(pnl)}</strong><small>{valued.length}/{open.length} priced</small></span>}
            {!entriesOnly && closed !== null && <span className="clock-pnl">Realized <strong className={pnlColor(closed)}>{returnLabel(closed)}</strong></span>}
          </summary>
          <div className="v2-trades">{b.trades.map(t => {
            const ret = t.exit !== null ? (book ? t.l5_net_bp : t.net_bp) : (book ? t.open_l5_net_bp : t.open_net_bp) ?? null;
            return <details className="clock-mobile-trade v2-trade" key={t.trade_id}><summary>
              <span><strong>{t.symbol}</strong><small>{t.side} · {(t.weight * 100).toFixed(1)}% weight</small></span>
              <span><strong className={entriesOnly ? '' : pnlColor(ret)}>{entriesOnly ? money(t.entry) : returnLabel(ret, t.weight)}</strong><small>{entriesOnly ? 'Entry' : t.exit !== null ? 'Realized net' : 'Unrealized net'}</small></span>
            </summary><dl>
              <div><dt>Entry (LTP / open)</dt><dd>{money(t.entry)}<small>{t.entry_ts}</small></dd></div>
              <div><dt>Entry (book)</dt><dd>{money(t.book_entry)}</dd></div>
              {!entriesOnly && <>
                <div><dt>{book ? 'Best exit quote' : 'LTP quote'}</dt><dd>{money((book ? t.book_mark : t.mark) ?? null)}<small>{istTime(t.mark_at ?? null)}</small></dd></div>
                <div><dt>Exit ({book ? 'book' : 'LTP'})</dt><dd>{money(book ? t.book_exit : t.exit)}<small>{t.exit_ts}</small></dd></div>
              </>}
            </dl></details>;
          })}</div></details>;
        })}
        {pending.map(name => <div className="v2-pending" key={name}><span>{v2BookName(name)}</span><small>{engine?.available ? 'Awaiting basket' : 'Unavailable'}</small></div>)}
        {!baskets.length && !pending.length && <p className="empty">No baskets for this session.</p>}
      </section>;
    })}
    {entriesOnly && !engines?.some(e => e.baskets.some(b => (!filter || e.engine === filter) && (!shortOnly || b.book.includes('ShortOnly')) && b.trades.some(t =>
      t.entry !== null && t.exit === null && t.entry_ts?.slice(0,10) === day))) && <p className="empty">No new open V2 positions recorded today.</p>}
  </section>;
}
type ClockTrade = {
  symbol: string; side: string; qty: number; entry_price: number | null; exit_price: number | null;
  entry_at: string | null; exit_at: string | null; guardrail_note: string | null;
  mark?: number; mark_at?: string;
  book_mark?: number; book_mark_at?: string;
};
type ClockBasket = {
  id: number; trade_day: string; clock_tag: string; name: string;
  planned_entry_ist: string; planned_exit_ist: string; trades: ClockTrade[];
};
const clockNames: Record<string, string> = {
  BTST_EXIT_0920: 'Overnight BTST exit', MIS_0920: 'Delayed open',
  MIS_1200: 'Midday', MIS_1330: 'Late-day drift', BTST_ENTRY_1520: 'Overnight BTST entry',
  BTST_ENTRY_1505: 'BTST 15:05',
  FO_LS_1520: 'F&O long/short 15:20',
  FO_OPT_ATM_1520: 'F&O ATM options 15:20',
  FO_OPT_ITM_1520: 'F&O ITM options 15:20',
  MORNING_MIS_0915: 'Morning MIS 09:15',
};
function closedPnl(t: ClockTrade) {
  if (t.entry_price === null || t.exit_price === null) return null;
  return (t.exit_price - t.entry_price) * t.qty * (t.side === 'SELL' ? -1 : 1);
}
function openPnl(t: ClockTrade, book: boolean) {
  const mark = book ? t.book_mark : t.mark;
  if (t.exit_price !== null || t.entry_price === null || mark === undefined) return null;
  return (mark - t.entry_price) * t.qty * (t.side === 'SELL' ? -1 : 1);
}
function clockBasketName(name: string) {
  return name.replace(/^\d{4}-\d{2}-\d{2}_/, '')
    .replace(/^live_\d{4}-\d{2}-\d{2}_(?:btst_\d{4}|next_morning_\d{4})_/, '')
    .replace(/_/g, ' ');
}
function marketSessionNow() {
  const now = new Date();
  return {
    day: now.toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'}),
    afterClose: now.toLocaleTimeString('en-GB', {timeZone: 'Asia/Kolkata', hour12: false}) >= '15:30:00',
  };
}
type HistoryLeg = {symbol: string; side: string; exitAt: string; pnl: number; bp?: number};
type HistoryBasket = {day: string; key: string; name: string; group: 'Opening' | 'V1' | 'V2'; legs: HistoryLeg[]};

function exitSession(stamp: string) {
  return /(?:Z|[+-]\d{2}:\d{2})$/.test(stamp)
    ? new Date(stamp).toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'})
    : stamp.slice(0, 10);
}

function HistoryResults({data}: {data: Snapshot}) {
  const market = marketSessionNow();
  const [session, setSession] = useState(market.day);
  const [broker, setBroker] = useState('zerodha');
  const [book, setBook] = useState(false);
  const [capital, setCapital] = useState(() => {
    try { return localStorage.getItem('v2-paper-capital') || '200000'; }
    catch { return '200000'; }
  });
  const capitalValue = Number(capital);
  const validCapital = Number.isFinite(capitalValue) && capitalValue > 0;
  const history = new Map<string, HistoryBasket>();
  const groups = ['Opening', 'V1', 'V2'] as const;
  function addLeg(group: HistoryBasket['group'], id: string, name: string, leg: HistoryLeg) {
    const day = exitSession(leg.exitAt);
    const key = `${day}:${group}:${id}`;
    if (!history.has(key)) history.set(key, {day, key, name, group, legs: []});
    history.get(key)!.legs.push(leg);
  }
  const opening = broker === 'kotak'
    ? (book ? data.kotak_book_baskets : data.kotak_baskets)
    : (book ? data.book_baskets : data.baskets);
  for (const b of opening ?? []) {
    for (const t of b.trades) {
      if (t.exit_at && t.net !== null && t.entry !== null && t.exit !== null) {
        addLeg('Opening', String(b.id), `${b.category} · K=${b.k}`, {symbol: t.symbol, side: t.side, exitAt: t.exit_at, pnl: t.net});
      }
    }
  }
  for (const b of data.multiclock ?? []) {
    for (const t of b.trades) {
      const pnl = closedPnl(t);
      if (t.exit_at && pnl !== null) {
        addLeg('V1', String(b.id), clockBasketName(b.name), {symbol: t.symbol, side: t.side, exitAt: t.exit_at, pnl});
      }
    }
  }
  for (const engine of data.v2 ?? []) {
    for (const b of engine.baskets) {
      for (const t of b.trades) {
        const ret = book ? t.l5_net_bp : t.net_bp;
        if (validCapital && t.exit_ts && t.entry !== null && t.exit !== null && ret !== null) {
          const bp = ret * t.weight;
          addLeg('V2', `${engine.engine}:${b.id}`, v2BookName(b.book), {
            symbol: t.symbol, side: t.side, exitAt: t.exit_ts, bp, pnl: bp * capitalValue / 10000,
          });
        }
      }
    }
  }
  const baskets = [...history.values()];
  const dates = [...new Set([market.day, ...baskets.map(b => b.day)])].sort().reverse();
  const day = dates.includes(session) ? session : market.day;
  const selected = baskets.filter(b => b.day === day);
  const sum = (rows: HistoryBasket[]) => rows.reduce((total, b) => total + b.legs.reduce((pnl, leg) => pnl + leg.pnl, 0), 0);
  const groupLabel = {Opening: 'Opening baskets · Net', V1: 'System V1 · Gross', V2: 'System V2 · Estimated net'};
  return <section className="panel history-panel">
    <div className="section-head"><div><h2>Profit history</h2><p className="brand-context">Realized paper results by exit date · IST</p></div>
      <label className="control-field">Date<select value={day} onChange={e => setSession(e.target.value)}>
        {dates.map(d => <option key={d} value={d}>{d === market.day ? `Today · ${d}` : d}</option>)}</select></label></div>
    <div className="history-controls">
      <label className="control-field">Opening broker<select value={broker} onChange={e => setBroker(e.target.value)}>
        <option value="zerodha">Zerodha</option><option value="kotak">Kotak Neo</option></select></label>
      <label className="control-field">Price model<select value={book ? 'book' : 'ltp'} onChange={e => setBook(e.target.value === 'book')}>
        <option value="ltp">LTP</option><option value="book">Order book</option></select></label>
      <label className="control-field history-capital">V2 capital / basket (₹)<input type="number" min="1" step="1000" value={capital}
        onChange={e => {
          setCapital(e.target.value);
          if (Number(e.target.value) > 0) {
            try { localStorage.setItem('v2-paper-capital', e.target.value); } catch { /* Storage may be unavailable. */ }
          }
        }}/></label>
    </div>
    {!validCapital && <p className="note">Enter positive V2 capital to include its rupee results.</p>}
    <div className="history-total">
      <small>{day === market.day ? 'Today’s' : day} realized paper P&L</small>
      <strong className={pnlColor(selected.length ? sum(selected) : null)}>{money(selected.length ? sum(selected) : null)}</strong>
      <small>{selected.length} baskets with exits · {selected.reduce((n,b) => n+b.legs.length,0)} closed positions</small>
    </div>
    <p className="note history-note">Total across independent simulated books. Opening and V2 use selected price model; V1 uses recorded gross results. V2 rupees depend on paper capital.</p>
    {groups.map(group => {
      const rows = selected.filter(b => b.group === group);
      if (!rows.length) return null;
      return <section className="history-group" key={group}>
        <div className="section-head"><h3>{groupLabel[group]}</h3><strong className={pnlColor(sum(rows))}>{money(sum(rows))}</strong></div>
        {rows.map(b => <details className="history-basket" key={b.key}><summary>
          <span><strong>{b.name}</strong><small>{b.legs.length} closed</small></span>
          <span><strong className={pnlColor(sum([b]))}>{money(sum([b]))}</strong>{group === 'V2' && <small>{bps(b.legs.reduce((n,t) => n+(t.bp ?? 0),0))}</small>}</span>
        </summary>
          <div className="history-legs">{b.legs.map((t,i) => <div className="history-leg" key={i}>
            <span>{t.symbol}<small>{t.side} · {exitSession(t.exitAt)} {/(?:Z|[+-]\d{2}:\d{2})$/.test(t.exitAt) ? istTime(t.exitAt) : t.exitAt.slice(11,19)}</small></span>
            <strong className={pnlColor(t.pnl)}>{money(t.pnl)}</strong>
          </div>)}</div>
        </details>)}
      </section>;
    })}
    {!selected.length && <p className="empty">No realized paper positions recorded for this date.</p>}
    <section className="history-group">
      <h3>Daily results</h3>
      {dates.map(d => {
        const rows = baskets.filter(b => b.day === d);
        return <button className="history-date" key={d} aria-pressed={day === d} onClick={() => setSession(d)}>
          <span>{d === market.day ? 'Today' : d}<small>{rows.length} baskets with exits</small></span>
          <strong className={pnlColor(rows.length ? sum(rows) : null)}>{money(rows.length ? sum(rows) : null)}</strong>
        </button>;
      })}
    </section>
  </section>;
}
function ClockResults({baskets, quoteStatus}: {baskets: Snapshot['multiclock']; quoteStatus?: string}) {
  const replayLink = window.location.hash === '#btst-replay';
  const [session, setSession] = useState(replayLink ? btstReplay.date : '');
  const [clock, setClock] = useState(replayLink ? 'BTST_ENTRY_1520' : '');
  const [book, setBook] = useState(false);
  const market = marketSessionNow();
  const days = [...new Set([market.day, ...(baskets ?? []).flatMap(b => [
    b.trade_day,
    ...b.trades.flatMap(t => t.exit_at ? [t.exit_at.slice(0, 10)] : []),
  ])])].sort().reverse();
  const day = days.includes(session) ? session : market.day;
  const entriesOnly = market.afterClose && day === market.day;
  const sessionBaskets = (baskets ?? []).filter(b => b.trade_day === day ||
    b.trades.some(t => t.exit_at?.slice(0, 10) === day));
  const today = entriesOnly ? sessionBaskets.map(b => ({
    ...b, trades: b.trades.filter(t => t.entry_price !== null && t.exit_price === null && t.entry_at?.slice(0, 10) === day),
  })).filter(b => b.trades.length > 0) : sessionBaskets;
  const clocks = [...new Set(today.map(b => b.clock_tag))];
  const currentClock = clocks.includes(clock) ? clock : '';
  return <section className="panel clock-panel"><div className="section-head">
    <div><h2>Multi-clock strategies</h2><p className="brand-context">Zerodha paper trading · All times IST</p></div>
    {days.length > 0 && <label className="control-field">Session<select value={day} onChange={e => setSession(e.target.value)}>
      {days.map(d => <option key={d}>{d}</option>)}</select></label>}
  </div>
  {entriesOnly ? <p className="clock-close-note">Market closed · Today’s new overnight positions</p> : <div className="clock-mark-toolbar">
    <div className="fill-methods" role="group" aria-label="Unrealized P&L marks">
      <button aria-pressed={!book} onClick={() => setBook(false)}>LTP</button>
      <button aria-pressed={book} onClick={() => setBook(true)}>Order book</button>
    </div>
    <small role="status">{quoteStatus ?? 'Waiting for quotes'}{book ? ' · Full-quantity exit price' : ''}</small>
  </div>}
  {!today.length && <p className="empty">{baskets ? entriesOnly ? 'No new open positions recorded today.' : 'No multi-clock baskets for this session.' : 'Waiting for the multi-clock ledger.'}</p>}
  {clocks.length > 0 && <label className="clock-mobile-filter control-field">Strategy
    <select value={currentClock} onChange={e => setClock(e.target.value)}>
      <option value="">All strategies ({today.length})</option>
      {clocks.map(tag => <option key={tag} value={tag}>{clockNames[tag] ?? tag} ({today.filter(b => b.clock_tag === tag).length})</option>)}
    </select>
  </label>}
  {clocks.length > 0 && <div className="fill-methods strategy-groups" role="group" aria-label="Multi-clock strategy">
    <button type="button" aria-pressed={!currentClock} onClick={() => setClock('')}>All strategies</button>
    {clocks.map(tag => <button type="button" key={tag} aria-pressed={currentClock === tag}
      onClick={() => setClock(tag)}>{clockNames[tag] ?? tag} <small>{today.filter(b => b.clock_tag === tag).length}</small></button>)}
  </div>}
  {today.filter(b => !currentClock || b.clock_tag === currentClock).map(b => {
    const replay = b.trade_day === btstReplay.date ? btstReplay.prices[b.id] : undefined;
    const recorded = b.trades.filter(t => t.entry_price !== null).length;
    const estimated = b.trades.filter(t => t.entry_price === null && replay?.[t.symbol] !== undefined).length;
    const closed = b.trades.map(closedPnl).filter((value): value is number => value !== null);
    const open = b.trades.map(t => openPnl(t, book)).filter((value): value is number => value !== null);
    const active = b.trades.filter(t => t.entry_price !== null && t.exit_price === null).length;
    const live = open.length ? open.reduce((a, n) => a + n, 0) : null;
    return <details className="clock-basket" key={b.id}><summary>
      <div className="clock-heading"><strong>{clockNames[b.clock_tag] ?? b.clock_tag}</strong>
        <span className="clock-full-name">{b.name}</span>
        <span className="clock-short-name">{clockBasketName(b.name)}</span></div>
      <small className="clock-planned">Planned {b.planned_entry_ist} → {b.planned_exit_ist}</small>
      {entriesOnly ? <small className="clock-count">{recorded} new open positions</small> : <>
      <small className="clock-count">{recorded}/{b.trades.length} filled · {closed.length} closed</small>
      {replay && <span className="clock-pnl">New-script replay <strong>{recorded + estimated}/{b.trades.length}</strong> <small>{estimated} LTP estimates</small></span>}
      {active > 0 && <span className="clock-pnl">Unrealized P&L <strong className={pnlColor(live)}>{live === null ? '—' : money(live)}</strong> <small>{open.length}/{active} open positions priced</small></span>}
      {closed.length > 0 && <span className="clock-pnl">Realized P&L <strong className={pnlColor(closed.reduce((a,n) => a+n,0))}>{money(closed.reduce((a,n) => a+n,0))}</strong></span>}
      </>}
    </summary>{replay && <p className="method-note note">Replay estimates use historical last traded prices. Available ask quantity was unverified.</p>}
    <div className="clock-mobile-trades">
      {b.trades.map((t,i) => {
        const realized = closedPnl(t);
        const pnl = realized ?? openPnl(t, book);
        return <details className="clock-mobile-trade" key={i}>
          <summary>
            <span><strong>{t.symbol}</strong><small>{t.side} · {t.qty} · {t.exit_price !== null ? 'Closed' : t.entry_price !== null ? 'Open' : 'Unfilled'}</small></span>
            {entriesOnly ? <span><strong>{money(t.entry_price)}</strong><small>Entry</small></span> :
              <span><strong className={pnlColor(pnl)}>{money(pnl)}</strong><small>{realized !== null ? 'Realized' : 'Open P&L'}</small></span>}
          </summary>
          <dl>
            <div><dt>Recorded entry</dt><dd>{money(t.entry_price)}<small>{t.entry_at}</small></dd></div>
            {!entriesOnly && <><div><dt>Exit</dt><dd>{money(t.exit_price)}<small>{t.exit_at}</small></dd></div>
            <div><dt>{book ? 'Book exit mark' : 'LTP'}</dt><dd>{money((book ? t.book_mark : t.mark) ?? null)}<small>{istTime((book ? t.book_mark_at : t.mark_at) ?? null)}</small></dd></div></>}
            {replay && <div><dt>Replay</dt><dd>{money(t.entry_price ?? replay[t.symbol] ?? null)}<small>{t.entry_price !== null ? 'Recorded' : replay[t.symbol] !== undefined ? 'LTP estimate' : ''}</small></dd></div>}
            {t.guardrail_note && <div><dt>Tracker note</dt><dd>{t.guardrail_note}</dd></div>}
          </dl>
        </details>;
      })}
    </div>
    <div className="scroll clock-desktop-trades"><table><thead><tr>{['Symbol','Side','Qty','Recorded entry',...(replay ? ['New-script replay'] : []),...(!entriesOnly ? [book ? 'Book exit mark' : 'LTP','Exit','Open P&L','Realized P&L'] : []),'Tracker note'].map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{b.trades.map((t,i) => <tr key={i}><td>{t.symbol}</td><td>{t.side}</td><td>{t.qty}</td>
        <td>{money(t.entry_price)}<small>{t.entry_at}</small></td>
        {replay && <td>{money(t.entry_price ?? replay[t.symbol] ?? null)}<small>{t.entry_price !== null ? 'Recorded' : replay[t.symbol] !== undefined ? 'LTP estimate' : ''}</small></td>}
        {!entriesOnly && <><td>{money((book ? t.book_mark : t.mark) ?? null)}<small>{istTime((book ? t.book_mark_at : t.mark_at) ?? null)}</small></td>
        <td>{money(t.exit_price)}<small>{t.exit_at}</small></td><td className={pnlColor(openPnl(t, book))}>{money(openPnl(t, book))}</td>
        <td className={pnlColor(closedPnl(t))}>{money(closedPnl(t))}</td></>}<td>{t.guardrail_note || '—'}</td></tr>)}</tbody>
    </table></div></details>;
  })}</section>;
}
type Theme = 'system' | 'light' | 'dark';
const strategyGroups = ['All', 'Control', 'Optimized', 'Blended'] as const;
type StrategyGroup = typeof strategyGroups[number];
function strategyGroup(basket: Basket): Exclude<StrategyGroup, 'All'> {
  if (basket.category.startsWith('OPT ')) return 'Optimized';
  if (basket.category.startsWith('BLEND ')) return 'Blended';
  return 'Control';
}

const themeKey = 'basket-trader-theme';
function savedTheme(): Theme {
  try {
    const saved = localStorage.getItem(themeKey);
    if (saved === 'system' || saved === 'light' || saved === 'dark') return saved;
  } catch { /* Storage may be blocked. Use the device theme. */ }
  return 'system';
}
const inr = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR', maximumFractionDigits: 2});
const money = (value: number | null) => value === null ? '—' : inr.format(value);
const bps = (value: number | null) => value === null ? '—' : `${value.toFixed(1)} bp`;
const pnlColor = (value: number | null) => value === null ? '' : value < 0 ? 'negative' : 'positive';
const istTime = (stamp: string | null) => stamp ? new Date(stamp).toLocaleTimeString('en-IN', {
  timeZone: 'Asia/Kolkata', hour12: false,
}) : '';
const sessionDefault = () => {
  const now = new Date();
  const day = new Date(now.toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'}) + 'T00:00:00Z');
  if (istTime(now.toISOString()) >= '09:15:00') day.setUTCDate(day.getUTCDate() + 1);
  while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
};

function App() {
  const [view, setView] = useState(() => window.location.hash === '#history' ? 'history' : window.location.hash === '#short-only' ? 'short' : window.location.hash === '#system-v2' ? 'v2' : marketSessionNow().afterClose || ['#multi-clock', '#btst-replay'].includes(window.location.hash) ? 'multi' : 'opening');
  const [data, setData] = useState<Snapshot>({baskets: [], feed: 'Connecting', checked_at: null});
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
  const [theme, setTheme] = useState<Theme>(savedTheme);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system'
        ? (preference.matches ? 'dark' : 'light') : theme;
      const background = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
    };
    apply();
    preference.addEventListener('change', apply);
    try { localStorage.setItem(themeKey, theme); } catch { /* Theme still applies for this visit. */ }
    return () => preference.removeEventListener('change', apply);
  }, [theme]);
  async function refresh() {
    try {
      const response = await fetch('/api/baskets', {cache: 'no-store'});
      if (!response.ok) throw Error();
      setData(await response.json());
    } catch {
      setData(previous => ({...previous, feed: 'Worker disconnected'}));
    }
  }
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, []);
  const kotak = broker === 'kotak';
  const zerodhaBaskets = fillMethod === 'book' ? (data.book_baskets ?? []) : data.baskets;
  const kotakBaskets = (fillMethod === 'book' ? data.kotak_book_baskets : data.kotak_baskets) ?? [];
  const baskets = kotak ? kotakBaskets : zerodhaBaskets;
  const market = marketSessionNow();
  const today = market.day;
  const sessions = [...new Set([...(market.afterClose ? [today] : []), ...baskets.map(basket => basket.day)])];
  const visibleDay = sessions.includes(dayFilter) ? dayFilter : (sessions.includes(today) ? today : sessions[0]);
  const dayBaskets = baskets.filter(basket => basket.day === visibleDay);
  const openingEntriesOnly = market.afterClose && visibleDay === today;
  const matching = dayBaskets.filter(basket => group === 'All' || strategyGroup(basket) === group);
  const basketSections = (['Control', 'Optimized', 'Blended'] as const).map(label => ({
    label,
    baskets: matching.filter(basket => strategyGroup(basket) === label),
  })).filter(section => section.baskets.length);
  const active = matching.find(basket => basket.id === selected) ?? matching[0];
  const brokerComparison = (['Zerodha', 'Kotak Neo'] as const).map((label, index) => ({
    label,
    basket: (index === 0 ? zerodhaBaskets : kotakBaskets).find(basket => basket.id === active?.id),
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
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({day: fields.get('day'), leverage: fields.get('leverage'),
          fee: fields.get('fee'), category, k, source: file.name, csv: await file.text()}),
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      setSelected(value.id);
      setDayFilter(String(fields.get('day')));
      setGroup('All');
      setPrediction(null);
      setMessage(`Queued ${k * 2} paper orders for the broker comparison.`);
      await refresh();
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

  function selectBasket(id: number) {
    setSelected(id);
    setPrediction(null);
    requestAnimationFrame(() => document.getElementById('basket-stocks')?.scrollIntoView({block:'start'}));
  }

  return <main>
    <header className="masthead">
      <div className="brand">
        <img src="/icons/basket-192.png" alt="" className="brand-icon"/>
        <div><h1>Basket Trader</h1><p className="brand-context">Paper trading</p></div>
      </div>
      <label className="theme-select">Theme
        <select aria-label="Theme" value={theme} onChange={event => setTheme(event.target.value as Theme)}>
          <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
      </label>
    </header>
    <div className="results">
      <div className="fill-methods app-navigation" role="group" aria-label="Strategy schedule">
        <button aria-pressed={view === 'opening'} onClick={() => setView('opening')}>Opening baskets</button>
        <button aria-pressed={view === 'multi'} onClick={() => setView('multi')}>System V1</button>
        <button aria-pressed={view === 'v2'} onClick={() => setView('v2')}>System V2</button>
        <button aria-pressed={view === 'short'} onClick={() => setView('short')}>Short-only</button>
        <button aria-pressed={view === 'history'} onClick={() => setView('history')}>History</button>
      </div>
      {view === 'history' ? <HistoryResults data={data}/> : view === 'short' ? <V2Results key="short" engines={data.v2} quoteStatus={data.clock_quote_status} shortOnly/> : view === 'v2' ? <V2Results key="v2" engines={data.v2} quoteStatus={data.clock_quote_status}/> : view === 'multi' ? <ClockResults baskets={data.multiclock} quoteStatus={data.clock_quote_status}/> : openingEntriesOnly ?
        <section className="panel">
          <div className="section-head"><h2>New open positions</h2>
            <label className="control-field">Session<select value={visibleDay} onChange={e => setDayFilter(e.target.value)}>
              {sessions.map(day => <option key={day}>{day}</option>)}
            </select></label>
          </div>
          <p className="clock-close-note">Market closed · {kotak ? 'Kotak Neo' : 'Zerodha'} · {fillMethod === 'book' ? 'Order book' : 'Last price'}</p>
          {dayBaskets.some(b => b.trades.some(t => t.entry !== null && t.exit === null)) ? dayBaskets.map(b => {
            const entries = b.trades.filter(t => t.entry !== null && t.exit === null);
            return entries.length > 0 && <details className="clock-basket" key={b.id}>
              <summary><strong>{b.category} · K={b.k}</strong><small>{entries.length} open positions</small></summary>
              <div className="scroll"><table><thead><tr><th>Symbol</th><th>Side</th><th>Qty</th><th>Entry</th></tr></thead>
                <tbody>{entries.map(t => <tr key={t.symbol}><td>{t.symbol}</td><td>{t.side}</td><td>{t.qty}</td>
                  <td>{money(t.entry)}<small>{istTime(t.entry_at)}</small></td></tr>)}</tbody></table></div>
            </details>;
          }) : <p className="empty">No new open positions in opening baskets today.</p>}
          <button type="button" className="link" onClick={() => setView('multi')}>View multi-clock entries</button>
        </section> : <>
      <section className="panel" id="basket-comparison">
        <div className="section-head">
          <h2>Session results</h2>
          {data.read_only === false && <a className="link" href="#basket-upload" onClick={() => {
            const upload = document.getElementById('basket-upload') as HTMLDetailsElement | null;
            if (upload) upload.open = true;
          }}>Queue a basket ↓</a>}
        </div>
        <div className="results-toolbar">
          <div className="control-field">
            <span id="broker-label">Broker</span>
            <div className="fill-methods" role="group" aria-labelledby="broker-label">
              <button type="button" aria-pressed={!kotak} onClick={() => {setBroker('zerodha');setPrediction(null);}}>Zerodha</button>
              <button type="button" aria-pressed={kotak} onClick={() => {setBroker('kotak');setPrediction(null);}}>Kotak Neo</button>
            </div>
          </div>
          <div className="control-field">
            <span id="fill-label">Fill model</span>
            <div className="fill-methods" role="group" aria-labelledby="fill-label">
              <button type="button" aria-pressed={fillMethod === 'last'} onClick={() => {setFillMethod('last');setPrediction(null);}}>Last price</button>
              <button type="button" aria-pressed={fillMethod === 'book'} onClick={() => {setFillMethod('book');setPrediction(null);}}>Order book</button>
            </div>
          </div>
          {sessions.length > 0 && <label className="control-field">Session (IST)
            <select value={visibleDay} onChange={e => {setDayFilter(e.target.value); setPrediction(null);}}>
              {sessions.map(day => <option key={day}>{day}</option>)}
            </select>
          </label>}
        </div>
        <div className="feed" role="status">{kotak
          ? <span>{data.kotak_last_quote
              ? `Latest Kotak quote ${new Date(data.kotak_last_quote).toLocaleString('en-IN', {timeZone:'Asia/Kolkata'})} IST`
              : 'Waiting for Kotak market data'}</span>
          : <><span>{data.feed}</span>{data.checked_at && <time>Checked {istTime(data.checked_at)} IST</time>}</>}</div>
        {dayBaskets.length > 0 && <div className="fill-methods strategy-groups" role="group" aria-label="Strategy group">
          {strategyGroups.map(filter => <button key={filter} type="button" aria-pressed={group === filter}
            onClick={() => {setGroup(filter);setPrediction(null);}}>
            {filter} <small>{dayBaskets.filter(basket => filter === 'All' || strategyGroup(basket) === filter).length}</small>
          </button>)}
        </div>}
        {basketSections.length ? basketSections.map(section => <section className="strategy-section" key={section.label}>
          <h3>{section.label} baskets</h3>
          <div className="basket-grid">
            {section.baskets.map(basket => {
              const closedPnl = basket.closed ? basket.net : null;
              return <button key={basket.id} className="basket-card" type="button"
                aria-pressed={active?.id === basket.id} aria-controls="basket-stocks" onClick={() => selectBasket(basket.id)}>
                <span className="basket-card-heading"><strong>{basket.category.replace(/^(OPT|BLEND) /, '')}</strong><span>K={basket.k}</span></span>
                <span className="basket-count">{basket.entry_count}/{basket.trades.length} filled · {basket.closed} closed</span>
                <span className="basket-metrics">
                  <span><small>Open P&L</small><strong className={pnlColor(basket.unrealized)}>{money(basket.unrealized)}</strong></span>
                  <span><small>Net closed P&L</small><strong className={pnlColor(closedPnl)}>{money(closedPnl)}</strong></span>
                  <span><small>Mean entry slip</small><strong>{bps(basket.mean_slippage_bps)}</strong></span>
                </span>
                <span className="basket-capital">
                  <span>Est. margin <strong>{money(basket.margin)}</strong></span>
                  <span>Net / margin <strong>{basket.closed && basket.margin ? `${(100 * basket.net / basket.margin).toFixed(2)}%` : '—'}</strong></span>
                </span>
              </button>;
            })}
          </div>
        </section>) : <p className="empty">{dayBaskets.length ? `No ${group.toLowerCase()} baskets for this session.` : kotak ? 'Kotak Neo comparison starts on 10 December 2026.' : fillMethod === 'book' ? 'No order-book results for this session.' : (data.read_only ? 'No baskets for this session.' : 'Upload a picks CSV to start tracking a session.')}</p>}
      </section>
      {data.read_only === false && <details className="panel import" id="basket-upload">
        <summary>Queue a basket</summary>
        <form onSubmit={queue}>
          <label>Champion picks CSV<input required type="file" accept=".csv,text/csv" onChange={e => chooseFile(e.target.files?.[0] ?? null)}/></label>
          <label>Trade session (IST)<input required type="date" name="day" defaultValue={sessionDefault()}/></label>
          <label>Category<input required value={category} onChange={e => setCategory(e.target.value)} maxLength={60}/></label>
          <div className="fields">
            <label>K per side<input required type="number" min={1} max={100} value={k} onChange={e => setK(Number(e.target.value))}/></label>
            <label>Paper leverage<input required type="number" name="leverage" min={1} max={5} step=".1" defaultValue={5}/></label>
          </div>
          <label>Cost per fill (₹)<input required type="number" name="fee" min={0} step=".01" defaultValue={0}/></label>
          <button className="primary" disabled={!file || pending}>{pending ? 'Queuing…' : 'Queue paper orders'}</button>
          {message && <p role="status">{message}</p>}{error && <p role="alert" className="negative">{error}</p>}
        </form>
        <p className="note">One upload queues the same picks on both brokers from 10 December. The entry window is 09:15:00–09:15:30 IST and the exit window is 15:15–15:22 IST.</p>
      </details>}
        {active && <section className="panel" id="basket-stocks">
          <a className="mobile-back link" href="#basket-comparison">Back to basket comparison</a>
          <div className="section-head"><div><h2>{active.category} · K={active.k}</h2><p className="note">{active.source} · {active.leverage}× paper leverage · {money(active.fee)} per fill</p></div></div>
          {brokerComparison.every(item => item.basket) && <div className="scroll broker-comparison">
            <table aria-label="Broker comparison for selected basket">
              <thead><tr><th scope="col">Paper results</th>{brokerComparison.map(({label}) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
              <tbody>
                <tr><th scope="row">Entries</th>{brokerComparison.map(({label, basket}) => <td key={label}>{basket?.entry_count}/{basket?.trades.length}</td>)}</tr>
                <tr><th scope="row">Mean entry slip</th>{brokerComparison.map(({label, basket}) => <td key={label}>{bps(basket?.mean_slippage_bps ?? null)}</td>)}</tr>
                <tr><th scope="row">Open P&L</th>{brokerComparison.map(({label, basket}) => <td className={pnlColor(basket?.unrealized ?? null)} key={label}>{money(basket?.unrealized ?? null)}</td>)}</tr>
                <tr><th scope="row">Net closed P&L</th>{brokerComparison.map(({label, basket}) => {
                  const net = basket?.closed ? basket.net : null;
                  return <td className={pnlColor(net)} key={label}>{money(net)}</td>;
                })}</tr>
              </tbody>
            </table>
          </div>}
          <p className="note">Entry slippage is measured against the selected broker’s session open. Positive slippage means a worse simulated fill. Open P&L uses the latest observed price before fees.</p>
          <div className="mobile-trades" key={`${fillMethod}:${active.id}`}>
            {active.trades.map(t => {
              const pnl = t.net ?? t.unrealized;
              const pnlLabel = t.net !== null ? 'Net closed P&L' : 'Open P&L';
              return <details key={t.symbol} className="mobile-trade">
                <summary>
                  <span><strong>{t.symbol}</strong><small>{t.side} · {t.qty} shares · {t.status}</small></span>
                  <span><strong className={pnlColor(pnl)}>{money(pnl)}</strong><small>{pnlLabel}</small></span>
                </summary>
                <dl>
                  <div><dt>Entry</dt><dd>{money(t.entry)} <small>{istTime(t.entry_at)}</small></dd></div>
                  <div><dt>Entry slippage</dt><dd>{bps(t.slippage_bps)}</dd></div>
                  <div><dt>Last quote</dt><dd>{money(t.mark)} <small>{istTime(t.mark_at)}</small></dd></div>
                  <div><dt>Exit</dt><dd>{money(t.exit)} <small>{istTime(t.exit_at)}</small></dd></div>
                </dl>
                <button type="button" className="link" onClick={() => setPrediction(t)}>View prediction</button>
              </details>;
            })}
          </div>
          <div className="scroll trade-table"><table><thead><tr><th>Symbol</th><th>Side</th><th>Qty</th><th>Score</th><th>Entry</th><th>Session open</th><th>Entry slippage</th><th>Last quote</th><th>Exit</th><th>Est. margin</th><th>Open P&L</th><th>Net closed P&L</th><th>Status</th></tr></thead>
            <tbody>{active.trades.map(t => <tr key={t.symbol}><td><button className="link" onClick={() => setPrediction(t)}>{t.symbol}</button></td><td>{t.side}</td>
              <td>{t.qty}</td><td>{t.score?.toFixed(3) ?? '—'}</td>
              <td>{money(t.entry)}<small>{istTime(t.entry_at)}{t.entry_delay_s !== null && ` · +${t.entry_delay_s.toFixed(2)}s`}</small></td>
              <td>{money(t.session_open)}</td><td>{bps(t.slippage_bps)}</td>
              <td>{money(t.mark)}<small>{istTime(t.mark_at)}</small></td><td>{money(t.exit)}<small>{istTime(t.exit_at)}</small></td>
              <td>{money(t.margin)}</td><td className={(t.unrealized ?? 0) < 0 ? 'negative' : 'positive'}>{money(t.unrealized)}</td>
              <td className={(t.net ?? 0) < 0 ? 'negative' : 'positive'}>{money(t.net)}</td><td>{t.status}</td></tr>)}</tbody>
          </table></div>
        </section>}
        {prediction && <section className="panel">
          <div className="section-head"><h2>{prediction.symbol} prediction</h2><button onClick={() => setPrediction(null)}>Close</button></div>
          <dl>{Object.entries(prediction.prediction).filter(([,value]) => value).map(([key,value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        </section>}
      </>}
    </div>
  </main>;
}

createRoot(document.getElementById('root')!).render(<App/>);
