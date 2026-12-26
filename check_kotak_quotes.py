"""Verify Kotak Neo NSE cash quotes before connecting a paper feed."""

from getpass import getpass
from math import isfinite

from neo_api_client import NeoAPI


def main():
    consumer_key = getpass("Paste the Kotak Neo Trade API consumer key: ").strip()
    if not consumer_key:
        raise SystemExit("No consumer key entered.")

    instruments = [
        {"instrument_token": "1333", "exchange_segment": "nse_cm"},
        {"instrument_token": "2885", "exchange_segment": "nse_cm"},
    ]
    try:
        client = NeoAPI(consumer_key=consumer_key, environment="prod")
        quotes = client.quotes(instrument_tokens=instruments, quote_type="all")
    except Exception as exc:
        raise SystemExit(f"Kotak quote request failed ({type(exc).__name__}).") from None

    if not isinstance(quotes, list):
        raise SystemExit("Kotak did not return quotes. Check the consumer key and API activation.")

    expected = {"HDFCBANK-EQ", "RELIANCE-EQ"}
    received = set()
    for quote in quotes:
        symbol = quote.get("display_symbol")
        if symbol not in expected:
            continue
        raw_price = quote.get("ltp")
        try:
            price = float(raw_price)
        except (TypeError, ValueError):
            price = 0
        if not isfinite(price) or price <= 0:
            continue
        depth = quote.get("depth") or {}
        print(f"{symbol}: LTP {price:.2f}, quote timestamp {quote.get('lstup_time')}, "
              f"{len(depth.get('buy') or [])} bid and {len(depth.get('sell') or [])} ask levels returned")
        received.add(symbol)

    if missing := expected - received:
        raise SystemExit("No valid LTP received for " + ", ".join(sorted(missing)))
    print("Kotak quote check passed. Quotes may reflect the last session when the market is closed.")


if __name__ == "__main__":
    main()
