<p align="center"><img src="icon.png" width="92" alt=""></p>
<h1 align="center">Auto PiP Manager · Never Focus</h1>
<p align="center">Keep a video in view while you type. Scroll to move it out of the way.</p>
<p align="center"><b>GNOME Shell 49–51</b> · <a href="#installation">Install</a> · <a href="docs/walkthrough.mp4">Watch the demo</a> · <a href="README.ru.md">Русский</a></p>

![A PiP window slides between the four corners, snaps after a drag and fades out in Overview](docs/corners.webp)

## Moving PiP

| Over the PiP window | What happens |
| --- | --- |
| Scroll down | Move clockwise. From the bottom right, the next stop is the bottom left. |
| Scroll up | Move counterclockwise. Reverse during a slide to go back. |
| Drag and release | Snap to the nearest corner and remember it for next time. |
| Swipe vertically on a touchpad | Move one corner per gesture. |

On Wayland, hold **Super** while scrolling or [install plain scrolling](#optional-plain-scrolling-on-wayland).
Scrolling leaves your starting corner unchanged. Adjust the corner and margin
in **General** to move an open player immediately. Slides follow the display
frame clock and respect GNOME’s animation and reduced motion settings.

**Never in Focus** returns keyboard input to the last suitable window on the
current workspace. While dragging, you keep control of the player until you
let go. If there is no other window, the extension clears keyboard focus.

**Always on Top** and **Always Visible on All Workspaces** are on by default.
Enable **Do Not Show on Overview** to fade PiP out as you enter Overview and
back in as you leave. The fade follows your gesture in either direction.
PiP stays out of workspace previews and thumbnails.

## Automatic PiP for selected apps

1. Open **Automatic PiP → Add an App** and search for an installed app.
2. Shrink its window to **35% or less** of both the usable width and height of the monitor.
3. Enlarge either dimension past **40%** to leave PiP. The gap prevents flicker as you resize.

GNOME Video Player (Showtime) is selected by default. Change the limit from
15% to 75%, or remove any app to stop managing its windows. Changes apply
to open windows. Browser PiP works independently of the list.

<p align="center"><img src="docs/automatic-pip.png" width="520" alt="Automatic PiP preferences with a 35% limit, Video Player and Test Player"></p>

Maximizing or going fullscreen suspends PiP. The extension restores the
pinning and workspace flags it changed. Your app controls playback, window
content and minimum window size.

## Installation

You need GNOME Shell 49–51, Bash, `glib-compile-schemas` and `msgfmt` (gettext).

```sh
git clone https://github.com/dlc4sacchi/auto-pip-manager-never-focus.git
cd auto-pip-manager-never-focus/never-focus
./install.sh
```

Log out and back in. Disable any other PiP manager, then enable this extension
and open its preferences.

```sh
gnome-extensions enable auto-pip-manager-never-focus@saint.local
gnome-extensions prefs auto-pip-manager-never-focus@saint.local
```

## Optional plain scrolling on Wayland

To scroll without holding Super, run `./install.sh --plain-scroll` from the
extension directory. This option requires a C compiler and a systemd user
session. It builds [early-scroll.c](early-scroll.c) and adds a user service
override that loads it into GNOME Shell via `LD_PRELOAD`. The hook lets Shell
handle scrolling over PiP before the app receives it. Log out and back in to
load it. If you already set `LD_PRELOAD` for Shell, check your overrides first.

To return to Super + scroll, remove the override and log out and back in.

```sh
rm "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/org.gnome.Shell@user.service.d/pip-early-scroll.conf"
systemctl --user daemon-reload
```

## Development and testing

For a development installation, link the checkout into an empty extension path
and run the installer to compile the schema and translations in place.

```sh
extensions="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
mkdir -p "$extensions"
ln -sT "$PWD" "$extensions/auto-pip-manager-never-focus@saint.local"
./install.sh
```

The headless tests run a separate GNOME Shell with a virtual 1280×800 monitor,
temporary home, isolated D-Bus session, GTK test windows and virtual input.
They require GNOME Shell, GJS, GTK 4, a C compiler, gettext and dbus-run-session.
The tests sample painted window positions, visibility and opacity, and exercise
focus, gestures, drag snapping, the app picker, resizing, preferences and cleanup.
If Showtime and the GNOME Help sample video are available, the tests also check
playback during PiP transitions and fullscreen restoration. Set `PIP_TEST_VIDEO`
to an absolute video path to use a different local clip.

```sh
gjs -m tests/placement.js
./tests/headless.sh
PIP_TEST_NO_HOOK=1 ./tests/headless.sh
```

To try the same extension in a visible nested Shell, run `./tests/playground.sh`
from a Wayland session with Mutter Devkit installed. Click **Open PiP** for a
dedicated PiP window. To test the app list, use the gear button to add **Test
Player** under **Automatic PiP**, then click **Open Test Player** and **Shrink**.
**Play Video** opens the local clip in Showtime when available. The playground
uses separate settings that are discarded when the session closes.

## Credits

Based on [Auto PiP Manager](https://github.com/EvilX/nextpinp). See [LICENSE](LICENSE).
The [walkthrough](docs/walkthrough.mp4) combines two GNOME Shell recordings.
It includes an excerpt of the GNOME Documentation Team’s
[dual-monitor demo](https://gitlab.gnome.org/GNOME/gnome-user-docs/-/blob/master/gnome-help/C/figures/display-dual-monitors.webm)
in Showtime. The walkthrough is shared under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
