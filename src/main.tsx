import {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {HistoryDesk} from './components/HistoryDesk';
import {OpeningDesk} from './components/OpeningDesk';
import {RealDesk} from './components/RealDesk';
import {TopBar} from './components/TopBar';
import {V1Desk} from './components/V1Desk';
import {V2Desk} from './components/V2Desk';
import './style.css';
import type {Snapshot, Theme, ViewKey} from './types';
import {savedTheme, themeKey} from './utils';

function initialView(): ViewKey {
  const h = window.location.hash;
  if (h === '#real') return 'real';
  if (h === '#v2') return 'v2';
  if (h === '#history') return 'history';
  if (h === '#short-only') return 'short';
  if (h === '#multi-clock' || h === '#btst-replay') return 'multi';
  if (h === '#opening') return 'opening';
  return 'v3';
}

function App() {
  const [view, setView] = useState<ViewKey>(initialView);
  const [data, setData] = useState<Snapshot>({baskets: [], feed: 'Connecting', checked_at: null});
  const [theme, setTheme] = useState<Theme>(savedTheme);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system'
        ? (preference.matches ? 'dark' : 'light')
        : theme;
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
    };
    apply();
    preference.addEventListener('change', apply);
    try { localStorage.setItem(themeKey, theme); } catch { /* ignore */ }
    return () => preference.removeEventListener('change', apply);
  }, [theme]);

  async function refresh() {
    try {
      const response = await fetch('/api/baskets', {cache: 'no-store'});
      if (!response.ok) throw Error();
      setData(await response.json());
    } catch {
      setData(prev => ({...prev, feed: 'Worker disconnected'}));
    }
  }

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="app-shell">
      <TopBar
        view={view}
        onView={setView}
        theme={theme}
        onTheme={setTheme}
        feed={data.feed}
        checkedAt={data.checked_at}
      />
      <main className="desk-main">
        {view === 'real' && <RealDesk v2={data.v2} />}
        {view === 'v3' && <V2Desk key="v3" mode="v3" engines={data.v2} quoteStatus={data.clock_quote_status} />}
        {view === 'v2' && <V2Desk key="v2" mode="v2" engines={data.v2} quoteStatus={data.clock_quote_status} />}
        {view === 'short' && <V2Desk key="short" mode="short" engines={data.v2} quoteStatus={data.clock_quote_status} />}
        {view === 'multi' && <V1Desk baskets={data.multiclock} quoteStatus={data.clock_quote_status} />}
        {view === 'opening' && <OpeningDesk data={data} onRefresh={refresh} onOpenV1={() => setView('multi')} />}
        {view === 'history' && <HistoryDesk data={data} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
