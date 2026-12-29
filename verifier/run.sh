#!/usr/bin/env bash
set -u
label="${1:-check}"
command="${2:?missing command}"
safe_label="$(printf '%s' "$label" | tr -cd '[:alnum:]._-')"
stamp="$(date -Iseconds)"
file_stamp="$(date +%Y%m%dT%H%M%S%z)"
log="verifier/runs/${file_stamp}-${safe_label}.log"
{
  printf 'started_at=%s\ncommand=%s\n' "$stamp" "$command"
  printf '%s\n' '--- output ---'
} > "$log"
bash -c "$command" >> "$log" 2>&1
code=$?
{
  printf '%s\n' '--- result ---'
  printf 'finished_at=%s\nexit_code=%s\n' "$(date -Iseconds)" "$code"
} >> "$log"
cat "$log"
printf 'verifier_log=%s\n' "$log"
exit "$code"
