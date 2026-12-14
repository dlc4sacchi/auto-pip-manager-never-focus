import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { Extension, InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Workspace } from 'resource:///org/gnome/shell/ui/workspace.js';
import { WorkspaceThumbnail } from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import { cornerPosition, fitsAutoPiP, nearestCorner, rotateCorner } from './placement.js';

const POINTER_BUTTONS = Clutter.ModifierType.BUTTON1_MASK |
    Clutter.ModifierType.BUTTON2_MASK | Clutter.ModifierType.BUTTON3_MASK |
    Clutter.ModifierType.BUTTON4_MASK | Clutter.ModifierType.BUTTON5_MASK;

function isBrowserPiP(window) {
    const title = window.get_title() ?? '';
    return /^pinp$/i.test(title) ||
        [title, window.get_wm_class(), window.get_wm_class_instance()]
            .some(value => /picture.?in.?picture/i.test(value ?? ''));
}

function containsPoint(rect, x, y) {
    return x >= rect.x && x < rect.x + rect.width &&
        y >= rect.y && y < rect.y + rect.height;
}

function prefersReducedMotion() {
    return St.ReducedMotion && St.Settings.get().reduced_motion === St.ReducedMotion.REDUCE;
}

function stopMotion(state) {
    state.timeline?.stop();
    state.timeline = null;
}

function clearOverviewClone(state) {
    state.overviewClone?.destroy();
    state.overviewClone = null;
}

function moveToCorner(window, state, corner, offset, animate = true) {
    stopMotion(state);
    state.corner = corner;
    const frame = window.get_frame_rect();
    if (!frame.width || !frame.height)
        return;

    const area = window.get_work_area_current_monitor();
    const target = cornerPosition(corner, offset, area, frame);
    const dx = target.x - frame.x;
    const dy = target.y - frame.y;
    const distance = Math.hypot(dx, dy);
    if (!distance)
        return;

    const actor = window.get_compositor_private();
    const settings = St.Settings.get();
    if (!animate || !actor?.mapped || !settings.enable_animations || prefersReducedMotion() || distance < 2) {
        window.move_frame(true, target.x, target.y);
        return;
    }

    // Follow the compositor clock. Moving the real frame keeps input and shadows
    // aligned, even if a drag interrupts the slide or Shell is animating a map.
    const duration = Math.min(350, 130 + 6 * Math.sqrt(distance));
    const timeline = Clutter.Timeline.new_for_actor(actor,
        Math.max(1, Math.round(duration * settings.slow_down_factor)));
    state.timeline = timeline;
    timeline.set_progress_mode(Clutter.AnimationMode.EASE_IN_OUT_SINE);
    let lastX = frame.x;
    let lastY = frame.y;
    timeline.connect('new-frame', () => {
        const progress = timeline.get_progress();
        const x = Math.round(frame.x + dx * progress);
        const y = Math.round(frame.y + dy * progress);
        if (x !== lastX || y !== lastY) {
            lastX = x;
            lastY = y;
            window.move_frame(true, x, y);
        }
    });
    timeline.connect('completed', () => {
        state.timeline = null;
    });
    timeline.start();
}

export default class AutoPiPManager extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._windows = new Map();
        this._autoApps = new Set(this._settings.get_strv('auto-pip-apps'));
        this._focusRestoreId = 0;
        this._grabbedWindow = null;
        this._savingCorner = false;
        this._wheelTime = null;
        this._signals = new GObject.Object();
        this._injections = new InjectionManager();
        this._installOverviewFilters();

        this._settings.connectObject('changed', (_settings, key) => this._settingChanged(key),
            this._signals);
        global.display.connectObject(
            'notify::focus-window', () => this._queueFocusRestore(),
            'grab-op-begin', (_display, window) => {
                this._grabbedWindow = window;
                const state = this._windows.get(window);
                if (state)
                    stopMotion(state);
            },
            'grab-op-end', (_display, window, op) => this._endGrab(window, op),
            'window-entered-monitor', (_display, _monitor, window) => this._updateWindow(window),
            'workareas-changed', () => {
                for (const window of this._windows.keys())
                    this._updateWindow(window);
            }, this._signals);
        global.workspace_manager.connectObject('workspace-switched',
            () => this._queueFocusRestore(), this._signals);
        // Place before the first paint so Shell's own opening animation starts in the corner.
        global.window_manager.connectObject('map', (_wm, actor) =>
            this._watchWindow(actor.get_meta_window(), true), this._signals);

        if (GObject.signal_lookup('pip-before-client-scroll', Clutter.Stage.$gtype)) {
            global.stage.connectObject('pip-before-client-scroll',
                (_stage, event, actor) => this._handlePiPScroll(event, actor), this._signals);
        } else {
            // Without the hook, Mutter exposes window-action-modified scroll.
            this._scrollFilterId = Clutter.event_add_filter(null,
                (event, actor) => this._handlePiPScroll(event, actor));
            // Shell can shut down without disabling extensions first.
            global.connectObject('shutdown', () => this._removeScrollFilter(), this._signals);
        }

        for (const actor of global.get_window_actors())
            this._watchWindow(actor.get_meta_window(), false);
        this._queueFocusRestore();
    }

    _matchesAutoApp(window) {
        if (!this._autoApps.size || window.get_transient_for())
            return false;

        // Shell resolves desktop files for native, Flatpak and XWayland clients.
        // On first map the tracker may not yet have associated the window.
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        return this._autoApps.has(app?.get_id()) ||
            [window.get_gtk_application_id(), window.get_wm_class(), window.get_wm_class_instance()]
                .some(id => id && this._autoApps.has(`${id}.desktop`));
    }

    _watchWindow(window, opening) {
        if (!window || window.get_window_type() !== Meta.WindowType.NORMAL || this._windows.has(window))
            return;

        const auto = !isBrowserPiP(window);
        if (auto && !this._matchesAutoApp(window))
            return;

        const state = { auto, active: false, madeAbove: false, madeSticky: false };
        this._windows.set(window, state);
        const update = () => this._updateWindow(window);
        window.connectObject(
            'size-changed', update,
            'notify::fullscreen', update,
            'notify::maximized-horizontally', update,
            'notify::maximized-vertically', update,
            'unmanaged', () => this._unwatchWindow(window, false), this._signals);
        // Client-side decorations can shift the frame as Shell finishes
        // restoring a fullscreen window, without another size change.
        window.get_compositor_private()?.connectObject('effects-completed', () => {
            if (state.active && !state.timeline && !window.minimized && this._grabbedWindow !== window)
                update();
        }, this._signals);
        this._updateWindow(window, opening);
    }

    _updateWindow(window, opening = false) {
        const state = this._windows.get(window);
        if (!state || this._grabbedWindow === window)
            return;

        const frame = window.get_frame_rect();
        const area = window.get_work_area_current_monitor();
        const active = !window.is_fullscreen() &&
            !window.maximized_horizontally && !window.maximized_vertically &&
            frame.width > 0 && frame.height > 0 &&
            (!state.auto || fitsAutoPiP(area, frame, state.active,
                this._settings.get_int('auto-pip-size')));
        if (active !== state.active) {
            state.active = active;
            this._syncAttributes(window, state);
            if (this._settings.get_boolean('do-not-show-on-overview'))
                this._refreshOverview(window, active);
            if (active) {
                state.corner = this._settings.get_string('corner');
                this._queueFocusRestore();
            } else {
                stopMotion(state);
                clearOverviewClone(state);
            }
        }
        if (active)
            this._move(window, state, state.corner, !opening);
    }

    _syncAttributes(window, state) {
        const above = state.active && this._settings.get_boolean('always-on-top');
        const sticky = state.active && this._settings.get_boolean('always-on-all-workspaces');
        if (above && !window.is_above()) {
            state.madeAbove = true;
            window.make_above();
        } else if (!above && state.madeAbove) {
            state.madeAbove = false;
            window.unmake_above();
        }
        if (sticky && !window.is_on_all_workspaces()) {
            state.madeSticky = true;
            window.stick();
        } else if (!sticky && state.madeSticky) {
            state.madeSticky = false;
            window.unstick();
        }
    }

    _unwatchWindow(window, restore) {
        const state = this._windows.get(window);
        this._windows.delete(window);
        window.disconnectObject(this._signals);
        window.get_compositor_private()?.disconnectObject(this._signals);
        stopMotion(state);
        clearOverviewClone(state);
        if (restore && state.active) {
            state.active = false;
            this._syncAttributes(window, state);
            if (this._settings.get_boolean('do-not-show-on-overview'))
                this._refreshOverview(window, false);
        }
    }

    _settingChanged(key) {
        if (key === 'auto-pip-apps') {
            this._autoApps = new Set(this._settings.get_strv(key));
            for (const [window, state] of this._windows) {
                if (state.auto && !this._matchesAutoApp(window))
                    this._unwatchWindow(window, true);
            }
            for (const actor of global.get_window_actors())
                this._watchWindow(actor.get_meta_window(), false);
            return;
        }
        if (key === 'auto-pip-size') {
            for (const [window, state] of this._windows) {
                if (state.auto)
                    this._updateWindow(window);
            }
            return;
        }
        if (key === 'never-in-focus') {
            this._queueFocusRestore();
            return;
        }
        if (this._savingCorner && key === 'corner')
            return;
        for (const [window, state] of this._windows) {
            if (!state.active)
                continue;
            if (key === 'do-not-show-on-overview') {
                clearOverviewClone(state);
                this._refreshOverview(window, this._settings.get_boolean(key));
            } else if (key === 'corner' || key === 'offset') {
                const corner = key === 'corner' ? this._settings.get_string(key) : state.corner;
                if (window !== this._grabbedWindow)
                    this._move(window, state, corner);
            } else {
                this._syncAttributes(window, state);
            }
        }
    }

    _move(window, state, corner, animate = true) {
        state.lastStep = 0;
        moveToCorner(window, state, corner, this._settings.get_int('offset'), animate);
    }

    _endGrab(window, op) {
        this._grabbedWindow = null;
        const state = this._windows.get(window);
        if (!state)
            return;

        const moving = op === Meta.GrabOp.MOVING || op === Meta.GrabOp.MOVING_UNCONSTRAINED ||
            op === Meta.GrabOp.KEYBOARD_MOVING;
        if (state.active && moving) {
            state.corner = nearestCorner(window.get_work_area_current_monitor(), window.get_frame_rect());
            // Only a drag changes the default. Leave other open players where they are.
            this._savingCorner = true;
            try {
                this._settings.set_string('corner', state.corner);
            } finally {
                this._savingCorner = false;
            }
        }
        this._updateWindow(window);
        this._queueFocusRestore();
    }

    _handlePiPScroll(event, actor) {
        if (event.type() !== Clutter.EventType.SCROLL ||
            Main.overview.visible || Main.modalCount || this._grabbedWindow ||
            global.stage.get_grab_actor() || (event.get_state() & POINTER_BUTTONS))
            return Clutter.EVENT_PROPAGATE;

        // A wheel notch can generate a smooth event and a discrete one at the
        // same timestamp. Consume the pair even when an instant move has already
        // put a different window under the pointer (Super+scroll changes workspaces).
        const wheel = event.get_scroll_source() === Clutter.ScrollSource.WHEEL;
        const now = event.get_time_us();
        if (wheel && this._wheelTime === now)
            return Clutter.EVENT_STOP;

        while (actor && !(actor instanceof Meta.WindowActor))
            actor = actor.get_parent();
        const window = actor?.get_meta_window();
        const state = this._windows.get(window);
        if (!state?.active || !containsPoint(window.get_frame_rect(), ...event.get_coords()))
            return Clutter.EVENT_PROPAGATE;

        const direction = event.get_scroll_direction();
        let step;
        if (direction === Clutter.ScrollDirection.SMOOTH) {
            const [dx, dy] = event.get_scroll_delta();
            if (!dy || Math.abs(dx) >= Math.abs(dy)) {
                if (!dx && !dy)
                    state.lastSwipe = 0;
                return Clutter.EVENT_PROPAGATE;
            }
            step = Math.sign(dy);
            if (!wheel) {
                // Treat a touchpad swipe and its momentum as a single gesture.
                const repeat = state.lastSwipe && now - state.lastSwipe < 180_000;
                state.lastSwipe = now;
                if (repeat && state.lastStep === step)
                    return Clutter.EVENT_STOP;
            }
        } else if (direction === Clutter.ScrollDirection.DOWN) {
            step = 1;
        } else if (direction === Clutter.ScrollDirection.UP) {
            step = -1;
        } else {
            return Clutter.EVENT_PROPAGATE;
        }

        if (wheel)
            this._wheelTime = now;
        if (state.timeline && state.lastStep === step)
            return Clutter.EVENT_STOP;
        const current = state.timeline ? state.corner :
            nearestCorner(window.get_work_area_current_monitor(), window.get_frame_rect());
        this._move(window, state, rotateCorner(current, step));
        state.lastStep = step;
        return Clutter.EVENT_STOP;
    }

    _queueFocusRestore() {
        if (this._focusRestoreId || !this._settings.get_boolean('never-in-focus') ||
            !this._windows.get(global.display.focus_window)?.active)
            return;

        // Coalesce focus notifications and restore before the next paint.
        this._focusRestoreId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._focusRestoreId = 0;
            this._restoreFocus();
            return GLib.SOURCE_REMOVE;
        });
    }

    _restoreFocus() {
        const pip = global.display.focus_window;
        if (!this._settings.get_boolean('never-in-focus') || this._grabbedWindow === pip ||
            !this._windows.get(pip)?.active)
            return;

        const workspace = global.workspace_manager.get_active_workspace();
        const nextWindow = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, workspace)
            .find(window => !this._windows.get(window)?.active && !window.minimized &&
                window.located_on_workspace(workspace));
        const timestamp = global.display.get_current_time();
        if (nextWindow)
            nextWindow.focus(timestamp);
        else
            global.display.unset_input_focus(timestamp);
    }

    _installOverviewFilters() {
        const hidden = window => this._windows.get(window)?.active &&
            this._settings.get_boolean('do-not-show-on-overview');
        this._injections.overrideMethod(Workspace.prototype, '_isOverviewWindow',
            original => function (window) {
                return !hidden(window) && original.call(this, window);
            });
        this._injections.overrideMethod(WorkspaceThumbnail.prototype, '_isOverviewWindow',
            original => function (actor) {
                return !hidden(actor.get_meta_window()) && original.call(this, actor);
            });

        // Shell hides the entire desktop at the start of Overview. Filtered
        // windows have no workspace preview to animate in its place.
        this._overviewAdjustment = Main.overview._overview?.controls?._stateAdjustment;
        if (this._overviewAdjustment) {
            const sync = () => this._syncOverviewFade();
            this._overviewAdjustment.connectObject('notify::value', sync, this._signals);
            Main.overview.connectObject('showing', sync, 'hidden', sync, this._signals);
        }
    }

    _syncOverviewFade() {
        if (!this._settings.get_boolean('do-not-show-on-overview'))
            return;

        // Follow the same progress for keyboard activation, swipes and reversals.
        // At the desktop and in the settled Overview there is no extra actor.
        const progress = this._overviewAdjustment.value;
        const scale = prefersReducedMotion() ? 1 : 1 - 0.12 * progress;
        const workspace = global.workspace_manager.get_active_workspace();
        for (const [window, state] of this._windows) {
            if (!Main.overview.visible || progress >= 1 || !state.active ||
                !window.showing_on_its_workspace() ||
                !window.located_on_workspace(workspace)) {
                clearOverviewClone(state);
                continue;
            }

            if (!state.overviewClone) {
                const source = window.get_compositor_private();
                if (!source?.visible)
                    continue;
                const clone = new Clutter.Clone({ source, reactive: false });
                // A corner slide can still be in progress when Overview opens.
                for (const axis of ['x', 'y'])
                    source.bind_property(axis, clone, axis, GObject.BindingFlags.SYNC_CREATE);
                clone.set_pivot_point(0.5, 0.5);
                Main.layoutManager.overviewGroup.add_child(clone);
                state.overviewClone = clone;
            }
            const clone = state.overviewClone;
            clone.opacity = Math.round(255 * (1 - progress));
            clone.set_scale(scale, scale);
        }
    }

    _refreshOverview(window, hide) {
        // Update only existing previews. Synthetic workspace events also affect
        // unrelated extensions and cause visible remove/add flicker.
        if (!Main.overview.visible || Main.overview.closing)
            return;
        const visit = actor => {
            if (actor instanceof Workspace || actor instanceof WorkspaceThumbnail) {
                if (hide)
                    actor._doRemoveWindow(window);
                else
                    actor._doAddWindow(window);
                return;
            }
            for (const child of actor.get_children())
                visit(child);
        };
        visit(Main.layoutManager.overviewGroup);
    }

    _removeScrollFilter() {
        if (this._scrollFilterId) {
            Clutter.event_remove_filter(this._scrollFilterId);
            this._scrollFilterId = 0;
        }
    }

    disable() {
        this._removeScrollFilter();
        this._overviewAdjustment?.disconnectObject(this._signals);
        this._overviewAdjustment = null;
        Main.overview.disconnectObject(this._signals);
        if (this._focusRestoreId)
            global.compositor.get_laters().remove(this._focusRestoreId);
        for (const source of [global, global.display, global.stage, global.workspace_manager,
            global.window_manager, this._settings])
            source.disconnectObject(this._signals);
        this._injections.clear();
        for (const window of this._windows.keys())
            this._unwatchWindow(window, true);
        this._grabbedWindow = null;
        this._signals = null;
        this._settings = null;
    }
}
