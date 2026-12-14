<p align="center"><img src="never-focus/icon.png" width="92" alt=""></p>
<h1 align="center">Auto PiP Manager · Never Focus</h1>
<p align="center">Keep a video in view while you type. Scroll to move it out of the way.</p>
<p align="center"><b>GNOME Shell 49–51</b> · <a href="#install">Install</a> · <a href="never-focus/docs/walkthrough.mp4">Watch the 34-second demo</a> · <a href="never-focus/README.ru.md">Русский</a></p>

![A picture-in-picture window slides around the desktop, snaps to a corner and fades out in Overview](never-focus/docs/corners.webp)

## Move the player without losing your place

| Gesture over PiP | Result |
| --- | --- |
| Scroll down | Move clockwise to the next corner. |
| Scroll up | Go counterclockwise, even midway through a slide. |
| Drag and release | Snap to the closest corner and save it for next time. |

On Wayland, hold **Super** while scrolling or enable [plain scrolling](never-focus/README.md#optional-plain-scrolling-on-wayland).
The extension returns keyboard focus to your work after you interact with the player.
You can keep PiP above other windows, show it across workspaces, or let it fade
out when you open Overview. Slides respect GNOME’s reduced motion settings.

## Turn a small window into PiP

Choose **Automatic PiP → Add an App** and search for an installed app.
Shrink its window to 35% of the usable screen width and height, and it slides
into your chosen corner. Enlarge either dimension past 40% to release it.
The gap keeps the window from switching modes repeatedly while you resize.

<p align="center"><img src="never-focus/docs/automatic-pip.png" width="500" alt="Automatic PiP app list and size control"></p>

GNOME Video Player (Showtime) is included by default. Change the size limit
or remove an app at any time. Dedicated browser PiP windows work independently.

## Install

You’ll need GNOME Shell 49–51, Bash, GLib’s schema compiler and gettext.

```sh
git clone https://github.com/dlc4sacchi/auto-pip-manager-never-focus.git
cd auto-pip-manager-never-focus/never-focus
./install.sh
```

For plain scrolling on Wayland, use `./install.sh --plain-scroll` instead.
It compiles a [native hook](never-focus/early-scroll.c) and configures your
systemd user service to load it into GNOME Shell. [Setup and removal](never-focus/README.md#optional-plain-scrolling-on-wayland)

Log out and back in, disable other PiP managers, then run these commands.

```sh
gnome-extensions enable auto-pip-manager-never-focus@saint.local
gnome-extensions prefs auto-pip-manager-never-focus@saint.local
```

## Try it in a nested Shell

From the same directory, run `./tests/playground.sh` in a Wayland session with
Mutter Devkit installed. Click **Open PiP** to try scrolling and dragging.
To try automatic PiP, add **Test Player** in settings, click **Open Test Player**
and then **Shrink**. The playground uses temporary settings.

[Extension source](never-focus/) · [Headless tests](never-focus/README.md#development-and-testing) · [Credits and recording license](never-focus/README.md#credits)

---

Never Focus is based on [Auto PiP Manager](https://github.com/EvilX/nextpinp).
This fork also preserves the original [PiP on Top](PIP-ON-TOP.md) extension at
the repository root. Enable only one PiP manager at a time.
