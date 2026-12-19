#!/bin/bash
# Waits for the first overnight run (in ../../mahjong-sim) to exit, then runs the dragon follow-ups.
cd "$(dirname "$0")"
while pgrep -f 'sim-overnight.ts 40000 9$' > /dev/null; do sleep 60; done
echo "overnight finished $(date); starting follow-ups"
exec caffeinate -i npx tsx src/ai/sim-overnight.ts 40000 9 dragon-lone,wind-lone,dragon-pair,dragon-seen followups.md
