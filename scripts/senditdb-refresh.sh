#!/bin/bash
#
# senditdb-refresh.sh
# Weekly Send It DB refresh (brief D37), run by launchd (scripts/install-senditdb-refresh.sh).
# Re-reads every linked Send It DB record: new pictures and colourways, merged ids, removed
# boards. The sync script holds any mass removal for a person (exit 2) instead of writing it.
#
# Run by hand:  bash scripts/senditdb-refresh.sh            (live)
#               bash scripts/senditdb-refresh.sh --dry-run  (reads only)
#
# Keys come from .env.local inside the sync script and are never printed.
set -uo pipefail

REPO="${LINESTRY_REPO:-$HOME/lineage}"
LOGDIR="$HOME/Library/Logs/linestry-senditdb"
mkdir -p "$LOGDIR"
LOG="$LOGDIR/refresh-$(date +%Y-%m-%d).log"

cd "$REPO" || { echo "ERROR: $REPO not found" >>"$LOG"; exit 1; }
{
  echo "== $(date '+%Y-%m-%d %H:%M:%S') senditdb refresh $*"
  node scripts/senditdb-sync.mjs --refresh "$@"
} >>"$LOG" 2>&1
STATUS=$?
echo "== exit $STATUS" >>"$LOG"

if [ "$STATUS" -ne 0 ]; then
  MSG="Send It DB refresh needs a look (exit $STATUS). Log: $LOG"
  [ "$STATUS" -eq 2 ] && MSG="Send It DB refresh held removals or saw many errors. Log: $LOG"
  osascript -e "display notification \"$MSG\" with title \"Linestry\"" >/dev/null 2>&1 || true
fi

# Keep the last 12 logs.
ls -1t "$LOGDIR"/refresh-*.log 2>/dev/null | tail -n +13 | xargs -I{} rm -f "{}"
exit "$STATUS"
