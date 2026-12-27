import {useEffect, useState} from 'react';
import type {Theme, ViewKey, VmHealth} from '../types';
import {THEME_OPTIONS} from '../types';
import {istTime, marketSessionNow} from '../utils';

type Props = {
  view: ViewKey;
  onView: (v: ViewKey) => void;
  theme: Theme;
  onTheme: (t: Theme) => void;
  feed: string;
  checkedAt: string | null;
};

const NAV_ITEMS: {key: ViewKey; label: string; short: string}[] = [
  {key: 'real', label: 'Real Trades', short: 'Real'},
  {key: 'v3', label: 'System V3', short: 'V3'},
  {key: 'v2', label: 'System V2', short: 'V2'},
  {key: 'short', label: 'Short-Only', short: 'Short'},
  {key: 'multi', label: 'System V1', short: 'V1'},
  {key: 'opening', label: 'Opening', short: 'Open'},
  {key: 'history', label: 'Analytics & History', short: 'History'},
];

export function TopBar({view, onView, theme, onTheme, feed, checkedAt}: Props) {
  const [clock, setClock] = useState(() => marketSessionNow());
  const [healthOpen, setHealthOpen] = useState(false);
  const [health, setHealth] = useState<VmHealth | null>(null);

  useEffect(() => {
    const t = window.setInterval(() => setClock(marketSessionNow()), 1000);
    return () => window.clearInterval(t);
  }, []);

  async function toggleHealth() {
    const next = !healthOpen;
    setHealthOpen(next);
    if (next) {
      try {
        const res = await fetch('/api/health', {cache: 'no-store'});
        if (res.ok) setHealth(await res.json());
      } catch { /* ignore */ }
    }
  }

  const feedDown = /disconnect|error|unavail/i.test(feed);
  const feedWaiting = /connect|wait/i.test(feed);
  const feedTone = feedDown ? 'bad' : feedWaiting ? 'warn' : 'ok';

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-left">
          <div className="brand">
            <img src="/icons/basket-192.png" alt="" className="brand-icon" />
            <div>
              <div className="brand-title">
                <h1>Basket Desk</h1>
                <span className="env-pill">NSE PAPER</span>
              </div>
              <p className="brand-sub">Systematic Equity Execution Monitor</p>
            </div>
          </div>

          <nav className="primary-nav" aria-label="Primary navigation">
            {NAV_ITEMS.map(item => (
              <button
                key={item.key}
                type="button"
                className={`nav-tab ${view === item.key ? 'active' : ''}`}
                aria-pressed={view === item.key}
                onClick={() => onView(item.key)}
              >
                <span className="nav-full">{item.label}</span>
                <span className="nav-short">{item.short}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="topbar-right">
          <div className="status-cluster">
            <span className={`market-pill phase-${clock.phase.toLowerCase()}`}>
              <span className="dot" />
              {clock.phase} · {clock.timeStr} IST
            </span>
            <div className="health-wrap">
              <button
                type="button"
                className={`feed-pill tone-${feedTone} feed-pill-btn`}
                title={checkedAt ? `Last checked ${istTime(checkedAt)} IST · Click for VM Health` : 'Click for VM Health'}
                onClick={toggleHealth}
              >
                <span className="dot" />
                <span className="feed-text">{feed} · Health</span>
              </button>
              {healthOpen && (
                <div className="health-popover" role="dialog" aria-label="VM Health & Morning Boot Heartbeat">
                  <div className="health-pop-head">
                    <strong>VM Health · {health?.env ?? 'Loading…'}</strong>
                    <button type="button" className="health-close" onClick={() => setHealthOpen(false)}>×</button>
                  </div>
                  {health ? (
                    <div className="health-pop-body">
                      <div className="health-kv">
                        <span>Kite Session</span>
                        <strong className={health.kite_session_ok ? 'positive' : 'negative'}>
                          {health.kite_session_ok ? 'Fresh Today' : 'Needs Login'}
                          {health.kite_updated ? ` (${health.kite_updated.slice(11, 16)})` : ''}
                        </strong>
                      </div>
                      <div className="health-kv">
                        <span>Real-Money Lock</span>
                        <strong className={health.stop_live_trading ? 'positive' : 'negative'}>
                          {health.stop_live_trading ? 'STOP_LIVE ON (Safe)' : 'LIVE ARMED'}
                        </strong>
                      </div>
                      <div className="health-kv">
                        <span>V3 Model Engine</span>
                        <strong className={health.onnx_4f_active ? 'positive' : ''}>
                          {health.onnx_4f_active ? 'Full NSE-4F-G6 ONNX' : 'Tree V1 + G6'}
                        </strong>
                      </div>
                      {health.ram_avail_mb !== null && health.ram_total_mb !== null && (
                        <div className="health-kv">
                          <span>Free RAM</span>
                          <strong>{(health.ram_avail_mb / 1024).toFixed(1)} / {(health.ram_total_mb / 1024).toFixed(1)} GB</strong>
                        </div>
                      )}
                      {health.disk_free_gb !== null && (
                        <div className="health-kv">
                          <span>Free Disk</span>
                          <strong>{health.disk_free_gb} / {health.disk_total_gb} GB</strong>
                        </div>
                      )}
                      <div className="health-kv">
                        <span>Latest Bars / Pre-Open</span>
                        <strong>{health.latest_bars?.replace('bars_', '').replace('.parquet', '') ?? '—'} / {health.latest_preopen?.slice(-18, -8) ?? '—'}</strong>
                      </div>
                      <div className="health-daemons">
                        {health.daemons.map(d => (
                          <span key={d.name} className={`daemon-chip ${d.alive ? 'alive' : 'dead'}`}>
                            <span className="dot" /> {d.name}
                          </span>
                        ))}
                      </div>
                      <div className="health-ts">Checked {health.checked_at}</div>
                    </div>
                  ) : (
                    <p className="empty-state" style={{padding: '10px 0'}}>Fetching VM heartbeat…</p>
                  )}
                </div>
              )}
            </div>
          </div>

          <select
            className="theme-picker"
            aria-label="Color theme"
            value={theme}
            onChange={e => onTheme(e.target.value as Theme)}
          >
            {THEME_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
      </div>
    </header>
  );
}
