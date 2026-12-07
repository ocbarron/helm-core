#!/bin/zsh
H="${HELM_HOME:?}"
cd "$H/hull/current" || exit 1
exec env -i HOME="$HOME" USER="$USER" LOGNAME="$USER" SHELL=/bin/zsh LANG=en_US.UTF-8 \
  PATH="$H/runtime/node/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  HELM_HOME="$H" HELM_PORT="${HELM_PORT:-4711}" HELM_RIG="$H/rig" HELM_DATA="$H/hold/data" HELM_WORKSPACE="$H/hold/workspace" \
  HELM_NOTES="$H/notes" HELM_SUPPORT="$H/support.json" CLAUDE_CONFIG_DIR="$H/hold/claude" \
  HELM_PROTECT="$H/hull:$H/runtime:$H/rig:$H/hold/data:$H/hold/claude:$H/start.sh:$H/support.json" \
  "$H/runtime/node/bin/node" server/index.mjs
