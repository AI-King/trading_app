#!/usr/bin/env bash
set -eu
umask 077
cd "$HOME/basket-trader"
test -f paper-kotak.sqlite3
test -x .kotak-venv/bin/python
IFS= read -r auth
exec 9>kotak-paper.lock
flock -n 9 || { echo "Kotak paper feed is already running."; exit 1; }
log="kotak-paper-$(TZ=Asia/Kolkata date +%F).log"
printf '%s\n' "$auth" | nohup .kotak-venv/bin/python -u kotak_paper_feed.py paper-kotak.sqlite3 >>"$log" 2>&1 &
unset auth
pid=$!
sleep 6
if ! kill -0 "$pid" 2>/dev/null; then
    tail -n 12 "$log"
    exit 1
fi
echo "Kotak paper feed is running on the VM. Log: $log"
