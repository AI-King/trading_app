$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$python = Join-Path $root '.venv\Scripts\python.exe'
$cli = Join-Path $env:LOCALAPPDATA 'Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd'
if (-not (Test-Path -LiteralPath $cli)) {
    $cli = (Get-Command gcloud.cmd).Source
}

$readConfig = @'
import json
import sys
from dotenv import dotenv_values

config = dotenv_values(sys.argv[1], interpolate=False)
fields = {"key": "NEO_CONSUMER_KEY", "mobile": "NEO_MOBILE_NUMBER", "ucc": "NEO_UCC", "mpin": "NEO_MPIN"}
if any(not config.get(name) for name in fields.values()):
    raise SystemExit("Missing Kotak settings in the local .env.")
print(json.dumps({field: config[name] for field, name in fields.items()}))
'@
$settings = & $python -c $readConfig (Join-Path $root '.env') | ConvertFrom-Json -AsHashtable
if ($LASTEXITCODE -ne 0 -or -not $settings) {
    throw 'Unable to load the Kotak login settings.'
}

$sendLogin = @'
import subprocess
import sys
from pathlib import Path

sdk = Path(sys.argv[1]).resolve().parent.parent
proxy = [
    str(sdk / "platform" / "bundledpython" / "python.exe"), "-S", str(sdk / "lib" / "gcloud.py"),
    "compute", "start-iap-tunnel", "nse1000-kite-third", "%port", "--listen-on-stdin",
    "--project=nifty500-kite-collector", "--zone=asia-south1-c", "--verbosity=warning",
]
# Run plink directly because gcloud compute ssh can replace stdin on Windows.
command = [
    str(sdk / "bin" / "sdk" / "plink.exe"), "-batch", "-T",
    "-i", str(Path.home() / ".ssh" / "google_compute_engine.ppk"),
    "-proxycmd", subprocess.list2cmdline(proxy),
    "patil_mukesh230@compute.8815668472579794183", "bash basket-trader/start-kotak-paper.sh",
]
sys.exit(subprocess.run(command, input=sys.stdin.buffer.readline()).returncode)
'@

$code = Read-Host 'Current Kotak authenticator code' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($code)
try {
    $settings.totp = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    if ($settings.totp -notmatch '^[0-9]{6}$') { throw 'Enter a six-digit authenticator code.' }
    ($settings | ConvertTo-Json -Compress) | & $python -c $sendLogin $cli
    if ($LASTEXITCODE -ne 0) { throw 'Kotak paper feed startup failed.' }
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $settings.Clear()
}
