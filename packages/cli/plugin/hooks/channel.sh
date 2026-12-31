#!/bin/sh
# The inbox channel's server: `alto channel` with INBOX_CHANNEL=on. Every session with the plugin starts this, and one
# that ended would be marked as failed by Claude Code, which then skips it in later sessions, with the channel on too:
# so off, it stays and says it has nothing.
# An agent started from a session with the channel inherits INBOX_CHANNEL: one of another name has no channel.
[ "$INBOX_CHANNEL" = on ] && [ "$BOARD_AGENT" = "$ALTO_AGENT" ] && exec alto channel
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -nE 's/.*"id":("[^"]*"|[0-9]+).*/\1/p')
  [ -n "$id" ] || continue
  case $line in
  *'"method":"initialize"'*) answer='"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"inbox","version":"0"}}' ;;
  *'"method":"tools/list"'*) answer='"result":{"tools":[]}' ;;
  *'"method":"ping"'*) answer='"result":{}' ;;
  *) answer='"error":{"code":-32601,"message":"Method not found"}' ;;
  esac
  printf '{"jsonrpc":"2.0","id":%s,%s}\n' "$id" "$answer"
done
