#!/bin/sh
# Compiles the messages (pnpm i18n) while holding a lock, so several processes editing messages at
# once (parallel agents, an editor and a watcher) don't write src/paraglide over each other.
LOCK=.i18n-compile.lock
i=0
until mkdir "$LOCK" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 120 ]; then echo "i18n: lock held too long; remove $LOCK" >&2; exit 1; fi
  sleep 0.5
done
trap 'rmdir "$LOCK"' EXIT
pnpm --silent i18n
