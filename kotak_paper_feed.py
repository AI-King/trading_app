"""Write Kotak cash market data to the separate paper execution ledger."""

import asyncio
import csv
import io
import json
import logging
import sys
from contextlib import closing
from datetime import datetime, time, timezone
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen

from neo_api_client import NeoAPI
from neo_api_client.websocket.feed import SFeedScrip, WsToken

from server import IST, MARK_END, apply_quotes, connect

LOG = logging.getLogger(__name__)


def instruments(client):
    url = client.scrip_master(exchange_segment="nse_cm")
    if not isinstance(url, str) or urlsplit(url).scheme != "https":
        raise RuntimeError("Kotak did not return the NSE cash instrument file.")
    with urlopen(url, timeout=30) as source, io.TextIOWrapper(source, encoding="utf-8-sig") as stream:
        return {
            row["pTrdSymbol"].removesuffix("-EQ"): row["pSymbol"]
            for row in csv.DictReader(stream)
            if row["pTrdSymbol"].endswith("-EQ")
        }


async def subscribe(ws, db, day, master, subscribed):
    last_symbols = set()
    while True:
        symbols = {row[0] for row in db.execute("""SELECT DISTINCT symbol FROM trades
            JOIN baskets ON basket=id WHERE day=?""", (day,))}
        if symbols != last_symbols:
            missing = symbols - master.keys()
            if missing:
                LOG.warning("NSE EQ instruments missing from Kotak master: %s", ", ".join(sorted(missing)))
            new = {master[symbol]: symbol for symbol in sorted(symbols - missing)}
            pending = new.keys() - subscribed.keys()
            # Update the mapping first so a quote received with the acknowledgement is usable.
            subscribed.update(new)
            if pending:
                await ws.subscribe_depth([WsToken("nse_cm", token) for token in sorted(pending)])
                LOG.info("Subscribed to %d Kotak instruments", len(subscribed))
            last_symbols = symbols
        await asyncio.sleep(3)


def paper_row(message, subscribed, stamp):
    symbol = subscribed.get(str(message.instrument_token))
    if symbol is None or message.auction or message.last_traded_price <= 0:
        return None
    updated = datetime.fromtimestamp(message.last_update_time, timezone.utc)
    if updated.astimezone(IST).date() != stamp.astimezone(IST).date():
        return None
    quote = {
        "ohlc": {"open": message.open_price},
        "depth": {
            "buy": [level.model_dump() for level in message.buy[:5]],
            "sell": [level.model_dump() for level in message.sell[:5]],
        },
    }
    return dict(received_at_utc=stamp, symbol=symbol, last_price=message.last_traded_price,
                quote_json=json.dumps(quote))


async def consume(ws, subscribed, rows):
    async for message in ws:
        if isinstance(message, SFeedScrip):
            row = paper_row(message, subscribed, datetime.now(timezone.utc))
            if row:
                rows.append(row)


async def flush_quotes(db, day, rows):
    while True:
        await asyncio.sleep(1)
        if rows:
            with db:
                apply_quotes(db, day, rows)
            rows.clear()


async def capture(client, db, day, master):
    async with client.create_websocket() as ws:
        subscribed, rows = {}, []
        tasks = [
            asyncio.create_task(subscribe(ws, db, day, master, subscribed)),
            asyncio.create_task(consume(ws, subscribed, rows)),
            asyncio.create_task(flush_quotes(db, day, rows)),
        ]
        try:
            end = datetime.combine(datetime.fromisoformat(day).date(), MARK_END, IST)
            done, _ = await asyncio.wait(tasks, timeout=max(0, (end - datetime.now(IST)).total_seconds()),
                                         return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
            if done:
                raise ConnectionError("Kotak stream closed before the session ended.")
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            if rows:
                with db:
                    apply_quotes(db, day, rows)


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("neo_api_client").setLevel(logging.WARNING)
    db_path = Path(sys.argv[1])
    now = datetime.now(IST)
    if now.weekday() >= 5 or now.time() >= MARK_END:
        raise SystemExit("Start Kotak on the NSE session date before the market closes.")
    config = json.loads(sys.stdin.readline())
    client = NeoAPI(consumer_key=config["key"], environment="prod")
    login = client.totp_login(mobile_number=config["mobile"], ucc=config["ucc"], totp=config["totp"])
    if login.get("data", {}).get("kType") != "View":
        raise SystemExit("Kotak rejected TOTP authentication.")
    session = client.totp_validate(mpin=config["mpin"])
    if session.get("data", {}).get("kType") != "Trade":
        raise SystemExit("Kotak rejected MPIN validation.")
    del config
    LOG.info("Kotak authentication passed")
    master = instruments(client)
    if not master:
        raise SystemExit("Kotak NSE cash instrument master is empty.")
    with closing(connect(db_path)) as db:
        for attempt in range(3):
            try:
                asyncio.run(capture(client, db, now.date().isoformat(), master))
                return
            except Exception as exc:
                LOG.warning("Kotak capture attempt %d failed (%s)", attempt + 1, type(exc).__name__)
    raise SystemExit("Kotak capture ended before the session close.")


if __name__ == "__main__":
    main()
