#!/bin/bash
# Reads the changed paths of a pull request on stdin, one per line. Prints `all`, or the CI programs of
# test-sections.txt that a changed path reaches, one per line (nothing when every path is on the `none:` line). A path
# in no line runs everything.
set -euo pipefail
sections=$(dirname "$0")/test-sections.txt

selected=""
while IFS= read -r path; do
  hit=""
  while IFS= read -r line; do
    case $line in '' | '#'*) continue ;; esac
    key=${line%%: *}
    for prefix in ${line#*: }; do
      case $path in "$prefix"*)
        if [ "$key" = all ]; then echo all; exit; fi
        hit=1
        if [ "$key" != none ]; then selected+="$key"$'\n'; fi ;;
      esac
    done
  done < "$sections"
  if [ -z "$hit" ]; then echo all; exit; fi
done
printf '%s' "$selected" | sort -u
