#!/bin/sh
set -eu

DATA_DIR="${DATA_DIR:-/app/data}"
HF_CACHE_DIR="${HF_CACHE_DIR:-$DATA_DIR/hf-cache}"
LOG_DIR="${LOG_DIR:-/app/log}"

if [ "$(id -u)" = "0" ]; then
  APP_UID="${PUID:-}"
  APP_GID="${PGID:-}"

  if [ -n "$APP_UID" ]; then
    case "$APP_UID" in
      ''|*[!0-9]*|0) echo "Invalid PUID (must be a non-zero numeric UID): $APP_UID" >&2; exit 1 ;;
    esac
  fi
  if [ -n "$APP_GID" ]; then
    case "$APP_GID" in
      ''|*[!0-9]*|0) echo "Invalid PGID (must be a non-zero numeric GID): $APP_GID" >&2; exit 1 ;;
    esac
  fi

  if [ -z "$APP_UID" ] || [ -z "$APP_GID" ]; then
    if [ -d "$DATA_DIR" ]; then
      DATA_UID="$(stat -c '%u' "$DATA_DIR")"
      DATA_GID="$(stat -c '%g' "$DATA_DIR")"
    else
      DATA_UID=0
      DATA_GID=0
    fi
    if [ -z "$APP_UID" ]; then
      if [ "$DATA_UID" -ne 0 ]; then
        APP_UID="$DATA_UID"
      else
        APP_UID=1001
      fi
    fi
    if [ -z "$APP_GID" ]; then
      if [ "$DATA_GID" -ne 0 ]; then
        APP_GID="$DATA_GID"
      elif [ -n "${PUID:-}" ]; then
        APP_GID="$APP_UID"
      else
        APP_GID=1001
      fi
    fi
  fi

  mkdir -p "$DATA_DIR" "$HF_CACHE_DIR" "$LOG_DIR"
  chown "${APP_UID}:${APP_GID}" "$DATA_DIR" "$HF_CACHE_DIR" "$LOG_DIR" 2>/dev/null || true
  find "$DATA_DIR" "$HF_CACHE_DIR" "$LOG_DIR" -xdev \( ! -user "$APP_UID" -o ! -group "$APP_GID" \) -exec chown -h "${APP_UID}:${APP_GID}" {} + 2>/dev/null || true

  if [ "$APP_UID" = "1001" ]; then
    export HOME=/home/boards
  elif [ "$APP_UID" = "1000" ]; then
    export HOME=/home/node
  else
    export HOME="$DATA_DIR"
  fi
  export XDG_CACHE_HOME="${XDG_CACHE_HOME:-$DATA_DIR/.cache}"

  exec setpriv --reuid="$APP_UID" --regid="$APP_GID" --clear-groups -- "$@"
fi

exec "$@"
