#!/bin/bash
#
# install-senditdb-refresh.sh
# One-time installer. Writes a launchd job that runs scripts/senditdb-refresh.sh every
# Monday at 4:00 AM local (before the 5:00 AM auto-bugfix), and loads it. A run missed
# while the Mac was asleep runs when it wakes.
#
# Run once:   bash scripts/install-senditdb-refresh.sh
# Uninstall:  launchctl unload -w ~/Library/LaunchAgents/com.linestry.senditdb-refresh.plist
#
set -euo pipefail

REPO="${LINESTRY_REPO:-$HOME/lineage}"
SCRIPT="$REPO/scripts/senditdb-refresh.sh"
LABEL="com.linestry.senditdb-refresh"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
WEEKDAY=1   # Monday
HOUR=4
MINUTE=0

[ -f "$SCRIPT" ] || { echo "ERROR: $SCRIPT not found"; exit 1; }
chmod +x "$SCRIPT" "$REPO/scripts/install-senditdb-refresh.sh"
command -v node >/dev/null 2>&1 || { echo "ERROR: node not found on PATH"; exit 1; }
PATHS="$(dirname "$(command -v node)"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs/linestry-senditdb"
cat > "$PLIST" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$SCRIPT</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$PATHS</string>
    <key>HOME</key><string>$HOME</string>
    <key>LINESTRY_REPO</key><string>$REPO</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Weekday</key><integer>$WEEKDAY</integer>
    <key>Hour</key><integer>$HOUR</integer>
    <key>Minute</key><integer>$MINUTE</integer>
  </dict>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/linestry-senditdb/launchd.out.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/linestry-senditdb/launchd.err.log</string>
</dict>
</plist>
PLISTEOF

launchctl unload -w "$PLIST" 2>/dev/null || true
launchctl load -w "$PLIST"

echo "Installed and loaded: $LABEL"
echo "Runs Mondays at $(printf '%02d:%02d' $HOUR $MINUTE) local. Logs: ~/Library/Logs/linestry-senditdb/"
echo "Test now without writing anything:  bash $SCRIPT --dry-run"
