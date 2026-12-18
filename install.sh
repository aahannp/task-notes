#!/bin/bash
# Installs Task Notes on this Mac, or brings an old copy up to date.
#
#   curl -fsSL https://raw.githubusercontent.com/aahannp/task-notes/main/install.sh | bash
#
# The app is not signed, so a disk image downloaded in a browser gets
# quarantined and macOS refuses to open the app inside. This fetches the
# latest release with curl instead (no quarantine), checks it against
# GitHub's SHA-256 for the file, and copies the app into Applications.
# From then on the app keeps itself up to date.
#
# Your notes are not touched: they live in ~/task-notes/data, outside the app.
set -euo pipefail

# Everything is inside main, so a download cut short runs nothing at all.
main() {
  local REPO="aahannp/task-notes"
  local DEST="${TN_APP_DIR:-/Applications}"
  local APP="$DEST/Task Notes.app"
  say() { printf '%s\n' "$*"; }
  die() { printf 'Task Notes: %s\n' "$*" >&2; exit 1; }

  [ "$(uname -s)" = Darwin ] || die "this installs the macOS app only."
  if pgrep -f "^$APP/Contents/MacOS/" >/dev/null 2>&1; then
    die "Task Notes is open. Quit it (Cmd-Q) and run this again."
  fi

  local work mnt
  work="$(mktemp -d)"
  mnt="$work/mnt"
  trap 'hdiutil detach "'"$mnt"'" -quiet >/dev/null 2>&1 || true; rm -rf "'"$work"'"' EXIT

  say "Looking up the latest release..."
  curl -fsSL -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$REPO/releases/latest" -o "$work/release.json" \
    || die "could not reach GitHub."

  # The disk image for this Mac's chip (Rosetta does not fool hw.optional.arm64).
  local chip=x86_64
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] && chip=arm64
  local tag url digest
  read -r tag url digest < <(osascript -l JavaScript - "$work/release.json" "$chip" <<'JS'
function run(argv) {
  const text = $.NSString.stringWithContentsOfFileEncodingError(argv[0], $.NSUTF8StringEncoding, null).js;
  const j = JSON.parse(text);
  const arm = (a) => /arm64|aarch64/i.test(a.name);
  const dmgs = (j.assets || []).filter((a) => /\.dmg$/i.test(a.name || ''));
  const a = (argv[1] === 'arm64' ? dmgs.find(arm) : dmgs.find((x) => !arm(x))) || dmgs[0];
  if (!j.tag_name || !a) return '';
  return [j.tag_name, a.browser_download_url, a.digest || '-'].join(' ');
}
JS
  ) || true
  [ -n "${url:-}" ] || die "the latest release has no disk image for this Mac."
  case "$url" in
    "https://github.com/$REPO/releases/download/"*) ;;
    *) die "refusing to download from $url" ;;
  esac

  say "Downloading Task Notes $tag..."
  curl -fL --progress-bar "$url" -o "$work/app.dmg" || die "the download failed."
  if [ "$digest" != "-" ]; then
    local got
    got="sha256:$(shasum -a 256 "$work/app.dmg" | cut -d' ' -f1)"
    [ "$got" = "$digest" ] || die "the download does not match the release (checksum differs). Nothing was installed."
  fi

  mkdir "$mnt"
  hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$mnt" "$work/app.dmg" >/dev/null \
    || die "could not open the disk image."
  local src
  src="$(find "$mnt" -maxdepth 1 -name '*.app' -print -quit)"
  [ -n "$src" ] || die "the disk image has no app in it."

  mkdir -p "$DEST"
  if [ -e "$APP" ]; then
    # Out of the way first, and back again if the new one cannot go in.
    mv "$APP" "$work/previous.app" || die "could not replace $APP. Is that folder writable?"
    if ! ditto "$src" "$APP"; then
      rm -rf "$APP"
      mv "$work/previous.app" "$APP"
      die "could not copy the new app in; the old one is back where it was."
    fi
  else
    ditto "$src" "$APP" || die "could not copy the app into $DEST."
  fi

  say "Installed Task Notes $tag in $DEST. It keeps itself up to date from now on."
  [ -n "${TN_NO_OPEN:-}" ] || open "$APP"
}

main "$@"
