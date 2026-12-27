import type {Basket, ClockTrade, HorizonBucket, SegmentBucket, StrategyGroup, Theme} from './types';
import {THEME_OPTIONS} from './types';

export function classifyV2(engine: string, book: string): {horizon: HorizonBucket; segment: SegmentBucket} {
  const horizon: HorizonBucket = engine === 'm3b' || /btst|m3b/i.test(book) ? 'BTST' : 'Intraday';
  const segment: SegmentBucket = /top180|fo_|f&o|nfo/i.test(book) ? 'F&O' : 'Non-F&O';
  return {horizon, segment};
}

export function classifyV1(clockTag: string, name: string): {horizon: HorizonBucket; segment: SegmentBucket} {
  const horizon: HorizonBucket =
    /^BTST_|^FO_LS_1520|^FO_OPT_/i.test(clockTag) || /btst|1520_fo/i.test(name) ? 'BTST' : 'Intraday';
  const segment: SegmentBucket =
    /^FO_/i.test(clockTag) || /top180|fo_ls|fo_opt|f&o|nfo/i.test(name) ? 'F&O' : 'Non-F&O';
  return {horizon, segment};
}

export function classifyOpening(category: string): {horizon: HorizonBucket; segment: SegmentBucket} {
  const segment: SegmentBucket = /top180|fo_|f&o|nfo/i.test(category) ? 'F&O' : 'Non-F&O';
  return {horizon: 'Intraday', segment};
}

export const themeKey = 'basket-trader-theme';

export function savedTheme(): Theme {
  try {
    const saved = localStorage.getItem(themeKey);
    if (saved && THEME_OPTIONS.some(t => t.value === saved)) return saved as Theme;
  } catch {
    /* ignore storage errors */
  }
  return 'dark';
}

export const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

export const inrCompact = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

export const money = (value: number | null | undefined): string =>
  value === null || value === undefined || !Number.isFinite(value) ? '—' : inr.format(value);

export const moneySigned = (value: number | null | undefined): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${inr.format(value)}`;
};

export const bps = (value: number | null | undefined): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(1)} bp`;
};

export const pnlColor = (value: number | null | undefined): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'neutral';
  if (value > 0) return 'positive';
  if (value < 0) return 'negative';
  return 'neutral';
};

export const istTime = (stamp: string | null | undefined): string => {
  if (!stamp) return '';
  const d = new Date(stamp);
  if (Number.isNaN(d.getTime())) return stamp.slice(11, 19);
  return d.toLocaleTimeString('en-IN', {timeZone: 'Asia/Kolkata', hour12: false});
};

export function marketSessionNow() {
  const now = new Date();
  const day = now.toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'});
  const timeStr = now.toLocaleTimeString('en-GB', {timeZone: 'Asia/Kolkata', hour12: false});
  const dow = new Date(day + 'T00:00:00Z').getUTCDay();
  const isWeekend = dow === 0 || dow === 6;
  const phase: 'LIVE' | 'PRE-OPEN' | 'CLOSED' =
    isWeekend ? 'CLOSED' :
    timeStr >= '09:15:00' && timeStr < '15:30:00' ? 'LIVE' :
    timeStr >= '09:00:00' && timeStr < '09:15:00' ? 'PRE-OPEN' : 'CLOSED';
  return {
    day,
    timeStr,
    phase,
    afterClose: !isWeekend && timeStr >= '15:30:00',
  };
}

export function v2BookName(name: string): string {
  return name.replace(/^V2_(?:0915_|1030_)?/, '').replace(/_/g, ' ');
}

export function clockBasketName(name: string): string {
  return name
    .replace(/^\d{4}-\d{2}-\d{2}_/, '')
    .replace(/^live_\d{4}-\d{2}-\d{2}_(?:btst_\d{4}|next_morning_\d{4})_/, '')
    .replace(/_/g, ' ');
}

export function closedPnl(t: ClockTrade): number | null {
  if (t.entry_price === null || t.exit_price === null) return null;
  return (t.exit_price - t.entry_price) * t.qty * (t.side === 'SELL' ? -1 : 1);
}

export function openPnl(t: ClockTrade, book: boolean): number | null {
  const mark = book ? t.book_mark : t.mark;
  if (t.exit_price !== null || t.entry_price === null || mark === undefined) return null;
  return (mark - t.entry_price) * t.qty * (t.side === 'SELL' ? -1 : 1);
}

export function exitSession(stamp: string): string {
  return /(?:Z|[+-]\d{2}:\d{2})$/.test(stamp)
    ? new Date(stamp).toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'})
    : stamp.slice(0, 10);
}

export function strategyGroup(basket: Basket): Exclude<StrategyGroup, 'All'> {
  if (basket.category.startsWith('OPT ')) return 'Optimized';
  if (basket.category.startsWith('BLEND ')) return 'Blended';
  return 'Control';
}

export function sessionDefault(): string {
  const now = new Date();
  const day = new Date(now.toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'}) + 'T00:00:00Z');
  if (istTime(now.toISOString()) >= '09:15:00') day.setUTCDate(day.getUTCDate() + 1);
  while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}
