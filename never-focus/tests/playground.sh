#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT

# Devkit presents the nested compositor on the host. Keep its clients on
# the private socket, with a separate bus, home directory and settings.
host_display=${WAYLAND_DISPLAY:?Run this from a Wayland session}
if [[ "$host_display" != /* ]]; then host_display="$XDG_RUNTIME_DIR/$host_display"; fi
export PIPEWIRE_RUNTIME_DIR="${PIPEWIRE_RUNTIME_DIR:-$XDG_RUNTIME_DIR}"
export HOME="$root" XDG_RUNTIME_DIR="$root/run" XDG_DATA_HOME="$root/data"
export XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache"
export GSETTINGS_BACKEND=keyfile GTK_A11Y=none WAYLAND_DISPLAY="$host_display"
unset DISPLAY WAYLAND_SOCKET DBUS_SESSION_BUS_ADDRESS SESSION_MANAGER
mkdir -m 700 "$XDG_RUNTIME_DIR"
uuid=auto-pip-manager-never-focus@saint.local
./install.sh > /dev/null
dest="$XDG_DATA_HOME/gnome-shell/extensions/$uuid"
cp tests/playground.js "$root/"
mkdir -p "$XDG_DATA_HOME/applications"
cat > "$XDG_DATA_HOME/applications/org.example.PipTest.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Test Player
Exec=gjs -m "$root/playground.js" --test-player
Icon=video-x-generic
EOF
if [[ -n ${PIP_PLAYGROUND_CONFIG:-} ]]; then
    mkdir -p "$XDG_CONFIG_HOME/glib-2.0/settings"
    cp "$PIP_PLAYGROUND_CONFIG" "$XDG_CONFIG_HOME/glib-2.0/settings/keyfile"
fi
cc -O2 -shared -fPIC early-scroll.c -ldl -o "$root/hook.so"
gsettings set org.gnome.shell enabled-extensions "['$uuid']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version "'999.0'"
gsettings set org.gnome.desktop.session idle-delay 0
gsettings set org.gnome.desktop.interface color-scheme prefer-dark
mv "$dest/extension.js" "$dest/manager.js"
cat > "$dest/extension.js" <<'JS'
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Manager from './manager.js';

export default class Playground extends Manager {
    enable() {
        super.enable();
        Main.layoutManager.connectObject('startup-complete', () => {
            Main.overview.hide();
            const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.NONE });
            launcher.setenv('WAYLAND_DISPLAY', 'pip-playground', true);
            launcher.spawnv(['gjs', '-m', GLib.get_home_dir() + '/playground.js']);
            console.log('PiP Playground started');
        }, this._signals);
        global.window_manager.connectObject('map', (_wm, actor) => {
            const window = actor.get_meta_window();
            if (window.get_title() === 'Picture-in-Picture') {
                const frame = window.get_frame_rect();
                console.log('PiP Playground opened', frame.x, frame.y, frame.width, frame.height,
                    'above', window.is_above(), 'sticky', window.is_on_all_workspaces());
            }
        }, this._signals);
    }
}
JS
dbus-run-session -- env LD_PRELOAD="$root/hook.so" gnome-shell --wayland --no-x11 \
    --devkit --devkit-args='--monitor-size=1200x760' --wayland-display pip-playground
