"""Check Kotak Neo market depth without calling the order API."""

import asyncio
from getpass import getpass
from pathlib import Path

from dotenv import dotenv_values
from neo_api_client import NeoAPI
from neo_api_client.websocket.feed import SFeedScrip, WsToken


async def check_depth(client):
    async with client.create_websocket() as ws:
        await ws.subscribe_depth([WsToken("nse_cm", "1333"), WsToken("nse_cm", "2885")])
        print("Subscribed to HDFCBANK and RELIANCE. Waiting for market depth...", flush=True)
        remaining = {"1333", "2885"}
        async for message in ws:
            if not isinstance(message, SFeedScrip) or not (message.buy and message.sell):
                continue
            token = str(message.instrument_token)
            if token not in remaining or not (message.buy[0].price > 0 and message.sell[0].price > 0):
                continue
            print(f"{message.trading_symbol or token}: LTP {message.last_traded_price:.2f}, "
                  f"bid {message.buy[0].price:.2f}, ask {message.sell[0].price:.2f}")
            remaining.remove(token)
            if not remaining:
                return True
    return False


def main():
    config = dotenv_values(Path(__file__).resolve().parents[1] / ".env", interpolate=False)
    key = config.get("NEO_CONSUMER_KEY") or getpass("Kotak Trade API consumer key: ").strip()
    mobile = config.get("NEO_MOBILE_NUMBER") or getpass("Registered mobile number including +91: ").strip()
    ucc = config.get("NEO_UCC") or getpass("Kotak UCC (client code from Profile): ").strip()
    mpin = config.get("NEO_MPIN") or getpass("Kotak trading MPIN: ").strip()
    totp = getpass("Current 6-digit authenticator code: ").strip()
    if not all((key, mobile, ucc, mpin)) or len(totp) != 6 or not totp.isascii() or not totp.isdigit():
        raise SystemExit("Missing login details or invalid authenticator code format.")

    step = "initialization"
    try:
        client = NeoAPI(consumer_key=key, environment="prod")
        step = "TOTP login"
        login = client.totp_login(mobile_number=mobile, ucc=ucc, totp=totp)
        if login.get("data", {}).get("kType") != "View":
            raise SystemExit("Kotak did not accept TOTP login. Check your mobile, UCC and current code.")
        step = "MPIN validation"
        session = client.totp_validate(mpin=mpin)
        if session.get("data", {}).get("kType") != "Trade":
            raise SystemExit("Kotak did not accept MPIN validation.")
        print("Kotak authentication passed.")
        step = "market depth"
        if not asyncio.run(asyncio.wait_for(check_depth(client), timeout=35)):
            raise SystemExit("The stream closed before both stocks returned market depth.")
    except asyncio.TimeoutError:
        raise SystemExit("Timed out waiting for market depth. Check again during the NSE session.") from None
    except Exception as exc:
        raise SystemExit(f"Kotak {step} failed ({type(exc).__name__}).") from None
    print("Market depth check passed for both stocks.")


if __name__ == "__main__":
    main()
