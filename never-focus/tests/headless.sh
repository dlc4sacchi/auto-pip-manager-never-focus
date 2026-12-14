#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Isolate the bus, Wayland socket, extensions and settings from the desktop.
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
export HOME="$root" XDG_RUNTIME_DIR="$root/run" XDG_DATA_HOME="$root/data"
export XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache"
export GTK_A11Y=none GSETTINGS_BACKEND=keyfile WAYLAND_DISPLAY=pip-test LIBGL_ALWAYS_SOFTWARE=1
unset DISPLAY WAYLAND_SOCKET DBUS_SESSION_BUS_ADDRESS SESSION_MANAGER
mkdir -m 700 "$XDG_RUNTIME_DIR"
uuid=auto-pip-manager-never-focus@saint.local
./install.sh > /dev/null
dest="$XDG_DATA_HOME/gnome-shell/extensions/$uuid"
mv "$dest/extension.js" "$dest/manager.js"
cp tests/shell.js "$dest/extension.js"
mv "$dest/prefs.js" "$dest/preferences.js"
cp tests/preferences.js "$dest/prefs.js"
mkdir -p "$XDG_DATA_HOME/applications"
cat > "$XDG_DATA_HOME/applications/org.example.PipTest.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=Test Player
Exec=gjs
Icon=video-x-generic
EOF
cp tests/window.js "$root/"
cc -Wall -Wextra -Werror -O2 -shared -fPIC early-scroll.c -ldl -o "$root/hook.so"
gsettings set org.gnome.shell enabled-extensions "['$uuid']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version "'999.0'"
gsettings set org.gnome.desktop.interface enable-animations true
gsettings set org.gnome.desktop.interface enable-hot-corners false
if ! timeout -k 3 75 dbus-run-session -- bash -eu -c '
    hook="$HOME/hook.so"
    if [[ ${PIP_TEST_NO_HOOK:-0} == 1 ]]; then hook=""; fi
    LD_PRELOAD="$hook" gnome-shell --wayland --headless --no-x11 \
        --virtual-monitor 1280x800@60 --wayland-display "$WAYLAND_DISPLAY" --force-animations &
    shell=$!
    trap "kill $shell 2>/dev/null || true; wait $shell || true" EXIT
    until [[ -e "$HOME/result" ]]; do
        kill -0 "$shell"
        sleep 0.1
    done
    grep -qx PASS "$HOME/result"
' > "$root/shell.log" 2>&1; then
    cat "$root/shell.log"
    exit 1
fi
grep 'PiP test ' "$root/shell.log"
if grep -E 'JS ERROR|[[:alnum:]]+-CRITICAL|Clutter-WARNING' "$root/shell.log"; then
    cat "$root/shell.log" >&2
    exit 1
fi
