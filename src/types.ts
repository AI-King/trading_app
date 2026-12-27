export type Trade = {
  symbol: string;
  side: 'BUY' | 'SELL';
  qty: number;
  score: number | null;
  reference: number;
  entry: number | null;
  exit: number | null;
  margin: number;
  net: number | null;
  status: string;
  entry_at: string | null;
  exit_at: string | null;
  session_open: number | null;
  slippage_bps: number | null;
  entry_delay_s: number | null;
  mark: number | null;
  mark_at: string | null;
  unrealized: number | null;
  prediction: Record<string, string>;
};

export type Basket = {
  id: number;
  day: string;
  category: string;
  k: number;
  source: string;
  leverage: number;
  fee: number;
  margin: number;
  net: number;
  gross: number;
  entry_count: number;
  closed: number;
  trades: Trade[];
  unrealized: number | null;
  mean_slippage_bps: number | null;
};

export type V2Trade = {
  trade_id: number;
  symbol: string;
  side: 'BUY' | 'SELL';
  weight: number;
  entry: number | null;
  book_entry: number | null;
  exit: number | null;
  book_exit: number | null;
  entry_ts: string | null;
  exit_ts: string | null;
  net_bp: number | null;
  l5_net_bp: number | null;
  mark?: number;
  book_mark?: number;
  mark_at?: string;
  open_net_bp?: number;
  open_l5_net_bp?: number;
  exit_reason?: string | null;
};

export type V2Basket = {
  id: number;
  day: string;
  planned_exit_day: string;
  book: string;
  status: string;
  basket_gross_bp: number | null;
  basket_net_bp: number | null;
  basket_l5_net_bp: number | null;
  g6_shift_ratio?: number | null;
  size_mult?: number | null;
  trades: V2Trade[];
};

export type VmHealth = {
  checked_at: string;
  env: string;
  kite_session_ok: boolean;
  kite_updated: string | null;
  stop_live_trading: boolean;
  onnx_4f_active: boolean;
  latest_bars: string | null;
  latest_preopen: string | null;
  ram_avail_mb: number | null;
  ram_total_mb: number | null;
  disk_free_gb: number | null;
  disk_total_gb: number | null;
  daemons: {name: string; alive: boolean}[];
};

export type V2Engine = {
  engine: string;
  available: boolean;
  baskets: V2Basket[];
};

export type ClockTrade = {
  symbol: string;
  side: string;
  qty: number;
  entry_price: number | null;
  exit_price: number | null;
  entry_at: string | null;
  exit_at: string | null;
  guardrail_note: string | null;
  mark?: number;
  mark_at?: string;
  book_mark?: number;
  book_mark_at?: string;
};

export type ClockBasket = {
  id: number;
  trade_day: string;
  clock_tag: string;
  name: string;
  planned_entry_ist: string;
  planned_exit_ist: string;
  trades: ClockTrade[];
};

export type Snapshot = {
  multiclock?: ClockBasket[] | null;
  v2?: V2Engine[];
  clock_quote_status?: string;
  baskets: Basket[];
  book_baskets?: Basket[];
  kotak_baskets?: Basket[];
  kotak_book_baskets?: Basket[];
  kotak_last_quote?: string | null;
  feed: string;
  checked_at: string | null;
  read_only?: boolean;
};

export type HistoryLeg = {
  symbol: string;
  side: string;
  exitAt: string;
  pnl: number;
  bp?: number;
};

export type HorizonBucket = 'Intraday' | 'BTST';
export type SegmentBucket = 'F&O' | 'Non-F&O';

export type HistoryBasket = {
  day: string;
  key: string;
  name: string;
  group: 'Opening' | 'V1' | 'V2';
  horizon: HorizonBucket;
  segment: SegmentBucket;
  legs: HistoryLeg[];
};

export type RealOrder = {
  order_id: string;
  symbol: string;
  exchange: string;
  side: string;
  product: string;
  variety: string;
  order_type: string;
  qty: number;
  filled_qty: number;
  pending_qty: number;
  price: number;
  trigger_price: number;
  average_price: number;
  status: string;
  status_message: string;
  timestamp: string;
  tag: string;
};

export type RealRunningPosition = {
  symbol: string;
  exchange: string;
  product: string;
  side: 'LONG' | 'SHORT';
  qty: number;
  avg_price: number;
  ltp: number;
  notional: number;
  pnl: number;
  pnl_pct: number;
};

export type RealExitedPosition = {
  symbol: string;
  exchange: string;
  product: string;
  closed_qty: number;
  buy_price: number;
  sell_price: number;
  ltp: number;
  realized_pnl: number;
};

export type RealSnapshot = {
  read_only: boolean;
  connected: boolean;
  status: string;
  updated_at: string;
  summary: {
    total_locked_capital: number;
    available_cash: number;
    total_equity: number;
    running_unrealized: number;
    exited_realized: number;
    total_day_pnl: number;
    queued_count: number;
    running_count: number;
    exited_count: number;
    rejected_count: number;
  };
  queued_orders: RealOrder[];
  running_positions: RealRunningPosition[];
  exited_positions: RealExitedPosition[];
  order_history: RealOrder[];
};

export type ViewKey = 'real' | 'v3' | 'v2' | 'short' | 'multi' | 'opening' | 'history';
export type Theme = 'dark' | 'terminal' | 'emerald' | 'nord' | 'light' | 'paper' | 'system';

export const THEME_OPTIONS: {value: Theme; label: string}[] = [
  {value: 'dark', label: 'Midnight Quant'},
  {value: 'terminal', label: 'Bloomberg Black'},
  {value: 'emerald', label: 'Emerald Desk'},
  {value: 'nord', label: 'Nordic Slate'},
  {value: 'light', label: 'Institutional Light'},
  {value: 'paper', label: 'Warm Paper'},
  {value: 'system', label: 'System Auto'},
];

// Feature flag: hide Kotak Neo in UI while preserving all Kotak code for future use.
export const ENABLE_KOTAK_UI = false;

export const strategyGroups = ['All', 'Control', 'Optimized', 'Blended'] as const;
export type StrategyGroup = (typeof strategyGroups)[number];

export const v2Books: Record<string, {label: string; tag: string; schedule: string; books: string[]}> = {
  v3_1330: {
    label: 'V3 Champion 09:15 → 13:30 Short-Only MIS',
    tag: 'V3 CHAMP',
    schedule: '09:15 → 13:30 IST · +4.5% SL · G6 Brake',
    books: [
      'V3_0915_1330_ChampB_Top500_Equal',
      'V3_0915_1330_ChampB_Top500_InvATR2',
      'V3_0915_1330_ChampB_Top500_Boltz',
    ],
  },
  short: {
    label: 'V2 09:15 Short-Only MIS (CL99)',
    tag: 'MIS SHORT',
    schedule: '09:15 → 15:15 IST',
    books: [
      'V2_0915_ShortOnly_Top500_Equal',
      'V2_0915_ShortOnly_Top500_Boltz',
      'V2_0915_ShortOnly_Top180_Equal',
      'V2_0915_ShortOnly_Top180_Boltz',
    ],
  },
  m3b: {
    label: '15:20 M3b 5-Tier BTST',
    tag: 'CNC BTST',
    schedule: '15:20 → Next 09:20 IST',
    books: [
      'V2_Top500_M3b_Boltz',
      'V2_Top750_M3b_Boltz',
      'V2_Top1000_M3b_Boltz',
      'V2_Top1500_excl2k_M3b_Boltz',
      'V2_Top2000_incl2k_M3b_Boltz',
    ],
  },
};

export const clockNames: Record<string, string> = {
  BTST_EXIT_0920: 'Overnight BTST Exit',
  MIS_0920: 'Delayed Open MIS',
  MIS_1200: 'Midday MIS',
  MIS_1330: 'Late-Day Drift',
  BTST_ENTRY_1520: 'Overnight BTST Entry',
  BTST_ENTRY_1505: 'BTST 15:05',
  FO_LS_1520: 'F&O Long/Short 15:20',
  FO_OPT_ATM_1520: 'F&O ATM Options',
  MORNING_MIS_0915: 'Morning MIS 09:15',
};

export function isDiscardedClock(tag: string, name = ''): boolean {
  return tag === 'FO_OPT_ITM_1520' || /opt_itm/i.test(tag) || /opt_itm/i.test(name);
}
