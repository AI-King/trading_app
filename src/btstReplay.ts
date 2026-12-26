// December 14 cash-quote replay using the revised BTST entry rule.
// Captured quotes had no ask depth for these legs, so prices use the LTP fallback.
export const btstReplay = {
  date: '2026-12-14',
  prices: {
    15: {APOLLO: 419.30, JSLL: 301.60},
    16: {APOLLO: 419.30, JSLL: 301.60},
    17: {JSLL: 301.60},
  } as Record<number, Record<string, number>>,
};
