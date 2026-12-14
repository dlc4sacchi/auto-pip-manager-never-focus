#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

uuid=auto-pip-manager-never-focus@saint.local
dest="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid"
hook_dir="$HOME/.local/lib/auto-pip-manager-never-focus"
drop_in="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/org.gnome.Shell@user.service.d/pip-early-scroll.conf"

if (( $# > 1 )) || [[ $# == 1 && $1 != --plain-scroll ]]; then
    echo "Usage: $0 [--plain-scroll]" >&2
    exit 2
fi
if [[ -L $dest && ! $dest -ef . ]]; then
    echo "Extension links to another checkout. Run its installer at $dest instead." >&2
    exit 1
fi

build=$(mktemp -d)
pending=
trap 'rm -rf -- "$build"; if [[ -n $pending ]]; then rm -f -- "$pending"; fi' EXIT
glib-compile-schemas --strict --targetdir="$build" schemas
for po_file in po/*.po; do
    lang=$(basename "$po_file" .po)
    msgfmt --check-format "$po_file" -o "$build/$lang.mo"
done

if [[ ${1:-} == --plain-scroll ]]; then
    "${CC:-cc}" -O2 -shared -fPIC early-scroll.c -ldl -o "$build/early-scroll.so"
    cat > "$build/hook.conf" <<'CONF'
[Service]
Environment=LD_PRELOAD=%h/.local/lib/auto-pip-manager-never-focus/early-scroll.so
CONF
    if [[ -e $drop_in ]] && ! cmp -s "$build/hook.conf" "$drop_in"; then
        echo "Existing custom GNOME Shell configuration at $drop_in. Leaving it unchanged." >&2
        exit 1
    fi
fi

install -d "$dest/schemas"
if [[ ! $dest -ef . ]]; then
    install -m 644 metadata.json extension.js placement.js prefs.js icon.png "$dest/"
    install -m 644 schemas/*.xml "$dest/schemas/"
fi
install -m 644 "$build/gschemas.compiled" "$dest/schemas/"
for mo in "$build"/*.mo; do
    lang=$(basename "$mo" .mo)
    install -Dm 644 "$mo" "$dest/locale/$lang/LC_MESSAGES/$uuid.mo"
done

if [[ ${1:-} == --plain-scroll ]]; then
    # Replace the library atomically. Shell may still have the old inode mapped.
    install -d "$hook_dir"
    pending=$(mktemp "$hook_dir/.early-scroll.XXXXXX")
    install -m 755 "$build/early-scroll.so" "$pending"
    mv -fT -- "$pending" "$hook_dir/early-scroll.so"
    install -Dm 644 "$build/hook.conf" "$drop_in"
    systemctl --user daemon-reload
fi

printf 'Installed to %s\nLog out and back in, then enable with:\n  gnome-extensions enable %s\n' "$dest" "$uuid"
