import {useEffect, useState} from 'react';
import type {Theme, ViewKey} from '../types';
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
  useEffect(() => {
    const t = window.setInterval(() => setClock(marketSessionNow()), 1000);
    return () => window.clearInterval(t);
  }, []);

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
            <span className={`feed-pill tone-${feedTone}`} title={checkedAt ? `Last checked ${istTime(checkedAt)} IST` : feed}>
              <span className="dot" />
              <span className="feed-text">{feed}</span>
            </span>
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
