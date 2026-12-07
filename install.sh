#!/bin/bash
# Installs Helm for one person on a Mac. Everything goes in one folder (default ~/Helm):
#   hull/     the app's code, one folder per version      runtime/  its own copy of Node
#   rig/      your setup (made during onboarding)         hold/     your data and Helm's own Claude sign-in
#   notes/    your notes
# It does not touch ~/.claude, your Claude desktop app, or any other folder. Run it again and it refuses.
set -euo pipefail

CHANNEL="https://api.github.com/repositories/1487051466"
SUPPORT_NAME=""
SUPPORT_EMAIL=""
NODE_VERSION="24.13.1"
HELM_HOME="${HELM_HOME:-$HOME/Helm}"
PORT="${HELM_PORT:-4711}"
LABEL="${HELM_LABEL:-app.helm.server}"
APP_DIR="${HELM_APP_DIR:-$HOME/Applications}"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mHelm was not installed: %s\033[0m\n' "$*"; echo "Nothing outside $HELM_HOME was changed."; exit 1; }

[ "$(uname -s)" = "Darwin" ] || fail "this installer is for a Mac."
case "$(uname -m)" in arm64) ARCH=arm64 ;; x86_64) ARCH=x64 ;; *) fail "this Mac's processor is not supported." ;; esac
[ -e "$HELM_HOME/hull" ] && fail "Helm is already installed in $HELM_HOME. Update it from Setup inside Helm. To start over, move that folder away first."
[ -e "$PLIST" ] && fail "a Helm server is already set up on this Mac ($PLIST)."
if /usr/bin/curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then fail "something is already running on port $PORT."; fi

say "Installing Helm into $HELM_HOME"
mkdir -p "$HELM_HOME"/{hull/versions,runtime,hold/data,hold/workspace,hold/claude,notes}
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

say "1 of 4  Getting Node (Helm keeps its own copy)"
NODE_TGZ="node-v$NODE_VERSION-darwin-$ARCH.tar.gz"
curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/$NODE_TGZ" -o "$TMP/$NODE_TGZ" || fail "could not download Node. Check the internet connection and run this again."
curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" -o "$TMP/SHASUMS256.txt" || fail "could not download Node's checksums."
WANT="$(grep " $NODE_TGZ\$" "$TMP/SHASUMS256.txt" | cut -d' ' -f1)"
GOT="$(shasum -a 256 "$TMP/$NODE_TGZ" | cut -d' ' -f1)"
[ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || fail "the Node download did not match its checksum."
mkdir -p "$HELM_HOME/runtime/node"
tar -xzf "$TMP/$NODE_TGZ" -C "$HELM_HOME/runtime/node" --strip-components 1
NODE="$HELM_HOME/runtime/node/bin/node"
"$NODE" --version >/dev/null || fail "Node did not run on this Mac."

say "2 of 4  Getting Helm"
if [ -n "${HELM_CORE_TARBALL:-}" ]; then cp "$HELM_CORE_TARBALL" "$TMP/helm-core.tar.gz"
else
  curl -fsSL -H "Accept: application/vnd.github+json" "$CHANNEL/releases/latest" -o "$TMP/release.json" || fail "could not reach Helm's download page."
  asset() { "$NODE" -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const a=(j.assets||[]).find(a=>a.name===process.argv[2]);if(!a)process.exit(1);console.log(a.id)' "$TMP/release.json" "$1"; }
  TGZ_ID="$(asset helm-core.tar.gz)" && SHA_ID="$(asset helm-core.sha256)" || fail "the latest Helm release has no download."
  curl -fsSL -H "Accept: application/octet-stream" "$CHANNEL/releases/assets/$TGZ_ID" -o "$TMP/helm-core.tar.gz" || fail "could not download Helm."
  curl -fsSL -H "Accept: application/octet-stream" "$CHANNEL/releases/assets/$SHA_ID" -o "$TMP/helm-core.sha256" || fail "could not download Helm's checksum."
  [ "$(cut -d' ' -f1 "$TMP/helm-core.sha256")" = "$(shasum -a 256 "$TMP/helm-core.tar.gz" | cut -d' ' -f1)" ] || fail "the Helm download did not match its checksum."
fi
mkdir -p "$TMP/core"; tar -xzf "$TMP/helm-core.tar.gz" -C "$TMP/core" --strip-components 1
VERSION="$("$NODE" -p "JSON.parse(require('fs').readFileSync('$TMP/core/core.json','utf8')).version")"
DEST="$HELM_HOME/hull/versions/$VERSION"
mv "$TMP/core" "$DEST"

say "3 of 4  Installing Helm $VERSION's packages (a minute or two)"
( cd "$DEST" && PATH="$HELM_HOME/runtime/node/bin:/usr/bin:/bin:/usr/sbin:/sbin" "$NODE" "$HELM_HOME/runtime/node/lib/node_modules/npm/bin/npm-cli.js" ci --omit=dev --no-audit --no-fund >"$TMP/npm.log" 2>&1 ) || { tail -20 "$TMP/npm.log"; rm -rf "$HELM_HOME/hull"; fail "its packages could not be installed."; }
ln -s "versions/$VERSION" "$HELM_HOME/hull/current"

cat > "$HELM_HOME/start.sh" <<EOF
#!/bin/zsh
# Starts the Helm server. The real work is in the core's launch.sh, so updates can change it.
export HELM_HOME="$HELM_HOME" HELM_PORT="$PORT"
exec /bin/zsh "$HELM_HOME/hull/current/launch.sh"
EOF
chmod +x "$HELM_HOME/start.sh"
case "$SUPPORT_EMAIL" in *@*) printf '{ "name": "%s", "email": "%s" }\n' "$SUPPORT_NAME" "$SUPPORT_EMAIL" > "$HELM_HOME/support.json" ;; esac

cat > "$HELM_HOME/uninstall.sh" <<EOF
#!/bin/zsh
# Stops Helm and removes its server entry and app. Your folder $HELM_HOME (setup, data, notes) stays: delete it yourself if you want it gone.
launchctl bootout "gui/\$(id -u)/$LABEL" 2>/dev/null
rm -f "$PLIST"
rm -rf "$APP_DIR/Helm.app"
echo "Helm is stopped and removed. Your files are still in $HELM_HOME."
EOF
chmod +x "$HELM_HOME/uninstall.sh"

say "4 of 4  Starting Helm"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/zsh</string><string>$HELM_HOME/start.sh</string></array>
  <key>WorkingDirectory</key><string>$HELM_HOME</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$HELM_HOME/hold/data/server.log</string>
  <key>StandardErrorPath</key><string>$HELM_HOME/hold/data/server.log</string>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
EOF
launchctl bootstrap "gui/$(id -u)" "$PLIST" || fail "the Helm server could not be started."

# A small app for the Dock that opens Helm's window.
APP="$APP_DIR/Helm.app"
if [ ! -e "$APP" ]; then
  mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
  cat > "$APP/Contents/MacOS/Helm" <<EOF
#!/bin/zsh
URL="http://127.0.0.1:$PORT/"
for i in 1 2 3 4 5 6 7 8 9 10; do /usr/bin/curl -s -o /dev/null --max-time 1 "\$URL" && break; sleep 1; done
if [ -d "/Applications/Google Chrome.app" ]; then exec /usr/bin/open -na "Google Chrome" --args --app="\$URL" --user-data-dir="$HELM_HOME/hold/window"
else exec /usr/bin/open "\$URL"; fi
EOF
  chmod +x "$APP/Contents/MacOS/Helm"
  [ -f "$DEST/assets/helm.icns" ] && cp "$DEST/assets/helm.icns" "$APP/Contents/Resources/helm.icns"
  cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Helm</string>
  <key>CFBundleIdentifier</key><string>$LABEL.window</string>
  <key>CFBundleExecutable</key><string>Helm</string>
  <key>CFBundleIconFile</key><string>helm</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
</dict></plist>
EOF
fi

UP=""
for i in $(seq 1 30); do if curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$PORT/api/state"; then UP=1; break; fi; sleep 1; done
[ -n "$UP" ] || fail "the server did not come up. Its log is $HELM_HOME/hold/data/server.log."

say "Helm $VERSION is installed."
echo "It opens now. Next time, open Helm from $APP_DIR (drag it to your Dock)."
echo "Your setup, data and notes live in $HELM_HOME. To remove Helm: $HELM_HOME/uninstall.sh"
[ -n "${HELM_NO_OPEN:-}" ] || open "$APP" 2>/dev/null || open "http://127.0.0.1:$PORT/"
