# Basket Trader

Paper trading dashboard for desktop and mobile. The opening basket view compares the Zerodha and Kotak paper ledgers. System V1 and System V2 display their own strategy baskets, live market marks and closed results. The Short-only view filters V2 to short-only books, and History groups realized P&L by exit date. V2 uses an editable paper capital amount to translate weighted basis-point returns into rupees.

The strategy ledgers, market-data files and broker login settings are external runtime data. Start with `pip install -r requirements.txt` and `npm ci`, then build the frontend with `npm run build`. The optional Kotak feed also requires its Neo API client. The dashboard reads V1 and V2 SQLite ledgers from the deployed `multiclock-dec11` and `multiclock-v2-m3b` folders next to the opening-basket database. Live quote marks use the Kite configuration and session file in the collector feed's parent directory.

Import a selected Champion picks CSV containing `symbol,side,qty,price_1510` and optionally `score`. Choose the actual NSE trade session explicitly, since the date in the prediction filename can describe the scoring session. Queue a separate file for each category and K. Each basket keeps the supplied quantities and needs K buys and K sells. The app retains the full prediction row for review.

The simulator reads the authenticated Kite collector's Parquet output. It uses the first observed positive quote in the 09:15:00–09:15:30 IST entry window and the 15:15–15:22 IST exit window. A missing quote leaves the corresponding fill missing. Simulated prices use observed last prices. The app records the quote time and seconds after 09:15. Entry slippage measures the signed difference from Kite's reported session open in basis points. Positive values indicate worse simulated prices on both sides. These quotes cannot measure actual auction fills, bid-ask spread, or market impact. Open P&L uses the latest observed last price before fees. Net closed P&L deducts the modeled fees for both fills. The dashboard estimates required margin at the selected paper leverage.

From this directory, build the local UI with `npm ci` and `npm run build`. Run `python server.py --feed <collector-data-directory>` with PyArrow and timezone data installed. Open `http://127.0.0.1:8765`. The server and SQLite ledger can run on the collector VM while the laptop is off.

Open the VM dashboard from Windows with the Google Cloud CLI and an SSH tunnel.

```powershell
gcloud compute ssh patil_mukesh230@nse1000-kite-third --project=nifty500-kite-collector --zone=asia-south1-c --tunnel-through-iap --ssh-flag=-N --ssh-flag=-L --ssh-flag=8765:127.0.0.1:8765
```

The daily Kite login belongs to the collector. The simulator uses that market data feed, and each trade is a record in its SQLite ledger. Queueing a basket does not call the broker's order API.

## Paper fill comparison

Use **Last price** for the original simulation or **Order book** for the comparison. Both use the same queued baskets. The order-book simulation buys from the lowest visible asks and sells into the highest visible bids, averaging the prices needed for the whole quantity at entry and at the 15:15 exit. There is no price cap. A position can miss its fill when the displayed depth cannot cover the full quantity in a snapshot. Each basket is simulated independently against the recorded snapshots.

The NSE 1000 collector uses full depth only for symbols in the day's ledger when started with `--basket-db`. Other symbols keep quote mode on the same WebSocket. On the VM, install `deployment/kite-nse1000-basket-depth.conf` as a drop-in for `kite-nse1000.service`.

## Zerodha and Kotak Neo comparison

The dashboard has a section per broker. A single upload is copied to the Kotak paper ledger for sessions from 10 December 2026 onward. Both brokers show the last-price and order-book simulations with their own quotes and session opens. The upload's leverage and cost per fill are shared simulation inputs.

On each trading day, start the Mumbai VM and queue the picks before 09:15 IST. From the project root on the laptop, run `pwsh -File .\basket_trader\start-kotak-paper.ps1` before the open and enter the current Kotak authenticator code into the masked prompt. The launcher reads the other Kotak login settings from the local `.env` and sends them over SSH for that login. The VM subscribes only to symbols in the day's paper baskets and stops the feed at 15:30 IST. Kotak's paper collector only requests market data.

## Android dashboard

Basket Trader installs as a standalone app from Chrome on Android. The Android view shows the same baskets, fills, slippage, and P&L as the laptop. It refreshes every five seconds while open. The VM reads the Kite feed and retains the ledger when the laptop is off.

On the VM, install `mobile.conf` as a drop-in for `basket-paper.service` and restart the paper service. This adds an HTTP listener on `127.0.0.1:8766` for reading the ledger. The laptop can continue using port 8765 over SSH.

Join the VM and Android phone to the same Tailscale network. With MagicDNS and HTTPS enabled, run `sudo tailscale serve --bg http://127.0.0.1:8766` on the VM. Open the HTTPS URL printed by Serve in Chrome on the phone and choose **Add to Home screen → Install**. Use Tailscale Serve so access stays within the private network. The phone needs only its Tailscale sign-in. Kite tokens remain on the collector.
