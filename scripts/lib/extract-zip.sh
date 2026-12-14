#!/usr/bin/env bash
# extract_zip <arsip.zip> <folder-tujuan>
# Runner Windows (Git Bash) sering tanpa `unzip`: coba unzip, lalu tar (bsdtar Windows), lalu PowerShell.
extract_zip() {
  local archive="$1" dest="$2"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$archive" -d "$dest"
  elif tar -xf "$archive" -C "$dest" 2>/dev/null; then
    :
  else
    powershell.exe -NoProfile -Command "Expand-Archive -LiteralPath '$(cygpath -w "$archive")' -DestinationPath '$(cygpath -w "$dest")' -Force"
  fi
}
