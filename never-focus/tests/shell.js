// Runs only in the temporary installation created by headless.sh.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import { Workspace } from 'resource:///org/gnome/shell/ui/workspace.js';
import { WorkspaceThumbnail } from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Manager from './manager.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function delay(ms) {
    return new Promise(resolve => GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, resolve));
}

async function until(predicate, message) {
    for (let i = 0; i < 260; i++) {
        if (predicate())
            return;
        await delay(25);
    }
    throw new Error(message);
}

async function launch(title, id) {
    Gio.Subprocess.new(['gjs', '-m', GLib.get_home_dir() + '/window.js', title, id], Gio.SubprocessFlags.NONE);
    const find = () => global.get_window_actors().map(actor => actor.get_meta_window())
        .find(window => window.get_title() === title);
    await until(find, 'Missing window ' + title);
    await delay(400);
    return find();
}

function checkCorner(window, corner, offset = 20) {
    const frame = window.get_frame_rect();
    const area = window.get_work_area_current_monitor();
    const x = area.x + (corner.endsWith('left') ? offset : area.width - frame.width - offset);
    const y = area.y + (corner.startsWith('top') ? offset : area.height - frame.height - offset);
    assert(frame.x === x && frame.y === y,
        `${corner} expected ${x},${y} got ${frame.x},${frame.y}`);
}

async function checkSlide(window, action, corner, offset = 20) {
    const actor = window.get_compositor_private();
    const frames = [];
    const sample = global.stage.connect('after-paint', () => {
        frames.push([actor.x, actor.y, actor.get_paint_opacity(), actor.mapped]);
    });
    try {
        action();
        await delay(550);
    } finally {
        global.stage.disconnect(sample);
    }
    checkCorner(window, corner, offset);
    assert(frames.length > 0 && frames.every(([, , opacity, visible]) => visible && opacity === 255),
        'Invisible frame');
    const axis = frames[0][0] === frames.at(-1)[0] ? 1 : 0;
    const sign = Math.sign(frames.at(-1)[axis] - frames[0][axis]);
    const deltas = frames.slice(1).map((frame, i) => (frame[axis] - frames[i][axis]) * sign);
    assert(deltas.every(delta => delta >= 0), 'Reversed during animation');
    const count = deltas.filter(delta => delta > 0).length;
    assert(count >= 5, 'Too few distinct frames ' + JSON.stringify(frames));
    console.log('PiP test passed', window.get_title(), corner, count, 'steps');
}

async function playbackPosition() {
    const result = await Gio.DBus.session.call('org.mpris.MediaPlayer2.org.gnome.Showtime',
        '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Get',
        new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']),
        null, Gio.DBusCallFlags.NONE, 1500, null);
    return result.deepUnpack()[0].deepUnpack();
}

export default class TestManager extends Manager {
    enable() {
        super.enable();
        GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 1500, async () => {
            try {
                await this.runTests();
                GLib.file_set_contents(GLib.get_home_dir() + '/result', 'PASS');
            } catch (error) {
                this._showtime?.force_exit();
                console.error(error);
                GLib.file_set_contents(GLib.get_home_dir() + '/result', 'FAIL');
            }
        });
    }

    async runTests() {
        const modified = GLib.getenv('PIP_TEST_NO_HOOK') === '1';
        const hook = GObject.signal_lookup('pip-before-client-scroll', Clutter.Stage.$gtype);
        assert(modified ? !hook : hook, 'Unexpected hook state');
        await until(() => !Main.layoutManager._startingUp, 'Shell did not start');
        await delay(500);
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.modalCount, 'Shell still modal');
        const other = await launch('Normal', 'org.example.PipTest');
        const opening = [];
        const paintId = global.stage.connect('after-paint', () => {
            const actor = global.get_window_actors().find(a =>
                a.get_meta_window().get_title() === 'Picture-in-Picture');
            if (actor?.visible && actor.opacity > 0)
                opening.push([actor.x, actor.y]);
        });
        const pip = await launch('Picture-in-Picture', 'org.example.PipPlayer');
        global.stage.disconnect(paintId);
        const initial = pip.get_frame_rect();
        assert(opening.length && opening.every(([x, y]) => x === initial.x && y === initial.y),
            'Opened outside the corner ' + JSON.stringify(opening));
        checkCorner(pip, 'bottom-right');
        assert(pip.is_above() && pip.is_on_all_workspaces(), 'Missing PiP attributes');
        assert(global.display.focus_window === other, 'Focus was not returned');
        console.log('PiP test passed opening, attributes and focus');

        const seat = global.stage.get_context().get_backend().get_default_seat();
        const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        const now = GLib.get_monotonic_time;
        pointer.notify_absolute_motion(now(), 640, 400);
        await delay(250);
        Main.overview.hide();
        await until(() => !Main.overview.visible && !Main.modalCount, 'Pointer activated Overview');
        const hover = async (window = pip) => {
            const frame = window.get_frame_rect();
            pointer.notify_absolute_motion(now(), frame.x + 120, frame.y + 80);
            await delay(80);
            assert(window.has_pointer(), 'Pointer missed PiP');
        };
        const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        if (modified) {
            keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
            await delay(80);
        }
        const wheel = direction => pointer.notify_discrete_scroll(now(), direction, Clutter.ScrollSource.WHEEL);
        const { DOWN, UP, RIGHT } = Clutter.ScrollDirection;
        await hover();
        wheel(RIGHT);
        await delay(100);
        await until(() => !Main.modalCount, 'Horizontal gesture still active');
        // Super+horizontal scroll is a Shell workspace shortcut.
        if (other.get_workspace() !== global.workspace_manager.get_active_workspace()) {
            other.get_workspace().activate(global.get_current_time());
            await delay(500);
        }
        checkCorner(pip, 'bottom-right');

        for (const [direction, corner] of [
            [DOWN, 'bottom-left'], [DOWN, 'top-left'], [DOWN, 'top-right'], [DOWN, 'bottom-right'],
            [UP, 'top-right'], [UP, 'top-left'], [UP, 'bottom-left'], [UP, 'bottom-right'],
        ]) {
            await hover();
            await checkSlide(pip, () => wheel(direction), corner);
        }
        assert(this._settings.get_string('corner') === 'bottom-right', 'Scroll changed default');

        const swipe = dy => pointer.notify_scroll_continuous(now(), 0, dy,
            Clutter.ScrollSource.FINGER, Clutter.ScrollFinishFlags.NONE);
        await hover();
        swipe(3);
        swipe(3);
        swipe(4);
        await delay(500);
        checkCorner(pip, 'bottom-left');
        await hover();
        swipe(-3);
        await delay(500);
        checkCorner(pip, 'bottom-right');
        console.log('PiP test passed touchpad swipes');

        await hover();
        wheel(DOWN);
        await delay(60);
        wheel(UP);
        await delay(450);
        checkCorner(pip, 'bottom-right');
        console.log('PiP test passed mid-slide reversal');

        St.Settings.get().inhibit_animations();
        await hover();
        wheel(UP);
        await delay(80);
        checkCorner(pip, 'top-right');
        await hover();
        wheel(DOWN);
        await delay(80);
        checkCorner(pip, 'bottom-right');
        St.Settings.get().uninhibit_animations();
        assert(other.get_workspace() === global.workspace_manager.get_active_workspace(),
            'Wheel event leaked to workspace switching');
        console.log('PiP test passed disabled animations');

        await hover();
        if (!modified)
            keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
        await delay(60);
        pointer.notify_button(now(), 1, Clutter.ButtonState.PRESSED);
        await delay(100);
        pointer.notify_absolute_motion(now(), 1030, 660);
        await delay(80);
        pointer.notify_absolute_motion(now(), 750, 450);
        await delay(80);
        pointer.notify_absolute_motion(now(), 350, 240);
        await delay(120);
        assert(this._grabbedWindow === pip, 'Drag not started');
        pointer.notify_button(now(), 1, Clutter.ButtonState.RELEASED);
        keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
        await delay(500);
        checkCorner(pip, 'top-left');
        assert(this._settings.get_string('corner') === 'top-left', 'Drag did not save corner');
        assert(global.display.focus_window === other, 'Focus was not returned after drag');
        console.log('PiP test passed drag snap and focus');

        this._settings.set_int('offset', 45);
        this._settings.set_string('corner', 'top-right');
        this._settings.set_boolean('always-on-top', false);
        this._settings.set_boolean('always-on-all-workspaces', false);
        await delay(500);
        checkCorner(pip, 'top-right', 45);
        assert(!pip.is_above() && !pip.is_on_all_workspaces(), 'Attributes still set');
        this._settings.set_boolean('always-on-top', true);
        this._settings.set_boolean('always-on-all-workspaces', true);
        console.log('PiP test passed live settings');

        Main.overview.show();
        await delay(600);
        const hasPreview = actor => actor instanceof Workspace
            ? actor.containsMetaWindow(pip) : actor.get_children().some(hasPreview);
        assert(hasPreview(Main.layoutManager.overviewGroup), 'Missing initial preview');
        this._settings.set_boolean('do-not-show-on-overview', true);
        assert(!hasPreview(Main.layoutManager.overviewGroup), 'Preview still shown');
        this._settings.set_boolean('do-not-show-on-overview', false);
        assert(hasPreview(Main.layoutManager.overviewGroup), 'Preview not restored');
        await delay(350);
        Main.overview.hide();
        await delay(600);
        console.log('PiP test passed Overview updates');

        this._settings.set_boolean('do-not-show-on-overview', true);
        const actor = pip.get_compositor_private();
        const group = Main.layoutManager.overviewGroup;
        const hasThumbnail = node => node instanceof WorkspaceThumbnail
            ? node._lookupIndex(pip) !== -1 : node.get_children().some(hasThumbnail);
        const copies = () => group.get_children().filter(child =>
            child instanceof Clutter.Clone && child.source === actor);
        const sampleOverview = async show => {
            const values = [];
            const id = global.stage.connect('after-paint', () => {
                const layers = [actor, ...copies()].filter(layer => layer.mapped);
                values.push(layers.reduce((sum, layer) => sum + layer.get_paint_opacity(), 0));
            });
            if (show)
                Main.overview.show();
            else
                Main.overview.hide();
            await delay(500);
            global.stage.disconnect(id);
            assert(copies().length === 0, 'Temporary PiP actor survived the transition');
            return values;
        };
        this._settings.set_int('offset', 0);
        await delay(350);
        for (const sticky of [true, false]) {
            this._settings.set_boolean('always-on-all-workspaces', sticky);
            const entering = await sampleOverview(true);
            assert(!hasPreview(group) && !hasThumbnail(group), 'PiP leaked into Overview');
            const leaving = await sampleOverview(false);
            for (const fade of [entering, leaving.reverse()]) {
                assert(new Set(fade.filter(v => v > 0 && v < 255)).size >= 4, 'Missing PiP fade');
                assert(fade.every((v, i) => v <= (fade[i - 1] ?? 255)), 'PiP flashed during Overview');
            }
            assert(actor.mapped && actor.opacity === 255, 'PiP not restored on desktop');
            checkCorner(pip, 'top-right', 0);
            console.log('PiP test passed Overview fade, sticky', sticky, entering.join(','), leaving.join(','));
        }
        this._settings.set_boolean('always-on-all-workspaces', true);
        Main.overview.show();
        await delay(80);
        Main.overview.hide();
        await until(() => !Main.overview.visible, 'Overview remained open');
        assert(actor.mapped && !copies().length, 'PiP leaked after quick Overview toggle');
        this._settings.set_boolean('do-not-show-on-overview', false);
        this._settings.set_int('offset', 45);

        const selectedApp = 'org.example.PipTest.desktop';
        const showtimeApp = 'org.gnome.Showtime.desktop';
        const appsKey = 'auto-pip-apps';
        assert(!other.is_above() && !other.is_on_all_workspaces(), 'Unselected app pinned');
        this._settings.set_strv(appsKey, [showtimeApp, selectedApp]);
        await delay(500);
        checkCorner(other, 'top-right', 45);
        assert(other.is_above() && other.is_on_all_workspaces(), 'Selected app not pinned');
        other.move_resize_frame(true, 100, 100, 480, 290);
        await delay(500);
        assert(other.is_above(), 'Hysteresis failed');
        other.move_resize_frame(true, 100, 100, 640, 450);
        await delay(500);
        assert(!other.is_above() && !other.is_on_all_workspaces(), 'Large window still pinned');
        this._settings.set_int('auto-pip-size', 60);
        await delay(500);
        checkCorner(other, 'top-right', 45);
        assert(other.is_above(), 'Size preference did not apply');
        this._settings.set_strv(appsKey, []);
        assert(!other.is_above() && !other.is_on_all_workspaces(), 'Removed app still pinned');
        assert(pip.is_above(), 'Browser PiP lost when app list cleared');
        this._settings.reset('auto-pip-size');
        this._settings.reset(appsKey);
        console.log('PiP test passed live app selection, custom size and removal');

        const video = GLib.getenv('PIP_TEST_VIDEO') ??
            '/usr/share/help/C/gnome-help/figures/display-dual-monitors.webm';
        if (GLib.find_program_in_path('showtime') && GLib.file_test(video, GLib.FileTest.IS_REGULAR)) {
            // Let Showtime register its media controls before GStreamer starts
            // decoding. Opening a clip during registration can deadlock the player.
            this._showtime = Gio.Subprocess.new(['showtime'], Gio.SubprocessFlags.NONE);
            const playerPid = Number(this._showtime.get_identifier());
            const findPlayer = except => global.get_window_actors().map(a => a.get_meta_window())
                .find(w => w !== except && w.get_pid() === playerPid &&
                    (w.get_wm_class() === 'org.gnome.Showtime' ||
                        w.get_gtk_application_id() === 'org.gnome.Showtime'));
            await until(() => findPlayer(), 'Showtime did not open');
            const welcome = findPlayer();
            await delay(600);
            Gio.Subprocess.new(['showtime', '--new-window', video], Gio.SubprocessFlags.NONE);
            await until(() => findPlayer(welcome), 'Showtime did not open the video');
            const player = findPlayer(welcome);
            welcome.delete(Math.floor(now() / 1000) >>> 0);
            await delay(1300);
            const before = await playbackPosition();
            await checkSlide(player, () => player.move_resize_frame(true, 100, 100, 380, 220),
                'top-right', 45);
            assert(player.is_above() && player.is_on_all_workspaces(), 'Video did not enter PiP');
            this._settings.set_boolean('do-not-show-on-overview', true);
            if (modified)
                keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
            await hover(player);
            await checkSlide(player, () => wheel(DOWN), 'bottom-right', 45);
            await hover(player);
            await checkSlide(player, () => wheel(UP), 'top-right', 45);
            if (modified)
                keyboard.notify_keyval(now(), Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
            await delay(150);
            Main.overview.show();
            await delay(450);
            Main.overview.hide();
            await delay(450);
            checkCorner(player, 'top-right', 45);
            const after = await playbackPosition();
            assert(after > before, 'Video playback stalled');
            console.log('PiP test playback advanced', before, after);
            this._settings.set_boolean('do-not-show-on-overview', false);
            player.move_resize_frame(true, 100, 100, 700, 500);
            await delay(500);
            assert(!player.is_above() && !player.is_on_all_workspaces(), 'Large video still pinned');
            player.move_resize_frame(true, 100, 100, 380, 220);
            await delay(550);
            player.make_fullscreen();
            await delay(550);
            assert(player.is_fullscreen() && !player.is_above() && !player.is_on_all_workspaces(),
                'Fullscreen video still pinned');
            player.unmake_fullscreen();
            await delay(700);
            checkCorner(player, 'top-right', 45);
            assert(player.is_above(), 'Video did not return to PiP from fullscreen');
            player.delete(Math.floor(now() / 1000) >>> 0);
            await until(() => !findPlayer(), 'Video player did not close');
            await new Promise(resolve => this._showtime.wait_async(null, resolve));
            this._showtime = null;
            console.log('PiP test passed real Showtime, playback, resizing and fullscreen');
        } else {
            console.log('PiP test skipped real Showtime (need showtime and PIP_TEST_VIDEO)');
        }

        this._settings.set_string('corner', 'bottom-left');
        await delay(90);
        super.disable();
        const stopped = pip.get_frame_rect();
        await delay(450);
        assert(pip.get_frame_rect().x === stopped.x && pip.get_frame_rect().y === stopped.y,
            'Motion continued after disable');
        assert(!pip.is_above() && !pip.is_on_all_workspaces(), 'Attributes leaked on disable');
        super.enable();
        await delay(500);
        checkCorner(pip, 'bottom-left', 45);
        this._settings.set_string('corner', 'bottom-right');
        await delay(80);
        pip.delete(Math.floor(now() / 1000) >>> 0);
        await until(() => !this._windows.has(pip), 'Closed PiP still tracked');
        await delay(450);
        console.log('PiP test passed disable, re-enable and close mid-slide');

        this.openPreferences();
        await until(() => global.get_window_actors().some(actor =>
            actor.get_meta_window().get_title()?.includes('Auto PiP')), 'Preferences did not open');
        await delay(500);
        await until(() => GLib.file_test(GLib.get_home_dir() + '/prefs-ok', GLib.FileTest.EXISTS),
            'Preferences picker test failed');
        console.log('PiP test passed preferences, app picker, size control and removal');
    }
}
