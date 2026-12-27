"""Local UI and persistent paper execution against Kite collector Parquet files."""
import argparse
import csv
import io
import json
import logging
import math
import re
import sqlite3
import threading
from contextlib import closing
from datetime import date, datetime, time, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
ROOT = Path(__file__).resolve().parent
ENTRY_START, ENTRY_END = time(9, 15), time(9, 15, 30)
EXIT_START, EXIT_END = time(15, 15), time(15, 22)
MARK_END = time(15, 30)
BOOK_FROM = date(2026, 12, 9)
KOTAK_FROM = "2026-12-10"


def connect(path):
    db = sqlite3.connect(path, timeout=15)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def setup(path):
    with closing(connect(path)) as db, db:
        db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS baskets (
                id INTEGER PRIMARY KEY, day TEXT NOT NULL, category TEXT NOT NULL,
                k INTEGER NOT NULL, source TEXT NOT NULL, created TEXT NOT NULL,
                leverage REAL NOT NULL, fee REAL NOT NULL, UNIQUE(day, category, k)
            );
            CREATE TABLE IF NOT EXISTS trades (
                basket INTEGER REFERENCES baskets(id), symbol TEXT, side TEXT, qty INTEGER,
                score REAL, reference REAL, prediction TEXT NOT NULL,
                entry REAL, entry_at TEXT, exit REAL, exit_at TEXT,
                PRIMARY KEY(basket, symbol)
            );
            CREATE TABLE IF NOT EXISTS processed (path TEXT PRIMARY KEY, day TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS marks (
                day TEXT NOT NULL, symbol TEXT NOT NULL, at TEXT NOT NULL,
                price REAL NOT NULL, session_open REAL,
                PRIMARY KEY(day,symbol)
            );
            CREATE TABLE IF NOT EXISTS book_fills (
                basket INTEGER REFERENCES baskets(id), symbol TEXT, phase TEXT,
                price REAL NOT NULL, at TEXT NOT NULL, benchmark REAL,
                PRIMARY KEY(basket,symbol,phase)
            );
        """)


def submit(db, payload, now):
    day = date.fromisoformat(payload["day"])
    if day.weekday() >= 5 or datetime.combine(day, ENTRY_START, IST) <= now:
        raise ValueError("Choose a future NSE weekday session before its 09:15 IST open.")
    category = payload["category"].strip()
    source = payload["source"].strip()
    k = int(payload["k"])
    leverage, fee = float(payload["leverage"]), float(payload["fee"])
    if not category or len(category) > 60 or len(source) > 250 or not 1 <= k <= 100:
        raise ValueError("Enter a category and a K from 1 to 100.")
    if not math.isfinite(leverage) or not 1 <= leverage <= 5 or not math.isfinite(fee) or fee < 0:
        raise ValueError("Enter leverage from 1 to 5 and a nonnegative cost per fill.")
    predictions = []
    used = set()
    for row in csv.DictReader(io.StringIO(payload["csv"].lstrip("\ufeff"), newline=None)):
        symbol = row["symbol"].strip().upper().removesuffix("-EQ")
        side = row["side"].strip().upper()
        qty = int(row["qty"])
        reference = float(row["price_1510"])
        score = float(row["score"]) if row.get("score", "").strip() else None
        if (not re.fullmatch(r"[A-Z0-9&.-]{1,32}", symbol) or symbol in used
                or side not in {"BUY", "SELL"} or not 1 <= qty <= 10_000_000
                or not math.isfinite(reference) or reference <= 0
                or (score is not None and not math.isfinite(score))):
            raise ValueError(f"Invalid or duplicate prediction for {symbol}.")
        used.add(symbol)
        predictions.append((symbol, side, qty, score, reference, json.dumps(row)))
    if any(sum(row[1] == side for row in predictions) != k for side in ("BUY", "SELL")):
        raise ValueError(f"Expected {k} BUY and {k} SELL rows for this basket.")
    with db:
        result = db.execute("INSERT INTO baskets VALUES(NULL,?,?,?,?,?,?,?)",
                            (str(day), category, k, source, now.isoformat(), leverage, fee))
        db.executemany("""INSERT INTO trades(basket,symbol,side,qty,score,reference,prediction)
                          VALUES(?,?,?,?,?,?,?)""",
                       [(result.lastrowid, *row) for row in predictions])
    return result.lastrowid


def sync_kotak_baskets(path, zerodha_path):
    with closing(connect(path)) as db:
        db.execute("ATTACH DATABASE ? AS zerodha", (str(zerodha_path),))
        with db:
            db.execute("""INSERT OR IGNORE INTO baskets
                SELECT * FROM zerodha.baskets WHERE day >= ?""", (KOTAK_FROM,))
            db.execute("""INSERT OR IGNORE INTO trades (basket,symbol,side,qty,score,reference,prediction)
                SELECT t.basket,t.symbol,t.side,t.qty,t.score,t.reference,t.prediction
                FROM zerodha.trades t JOIN baskets b ON b.id=t.basket""")


def book_price(levels, qty, buy):
    remaining = qty
    cash = 0.0
    for level in sorted(levels, key=lambda level: level["price"], reverse=not buy):
        price, size = level["price"], level["quantity"]
        if price <= 0 or size <= 0:
            continue
        matched = min(size, remaining)
        cash += matched * price
        remaining -= matched
        if remaining == 0:
            return cash / qty
    return None


def apply_quotes(db, day, rows):
    # Lexically ordered timestamps are normalized to UTC before comparisons.
    marks = {}
    orders = {}
    if date.fromisoformat(day) >= BOOK_FROM:
        for trade in db.execute("""SELECT trades.basket,trades.symbol,trades.side,trades.qty
            FROM trades JOIN baskets ON baskets.id=trades.basket WHERE baskets.day=?""", (day,)):
            orders.setdefault(trade["symbol"], []).append(trade)
    book = {}
    for row in sorted(rows, key=lambda item: item["received_at_utc"]):
        stamp = row["received_at_utc"]
        local = stamp.astimezone(IST)
        symbol, price = row["symbol"], row["last_price"]
        if local.date().isoformat() != day or price is None or not math.isfinite(price) or price <= 0:
            continue
        at = stamp.astimezone(timezone.utc).isoformat()
        quote = json.loads(row.get("quote_json") or "{}")
        session_open = quote.get("ohlc", {}).get("open")
        if not isinstance(session_open, (int, float)) or not math.isfinite(session_open) or session_open <= 0:
            session_open = marks.get(symbol, (None, None, None))[2]
        marks[symbol] = (at, price, session_open)
        phase = None
        if ENTRY_START <= local.time() < ENTRY_END:
            phase = "entry"
            db.execute("""UPDATE trades SET entry=?, entry_at=?
                WHERE symbol=? AND basket IN (SELECT id FROM baskets WHERE day=?)
                AND (entry_at IS NULL OR entry_at>?)""", (price, at, symbol, day, at))
        elif EXIT_START <= local.time() < EXIT_END:
            phase = "exit"
            # Record the quote even if the entry file arrives later during replay.
            db.execute("""UPDATE trades SET exit=?, exit_at=?
                WHERE symbol=? AND basket IN (SELECT id FROM baskets WHERE day=?)
                AND (exit_at IS NULL OR exit_at>?)""", (price, at, symbol, day, at))
        depth = quote.get("depth")
        if phase and depth:
            for trade in orders.get(symbol, ()):
                key = (trade["basket"], symbol, phase)
                if key in book:
                    continue
                buy = (trade["side"] == "BUY") == (phase == "entry")
                fill = book_price(depth.get("sell" if buy else "buy", ()), trade["qty"], buy)
                if fill is not None:
                    book[key] = (fill, at, session_open)
    db.executemany("""INSERT INTO book_fills VALUES(?,?,?,?,?,?)
        ON CONFLICT(basket,symbol,phase) DO UPDATE SET
        price=excluded.price,at=excluded.at,benchmark=excluded.benchmark
        WHERE excluded.at<book_fills.at""", [(*key, *fill) for key, fill in book.items()])
    db.executemany("""INSERT INTO marks VALUES(?,?,?,?,?)
        ON CONFLICT(day,symbol) DO UPDATE SET at=excluded.at, price=excluded.price,
        session_open=COALESCE(excluded.session_open,marks.session_open)
        WHERE excluded.at >= marks.at""",
                   [(day, symbol, *mark) for symbol, mark in marks.items()])


def read_feed(db_path, feed):
    import pyarrow.parquet as pq

    with closing(connect(db_path)) as db:
        for session in db.execute("SELECT DISTINCT day FROM baskets WHERE day <= ?",
                                  (str(datetime.now(IST).date()),)).fetchall():
            day = session["day"]
            done = {row["path"] for row in db.execute("SELECT path FROM processed WHERE day=?", (day,))}
            symbols = [row["symbol"] for row in db.execute("""SELECT DISTINCT symbol FROM trades
                JOIN baskets ON basket=id WHERE day=?""", (day,))]
            clock_path = db_path.parent / "multiclock-dec11" / "multiclock_paper.sqlite3"
            if clock_path.is_file() and day == str(datetime.now(IST).date()):
                with closing(sqlite3.connect(clock_path.resolve().as_uri() + "?mode=ro", uri=True)) as clock_db:
                    symbols = sorted(set(symbols) | {row[0] for row in clock_db.execute("""
                        SELECT DISTINCT t.symbol FROM mc_trades t JOIN mc_baskets b ON b.id=t.basket_id
                        WHERE substr(b.planned_entry_ist,1,10)<=? AND substr(b.planned_exit_ist,1,10)>=?
                        AND t.entry_price IS NOT NULL AND t.exit_price IS NULL""", (day, day))})
            start = date.fromisoformat(day)
            filters = [
                ("received_at_utc", ">=", datetime.combine(start, ENTRY_START, IST)),
                ("received_at_utc", "<", datetime.combine(start, MARK_END, IST)),
                ("symbol", "in", symbols),
            ]
            for file in sorted((feed / f"session_date={day}").glob("*/part-*.parquet")):
                key = str(file.relative_to(feed))
                if key in done:
                    continue
                columns = ["received_at_utc", "symbol", "last_price"]
                if "quote_json" in pq.read_schema(file).names:
                    columns.append("quote_json")
                rows = pq.read_table(file, columns=columns, filters=filters).to_pylist()
                with db:
                    apply_quotes(db, day, rows)
                    db.execute("INSERT OR IGNORE INTO processed VALUES(?,?)", (key, day))


def snapshot(db, now, book=False, live_quotes=None):
    output = []
    for basket in db.execute("SELECT * FROM baskets ORDER BY day DESC, category, k"):
        day = date.fromisoformat(basket["day"])
        if book and day < BOOK_FROM:
            continue
        result = dict(basket)
        trades = []
        margin, gross, net = 0.0, 0.0, 0.0
        unrealized = []
        slips = []
        marks = {mark["symbol"]: mark for mark in db.execute("SELECT * FROM marks WHERE day=?", (basket["day"],))}
        fills = {(f["symbol"], f["phase"]): f for f in db.execute(
            "SELECT * FROM book_fills WHERE basket=?", (basket["id"],))} if book else {}
        for raw in db.execute("SELECT * FROM trades WHERE basket=? ORDER BY side,score DESC,symbol",
                              (basket["id"],)):
            trade = dict(raw)
            trade["prediction"] = json.loads(trade["prediction"])
            if book:
                for phase in ("entry", "exit"):
                    fill = fills.get((raw["symbol"], phase))
                    trade[phase] = fill["price"] if fill else None
                    trade[phase+"_at"] = fill["at"] if fill else None
            entry, exit_price, qty = trade["entry"], trade["exit"], trade["qty"]
            direction = 1 if raw["side"] == "BUY" else -1
            mark = marks.get(raw["symbol"])
            benchmark = mark["session_open"] if mark else None
            if book and (fill := fills.get((raw["symbol"], "entry"))):
                benchmark = fill["benchmark"]
            trade["session_open"] = benchmark
            trade["mark"] = mark["price"] if mark else None
            trade["mark_at"] = mark["at"] if mark else None
            if live_quotes is not None and day == now.date() and entry is not None and exit_price is None:
                live = live_quotes.get("NSE:" + raw["symbol"].removesuffix("-EQ"))
                if live and datetime.fromisoformat(live["at"]).astimezone(IST).date() == day:
                    buy_to_close = raw["side"] == "SELL"
                    trade["mark"] = (book_price(live["depth"].get("sell" if buy_to_close else "buy", ()),
                                                qty, buy_to_close) if book else live["price"])
                    trade["mark_at"] = live["at"] if trade["mark"] is not None else None
                elif book:
                    trade["mark"] = None
                    trade["mark_at"] = None
            trade["slippage_bps"] = None
            trade["entry_delay_s"] = None
            trade["unrealized"] = None
            if entry is not None:
                trade["entry_delay_s"] = (datetime.fromisoformat(trade["entry_at"]) -
                                          datetime.combine(day, ENTRY_START, IST)).total_seconds()
                if benchmark is not None:
                    trade["slippage_bps"] = direction * 10_000 * (entry - benchmark) / benchmark
                    slips.append(trade["slippage_bps"])
                if exit_price is None and trade["mark"] is not None:
                    trade["unrealized"] = direction * qty * (trade["mark"] - entry)
                    unrealized.append(trade["unrealized"])
            trade["margin"] = qty * (entry or raw["reference"]) / basket["leverage"]
            margin += trade["margin"]
            pnl = None
            if entry is None:
                trade["status"] = "Queued" if now < datetime.combine(day, ENTRY_END, IST) else "Entry missing"
                trade["exit"], trade["exit_at"] = None, None
            elif exit_price is None:
                trade["status"] = "Open" if now < datetime.combine(day, EXIT_END, IST) else "Exit missing"
            else:
                trade["status"] = "Closed"
                pnl = qty * (exit_price - entry) * direction
                gross += pnl
                net += pnl - 2 * basket["fee"]
            trade["gross"] = pnl
            trade["net"] = None if pnl is None else pnl - 2 * basket["fee"]
            trades.append(trade)
        result.update(trades=trades, margin=margin, gross=gross, net=net,
                      unrealized=sum(unrealized) if unrealized else None,
                      mean_slippage_bps=sum(slips) / len(slips) if slips else None,
                      entry_count=sum(t["entry"] is not None for t in trades),
                      closed=sum(t["status"] == "Closed" for t in trades))
        output.append(result)
    return output


def clock_quote_key(symbol, clock_tag):
    symbol = symbol.removesuffix("-EQ")
    if clock_tag.startswith("FO_") and symbol.endswith(("FUT", "CE", "PE")):
        return "NFO:" + symbol
    return "NSE:" + symbol


def open_clock_keys(path, today):
    if not path.is_file():
        return set()
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
        return {clock_quote_key(symbol, tag) for symbol, tag in db.execute("""
            SELECT t.symbol, b.clock_tag FROM mc_trades t JOIN mc_baskets b ON b.id=t.basket_id
            WHERE t.entry_price IS NOT NULL AND t.exit_price IS NULL
              AND substr(b.planned_entry_ist,1,10)<=? AND substr(b.planned_exit_ist,1,10)>=?
        """, (today, today))}


def quote_marks(kite_dir, keys):
    from dotenv import dotenv_values
    from kiteconnect import KiteConnect

    config = dotenv_values(kite_dir / ".env")
    kite = KiteConnect(api_key=config["KITE_API_KEY"], timeout=5)
    kite.set_access_token((kite_dir / ".session").read_text().strip())
    quotes = {}
    instruments = sorted(keys)
    for start in range(0, len(instruments), 400):
        for key, value in kite.quote(instruments[start:start+400]).items():
            price = value.get("last_price")
            stamp = value.get("timestamp")
            if not isinstance(price, (int, float)) or not math.isfinite(price) or price <= 0 or not stamp:
                continue
            if isinstance(stamp, str):
                stamp = datetime.fromisoformat(stamp)
            if stamp.tzinfo is None:
                stamp = stamp.replace(tzinfo=IST)
            quotes[key] = {"price": price, "at": stamp.isoformat(), "depth": value.get("depth") or {}}
    return quotes


def v2_snapshot(root, today, live_quotes=None):
    # Each engine owns its ledger and uses portfolio weights instead of share quantities.
    v3_root = root.parent / "multiclock-v3-1330"
    sources = (
        ("v3_1330", v3_root / "v3_1330_short_paper.sqlite3", "v3", "b.exec_day", "b.exec_day",
         "'SELL'", "t.entry_open", "t.entry_open", "t.exit_ask", 11.5),
        ("m3b", root / "v2_m3b_paper.sqlite3", "v2", "b.trade_day", "b.planned_exit_day",
         "'BUY'", "t.entry_ltp", "t.entry_ask", "t.exit_bid", 22.0),
        ("short", root / "v2_0915_short_paper.sqlite3", "short", "b.exec_day", "b.exec_day",
         "'SELL'", "t.entry_open", "t.entry_open", "t.exit_ask", 8.0),
    )
    engines = []
    for engine, path, prefix, day, exit_day, side, entry, book_entry, book_exit, book_cost in sources:
        report = {"engine": engine, "available": False, "baskets": []}
        engines.append(report)
        if not path.is_file():
            continue
        try:
            with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
                db.row_factory = sqlite3.Row
                extra_b = ", b.g6_shift_ratio, b.size_mult" if prefix == "v3" else ", NULL AS g6_shift_ratio, NULL AS size_mult"
                extra_t = ", t.exit_reason" if prefix == "v3" else ", NULL AS exit_reason"
                rows = db.execute(f"""
                    SELECT b.id, {day} AS day, {exit_day} AS planned_exit_day, b.book, b.status,
                           b.basket_gross_bp, b.basket_net_bp, b.basket_l5_net_bp{extra_b},
                           t.id AS trade_id, t.symbol, {side} AS side, t.weight, t.cost_bp,
                           {entry} AS entry, {book_entry} AS book_entry, t.entry_ts,
                           t.exit_ltp AS exit, {book_exit} AS book_exit, t.exit_ts,
                           t.gross_bp, t.net_bp, t.l5_net_bp{extra_t}
                    FROM {prefix}_baskets b LEFT JOIN {prefix}_trades t ON t.basket_id=b.id
                    ORDER BY day DESC, b.book, t.id
                """)
                baskets = {}
                for row in rows:
                    if row["id"] not in baskets:
                        baskets[row["id"]] = {key: row[key] for key in
                            ("id", "day", "planned_exit_day", "book", "status", "basket_gross_bp",
                             "basket_net_bp", "basket_l5_net_bp", "g6_shift_ratio", "size_mult")}
                        baskets[row["id"]]["trades"] = []
                    if row["trade_id"] is None:
                        continue
                    trade = {key: row[key] for key in
                        ("trade_id", "symbol", "side", "weight", "cost_bp", "entry", "book_entry", "entry_ts",
                         "exit", "book_exit", "exit_ts", "gross_bp", "net_bp", "l5_net_bp", "exit_reason")}
                    if row["entry"] and row["exit"] is None and row["day"] <= today <= row["planned_exit_day"]:
                        quote = (live_quotes or {}).get("NSE:" + row["symbol"].removesuffix("-EQ"))
                        if quote and row["entry_ts"]:
                            entered = datetime.fromisoformat(row["entry_ts"])
                            if entered.tzinfo is None:
                                entered = entered.replace(tzinfo=IST)
                            marked = datetime.fromisoformat(quote["at"])
                            if marked >= entered and marked.astimezone(IST).date().isoformat() == today:
                                sign = 1 if row["side"] == "BUY" else -1
                                trade.update(mark=quote["price"], mark_at=quote["at"],
                                             open_net_bp=sign * (quote["price"] / row["entry"] - 1) * 10000 - row["cost_bp"])
                                levels = quote["depth"].get("buy" if sign == 1 else "sell", ())
                                prices = [level["price"] for level in levels if level["price"] > 0 and level["quantity"] > 0]
                                if prices and row["book_entry"] and row["book_entry"] > 0:
                                    mark = max(prices) if sign == 1 else min(prices)
                                    trade.update(book_mark=mark,
                                                 open_l5_net_bp=sign * (mark / row["book_entry"] - 1) * 10000 - book_cost)
                    baskets[row["id"]]["trades"].append(trade)
                report.update(available=True, baskets=list(baskets.values()))
        except sqlite3.Error:
            logging.exception("V2 %s ledger read failed", engine)
    return engines


def multiclock_snapshot(path, quotes_db, today, live_quotes=None):
    if not path.is_file():
        return None
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
        db.row_factory = sqlite3.Row
        rows = db.execute("""
            SELECT b.id, b.trade_day, b.clock_tag, b.name, b.planned_entry_ist, b.planned_exit_ist,
                   t.id AS trade_id, t.symbol, t.side, t.qty, t.entry_price, t.exit_price,
                   t.entry_at, t.exit_at, t.guardrail_note
            FROM mc_baskets b LEFT JOIN mc_trades t ON t.basket_id = b.id
            ORDER BY b.trade_day DESC, b.planned_entry_ist, b.name, t.id
        """)
        baskets = {}
        marks = {row["symbol"]: row for row in quotes_db.execute(
            "SELECT symbol,price,at FROM marks WHERE day=?", (today,))}
        for row in rows:
            if row["id"] not in baskets:
                baskets[row["id"]] = {key: row[key] for key in
                    ("id", "trade_day", "clock_tag", "name", "planned_entry_ist", "planned_exit_ist")}
                baskets[row["id"]]["trades"] = []
            if row["trade_id"] is not None:
                trade = {key: row[key] for key in
                         ("symbol", "side", "qty", "entry_price", "exit_price", "entry_at", "exit_at", "guardrail_note")}
                mark = (live_quotes or {}).get(clock_quote_key(row["symbol"], row["clock_tag"]))
                if mark and row["entry_at"] and row["exit_price"] is None:
                    entered = datetime.fromisoformat(row["entry_at"]).replace(tzinfo=IST)
                    marked = datetime.fromisoformat(mark["at"])
                    if marked >= entered and marked.astimezone(IST).date().isoformat() == today:
                        trade.update(mark=mark["price"], mark_at=mark["at"])
                        buy_to_close = row["side"] == "SELL"
                        price = book_price(mark["depth"].get("sell" if buy_to_close else "buy", ()),
                                           row["qty"], buy_to_close) if row["qty"] > 0 else None
                        if price is not None:
                            trade.update(book_mark=price, book_mark_at=mark["at"])
                elif row["entry_at"] and row["exit_price"] is None and not row["clock_tag"].startswith("FO_"):
                    mark = marks.get(row["symbol"].removesuffix("-EQ"))
                    entered = datetime.fromisoformat(row["entry_at"]).replace(tzinfo=IST)
                    if mark and datetime.fromisoformat(mark["at"]) >= entered:
                        trade.update(mark=mark["price"], mark_at=mark["at"])
                baskets[row["id"]]["trades"].append(trade)
        return list(baskets.values())


_LIVE_CACHE = {"at": 0.0, "data": None}
_LIVE_LOCK = threading.Lock()
_QUEUED_STATUSES = {
    "OPEN", "TRIGGER PENDING", "AMO REQ RECEIVED", "PUT ORDER REQ RECEIVED",
    "VALIDATION PENDING", "OPEN PENDING", "MODIFY PENDING", "CANCEL PENDING",
}


def live_kite_snapshot(kite_dir):
    """Strictly READ-ONLY Zerodha Kite live account snapshot (margins, orders, positions). Zero write/order actions."""
    import time as _time
    now_ts = _time.monotonic()
    with _LIVE_LOCK:
        if _LIVE_CACHE["data"] is not None and (now_ts - _LIVE_CACHE["at"]) < 5.0:
            return _LIVE_CACHE["data"]

    now_iso = datetime.now(IST).isoformat()
    empty_payload = {
        "read_only": True,
        "connected": False,
        "status": "Zerodha Kite session not configured locally",
        "updated_at": now_iso,
        "summary": {
            "total_locked_capital": 0.0,
            "available_cash": 0.0,
            "total_equity": 0.0,
            "running_unrealized": 0.0,
            "exited_realized": 0.0,
            "total_day_pnl": 0.0,
            "queued_count": 0,
            "running_count": 0,
            "exited_count": 0,
            "rejected_count": 0,
        },
        "queued_orders": [],
        "running_positions": [],
        "exited_positions": [],
        "order_history": [],
    }

    env_file = kite_dir / ".env"
    sess_file = kite_dir / ".session"
    if not env_file.is_file() or not sess_file.is_file():
        return empty_payload

    try:
        from dotenv import dotenv_values
        from kiteconnect import KiteConnect

        config = dotenv_values(env_file)
        api_key = config.get("KITE_API_KEY")
        token = sess_file.read_text().strip()
        if not api_key or not token:
            empty_payload["status"] = "Waiting for daily Zerodha Kite login (.session)"
            return empty_payload

        kite = KiteConnect(api_key=api_key, timeout=6)
        kite.set_access_token(token)

        # Strictly read-only GET calls: margins, orders, positions
        margins_raw = kite.margins("equity") or {}
        orders_raw = kite.orders() or []
        pos_raw = kite.positions() or {}

        avail = margins_raw.get("available") or {}
        util = margins_raw.get("utilised") or {}
        available_cash = float(avail.get("live_balance") or avail.get("cash") or 0.0)
        used_margin = float(util.get("debits") or 0.0)
        total_equity = float(margins_raw.get("net") or (available_cash + used_margin))

        queued_orders = []
        order_history = []
        rejected_count = 0
        for o in orders_raw:
            st = str(o.get("status") or "").upper()
            ts = o.get("order_timestamp") or o.get("exchange_timestamp")
            ts_str = ts.isoformat() if hasattr(ts, "isoformat") else (str(ts) if ts else "")
            item = {
                "order_id": str(o.get("order_id") or ""),
                "symbol": str(o.get("tradingsymbol") or ""),
                "exchange": str(o.get("exchange") or "NSE"),
                "side": str(o.get("transaction_type") or ""),
                "product": str(o.get("product") or ""),
                "variety": str(o.get("variety") or ""),
                "order_type": str(o.get("order_type") or ""),
                "qty": int(o.get("quantity") or 0),
                "filled_qty": int(o.get("filled_quantity") or 0),
                "pending_qty": int(o.get("pending_quantity") or 0),
                "price": float(o.get("price") or 0.0),
                "trigger_price": float(o.get("trigger_price") or 0.0),
                "average_price": float(o.get("average_price") or 0.0),
                "status": st,
                "status_message": str(o.get("status_message") or ""),
                "timestamp": ts_str,
                "tag": str(o.get("tag") or ""),
            }
            if st in _QUEUED_STATUSES:
                queued_orders.append(item)
            else:
                if st == "REJECTED":
                    rejected_count += 1
                order_history.append(item)

        queued_orders.sort(key=lambda x: x["timestamp"], reverse=True)
        order_history.sort(key=lambda x: x["timestamp"], reverse=True)

        running_positions = []
        exited_positions = []
        running_unrealized = 0.0
        exited_realized = 0.0
        notional_locked = 0.0

        day_positions = pos_raw.get("day") or pos_raw.get("net") or []
        for p in day_positions:
            qty = int(p.get("quantity") or 0)
            buy_qty = int(p.get("buy_quantity") or 0)
            sell_qty = int(p.get("sell_quantity") or 0)
            avg = float(p.get("average_price") or 0.0)
            ltp = float(p.get("last_price") or 0.0)
            pnl = float(p.get("pnl") or p.get("m2m") or 0.0)
            realized = float(p.get("realised") or 0.0)
            unrealized = float(p.get("unrealised") or 0.0)
            product = str(p.get("product") or "")
            symbol = str(p.get("tradingsymbol") or "")
            exchange = str(p.get("exchange") or "NSE")

            if qty != 0:
                abs_qty = abs(qty)
                side = "LONG" if qty > 0 else "SHORT"
                gross_val = abs_qty * (avg if avg > 0 else ltp)
                notional_locked += gross_val
                mtm = unrealized if unrealized != 0.0 else pnl
                running_unrealized += mtm
                pnl_pct = ((ltp - avg) / avg * 100.0 * (1 if qty > 0 else -1)) if avg > 0 and ltp > 0 else 0.0
                running_positions.append({
                    "symbol": symbol,
                    "exchange": exchange,
                    "product": product,
                    "side": side,
                    "qty": abs_qty,
                    "avg_price": avg,
                    "ltp": ltp,
                    "notional": gross_val,
                    "pnl": mtm,
                    "pnl_pct": pnl_pct,
                })
            elif buy_qty > 0 or sell_qty > 0:
                closed_pnl = realized if realized != 0.0 else pnl
                exited_realized += closed_pnl
                exited_positions.append({
                    "symbol": symbol,
                    "exchange": exchange,
                    "product": product,
                    "closed_qty": max(buy_qty, sell_qty),
                    "buy_price": float(p.get("buy_price") or 0.0),
                    "sell_price": float(p.get("sell_price") or 0.0),
                    "ltp": ltp,
                    "realized_pnl": closed_pnl,
                })

        total_locked = used_margin if used_margin > 0 else notional_locked
        payload = {
            "read_only": True,
            "connected": True,
            "status": f"Zerodha Kite live (read-only) · {datetime.now(IST):%H:%M:%S} IST",
            "updated_at": now_iso,
            "summary": {
                "total_locked_capital": total_locked,
                "available_cash": available_cash,
                "total_equity": total_equity,
                "running_unrealized": running_unrealized,
                "exited_realized": exited_realized,
                "total_day_pnl": running_unrealized + exited_realized,
                "queued_count": len(queued_orders),
                "running_count": len(running_positions),
                "exited_count": len(exited_positions),
                "rejected_count": rejected_count,
            },
            "queued_orders": queued_orders,
            "running_positions": running_positions,
            "exited_positions": exited_positions,
            "order_history": order_history,
        }
        with _LIVE_LOCK:
            _LIVE_CACHE["at"] = now_ts
            _LIVE_CACHE["data"] = payload
        return payload
    except Exception as exc:
        empty_payload["status"] = f"Kite read-only unavailable ({type(exc).__name__})"
        return empty_payload


def vm_health_snapshot(base_dir: Path, kite_dir: Path) -> dict:
    """Strictly read-only VM health & morning-boot heartbeat (zero secrets exposed)."""
    import shutil, subprocess
    now = datetime.now(IST)
    today_str = now.date().isoformat()

    # Kite session freshness
    sess_file = kite_dir / ".session"
    kite_ok = False
    kite_updated = None
    if sess_file.is_file():
        mtime = datetime.fromtimestamp(sess_file.stat().st_mtime, tz=IST)
        kite_updated = mtime.strftime("%Y-%m-%d %H:%M IST")
        kite_ok = mtime.date().isoformat() == today_str

    # Safety lock & ONNX 4F-G6 presence
    stop_live = (base_dir / "STOP_LIVE_TRADING").exists()
    v3_mod = base_dir / "multiclock-v3-1330" / "models"
    onnx_4f = all((v3_mod / fn).is_file() for fn in ("tapefm_v2_prod.onnx", "heatmap2d_prod.onnx", "g5_qdist_prod.onnx"))

    # Latest bars & pre-open archive
    bars_dir = base_dir / "multiclock-v2-m3b" / "intraday_bars"
    bars_files = sorted(bars_dir.glob("bars_*.parquet")) if bars_dir.is_dir() else []
    latest_bars = bars_files[-1].name if bars_files else None
    po_dir = base_dir / "multiclock-v2-m3b" / "preopen_archive"
    po_files = sorted(po_dir.glob("nse_preopen_summary_*.parquet")) if po_dir.is_dir() else []
    latest_preopen = po_files[-1].name if po_files else None

    # RAM & Disk (Linux /proc/meminfo + shutil.disk_usage)
    ram_total_mb = None
    ram_avail_mb = None
    if os.path.isfile("/proc/meminfo"):
        try:
            with open("/proc/meminfo") as f:
                for line in f:
                    if line.startswith("MemTotal:"):
                        ram_total_mb = int(line.split()[1]) // 1024
                    elif line.startswith("MemAvailable:"):
                        ram_avail_mb = int(line.split()[1]) // 1024
        except OSError:
            pass
    try:
        du = shutil.disk_usage(base_dir)
        disk_free_gb = round(du.free / (1024 ** 3), 1)
        disk_total_gb = round(du.total / (1024 ** 3), 1)
    except OSError:
        disk_free_gb = disk_total_gb = None

    # Live daemon checks on Linux
    daemons = []
    checks = [
        ("V3 Full NSE-4F-G6", "v3_0915_to_1330_champ_daemon.py"),
        ("V2 5-Tier BTST", "v2_m3b_5tier_daemon.py"),
        ("V2 09:15 Short", "v2_0915_short_daemon.py"),
        ("L5 Orderbook Collector", "collect_nse1500_l5_orderbook_vm.py"),
        ("System V1 Clocks", "active_paper_clocks.py"),
        ("Basket Desk Web", "server.py"),
    ]
    if os.name == "posix":
        for label, pat in checks:
            try:
                rc = subprocess.run(["pgrep", "-f", pat], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=1).returncode
                daemons.append({"name": label, "alive": rc == 0})
            except Exception:
                daemons.append({"name": label, "alive": False})
    else:
        for label, _ in checks:
            daemons.append({"name": label, "alive": label == "Basket Desk Web"})

    return {
        "checked_at": now.strftime("%Y-%m-%d %H:%M:%S IST"),
        "env": "GCP VM" if os.name == "posix" else "Local Preview",
        "kite_session_ok": kite_ok,
        "kite_updated": kite_updated,
        "stop_live_trading": stop_live,
        "onnx_4f_active": onnx_4f,
        "latest_bars": latest_bars,
        "latest_preopen": latest_preopen,
        "ram_avail_mb": ram_avail_mb,
        "ram_total_mb": ram_total_mb,
        "disk_free_gb": disk_free_gb,
        "disk_total_gb": disk_total_gb,
        "daemons": daemons,
    }


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, db_path, kotak_path, monitor, quote_state, kite_dir=None, read_only=False, **kwargs):
        self.db_path, self.monitor = db_path, monitor
        self.kotak_path = kotak_path
        self.read_only = read_only
        self.quote_state = quote_state
        self.kite_dir = kite_dir or ROOT
        super().__init__(*args, directory=str(ROOT / "dist"), **kwargs)

    def send_json(self, status, value):
        body = json.dumps(value, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self.local_host():
            self.send_error(403)
            return
        if self.path == "/api/baskets":
            with closing(connect(self.db_path)) as db, closing(connect(self.kotak_path)) as kotak:
                now = datetime.now(IST)
                try:
                    clocks = multiclock_snapshot(self.db_path.parent / "multiclock-dec11" / "multiclock_paper.sqlite3",
                                                db, now.date().isoformat(), self.quote_state["quotes"])
                except sqlite3.Error:
                    clocks = None
                    logging.exception("Multi-clock ledger read failed")
                v2 = v2_snapshot(self.db_path.parent / "multiclock-v2-m3b", now.date().isoformat(),
                                 self.quote_state["quotes"])
                self.send_json(200, {"v2": v2, "multiclock": clocks, "baskets": snapshot(db, now, live_quotes=self.quote_state["quotes"]), "book_baskets": snapshot(db, now, book=True, live_quotes=self.quote_state["quotes"]),
                                     "kotak_baskets": snapshot(kotak, now),
                                     "kotak_book_baskets": snapshot(kotak, now, book=True),
                                     "kotak_last_quote": kotak.execute("SELECT max(at) FROM marks").fetchone()[0],
                                     "read_only": self.read_only, "clock_quote_status": self.quote_state["status"], **self.monitor})
        elif self.path == "/api/live":
            self.send_json(200, live_kite_snapshot(self.kite_dir))
        elif self.path == "/api/health":
            self.send_json(200, vm_health_snapshot(self.db_path.parent, self.kite_dir))
        elif (self.path in {"/", "/manifest.webmanifest"} or
              self.path.startswith(("/assets/", "/icons/"))):
            super().do_GET()
        else:
            self.send_error(404)

    def do_POST(self):
        if self.read_only:
            self.send_json(405, {"error": "The mobile dashboard is read-only."})
            return
        if self.path != "/api/baskets":
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if not self.local_host() or (origin and origin != f"http://{self.headers.get('Host')}"):
            self.send_json(403, {"error": "Use the dashboard on its local address."})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if self.headers.get_content_type() != "application/json" or not 0 < size <= 1_000_000:
                raise ValueError("Expected a JSON upload below 1 MB.")
            payload = json.loads(self.rfile.read(size))
            with closing(connect(self.db_path)) as db:
                basket_id = submit(db, payload, datetime.now(IST))
            self.send_json(201, {"id": basket_id})
        except sqlite3.IntegrityError:
            self.send_json(409, {"error": "That date, category, and K are already queued."})
        except (ValueError, AttributeError, TypeError, KeyError, OverflowError, csv.Error):
            self.send_json(400, {"error": "Check the session, category, K, prices and quantities. Use the selected Champion basket CSV with matching BUY and SELL counts."})

    def local_host(self):
        if self.read_only:
            # This listener is bound to loopback. The private HTTPS proxy
            # authenticates remote devices and may forward the public-facing Host.
            return True
        host = self.headers.get("Host", "")
        name, _, port = host.partition(":")
        return name in {"127.0.0.1", "localhost"} and (not port or port.isdecimal())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--feed", type=Path, default=ROOT.parent / "market_data_nse1000")
    parser.add_argument("--db", type=Path, default=ROOT / "paper.sqlite3")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--mobile-port", type=int, help="Loopback port for the read-only HTTPS proxy")
    args = parser.parse_args()
    setup(args.db)
    kotak_path = args.db.with_name(f"{args.db.stem}-kotak.sqlite3")
    setup(kotak_path)
    sync_kotak_baskets(kotak_path, args.db)
    stop = threading.Event()
    monitor = {"feed": "Waiting for collector", "checked_at": None}
    quote_state = {"quotes": {}, "status": "Waiting for quotes"}

    def clock_quote_worker():
        path = args.db.parent / "multiclock-dec11" / "multiclock_paper.sqlite3"
        completed_day = None
        while not stop.is_set():
            now = datetime.now(IST)
            today = now.date().isoformat()
            try:
                if now.time() < ENTRY_START or now.weekday() >= 5:
                    quote_state.update(quotes={}, status="Market closed")
                elif now.time() < MARK_END or completed_day != today:
                    keys = open_clock_keys(path, today)
                    for engine in v2_snapshot(args.db.parent / "multiclock-v2-m3b", today):
                        for basket in engine["baskets"]:
                            if basket["day"] <= today <= basket["planned_exit_day"] and basket["status"] == "OPEN":
                                keys.update("NSE:" + trade["symbol"].removesuffix("-EQ") for trade in basket["trades"]
                                            if trade["entry"] and trade["exit"] is None)
                    with closing(connect(args.db)) as db:
                        keys.update("NSE:" + row[0].removesuffix("-EQ") for row in db.execute("""
                            SELECT DISTINCT t.symbol FROM trades t JOIN baskets b ON b.id=t.basket
                            WHERE b.day=? AND (t.entry IS NOT NULL AND t.exit IS NULL OR
                                EXISTS (SELECT 1 FROM book_fills f WHERE f.basket=t.basket AND f.symbol=t.symbol AND f.phase='entry')
                                AND NOT EXISTS (SELECT 1 FROM book_fills f WHERE f.basket=t.basket AND f.symbol=t.symbol AND f.phase='exit'))
                        """, (today,)))
                    quotes = quote_marks(args.feed.parent, keys) if keys else {}
                    newest = max((datetime.fromisoformat(q["at"]) for q in quotes.values()), default=None)
                    status = f"Last quote {newest.astimezone(IST):%H:%M:%S} IST" if newest else "Waiting for quotes"
                    quote_state.update(quotes=quotes, status=status)
                    if now.time() >= MARK_END:
                        completed_day = today
                else:
                    quote_state["status"] = "Market closed · Last available quotes"
            except Exception as exc:
                quote_state["status"] = "Quote refresh failed · Last available quotes"
                logging.warning("Multi-clock quote refresh failed (%s)", type(exc).__name__)
            stop.wait(5)

    def worker():
        while not stop.is_set():
            try:
                if args.feed.is_dir():
                    read_feed(args.db, args.feed)
                    monitor.update(feed="Collector storage connected", checked_at=datetime.now(IST).isoformat())
            except Exception:
                logging.exception("Collector read failed")
                monitor.update(feed="Collector read failed", checked_at=datetime.now(IST).isoformat())
            try:
                sync_kotak_baskets(kotak_path, args.db)
            except sqlite3.Error:
                logging.exception("Kotak basket sync failed")
            stop.wait(5)

    threading.Thread(target=worker, daemon=True).start()
    threading.Thread(target=clock_quote_worker, daemon=True).start()
    mobile = None
    try:
        with ThreadingHTTPServer(("127.0.0.1", args.port),
                                 partial(Handler, db_path=args.db, kotak_path=kotak_path, monitor=monitor,
                                         quote_state=quote_state, kite_dir=args.feed.parent)) as server:
            if args.mobile_port is not None:
                mobile = ThreadingHTTPServer(("127.0.0.1", args.mobile_port),
                                             partial(Handler, db_path=args.db, kotak_path=kotak_path, monitor=monitor,
                                                     quote_state=quote_state, kite_dir=args.feed.parent, read_only=True))
                threading.Thread(target=mobile.serve_forever, daemon=True).start()
            server.serve_forever()
    finally:
        stop.set()
        if mobile is not None:
            mobile.shutdown()
            mobile.server_close()


if __name__ == "__main__":
    main()
