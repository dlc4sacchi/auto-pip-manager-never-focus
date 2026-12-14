import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { CORNERS } from './placement.js';

function appRow(app, id) {
    const row = new Adw.ActionRow({
        title: app?.get_display_name() ?? id,
        subtitle: app ? id.replace(/\.desktop$/, '') : '',
        use_markup: false,
    });
    row.add_prefix(new Gtk.Image({
        gicon: app?.get_icon() ?? Gio.ThemedIcon.new('application-x-executable'),
        pixel_size: 32,
    }));
    return row;
}

function chooseApp(window, settings, _) {
    const dialog = new Adw.PreferencesDialog({
        title: _('Add an App'), search_enabled: true, content_width: 480, content_height: 540,
    });
    const page = new Adw.PreferencesPage({ title: _('Installed Apps') });
    const group = new Adw.PreferencesGroup();
    const selected = new Set(settings.get_strv('auto-pip-apps'));
    const apps = Gio.AppInfo.get_all()
        .filter(app => app.should_show() && app.get_id() && !selected.has(app.get_id()))
        .sort((a, b) => a.get_display_name().localeCompare(b.get_display_name()));
    if (!apps.length)
        group.description = _('All installed apps have been added.');
    for (const app of apps) {
        const id = app.get_id();
        const row = appRow(app, id);
        row.activatable = true;
        row.add_suffix(new Gtk.Image({ icon_name: 'list-add-symbolic' }));
        row.connect('activated', () => {
            const ids = settings.get_strv('auto-pip-apps');
            if (!ids.includes(id))
                settings.set_strv('auto-pip-apps', [...ids, id]);
            dialog.close();
        });
        group.add(row);
    }
    page.add(group);
    dialog.add(page);
    dialog.present(window);
}

function addAutoPiPPage(window, settings, _) {
    const page = new Adw.PreferencesPage({
        title: _('Automatic PiP'), icon_name: 'view-app-grid-symbolic',
    });
    const size = new Adw.PreferencesGroup({
        title: _('Window Size'),
        description: _('Both dimensions must fit within this percentage of the usable screen. Enlarge either dimension by five percentage points past the limit to leave PiP.'),
    });
    const limit = Adw.SpinRow.new_with_range(15, 75, 1);
    limit.title = _('Maximum Width and Height (%)');
    settings.bind('auto-pip-size', limit, 'value', Gio.SettingsBindFlags.DEFAULT);
    size.add(limit);
    page.add(size);

    const apps = new Adw.PreferencesGroup({
        title: _('Apps'),
        description: _('Small windows from these apps enter PiP automatically. Browser PiP works independently.'),
    });
    const add = new Adw.ButtonRow({ title: _('Add an App'), start_icon_name: 'list-add-symbolic' });
    add.connect('activated', () => chooseApp(window, settings, _));
    apps.add(add);
    const rows = new Map();
    const sync = () => {
        const selected = new Set(settings.get_strv('auto-pip-apps'));
        for (const [id, row] of rows) {
            if (!selected.has(id)) {
                apps.remove(row);
                rows.delete(id);
            }
        }
        for (const id of selected) {
            if (rows.has(id))
                continue;
            const row = appRow(GioUnix.DesktopAppInfo.new(id), id);
            const remove = new Gtk.Button({
                icon_name: 'user-trash-symbolic', tooltip_text: _('Remove App'),
                valign: Gtk.Align.CENTER, css_classes: ['flat'],
            });
            remove.connect('clicked', () => {
                const ids = settings.get_strv('auto-pip-apps');
                settings.set_strv('auto-pip-apps', ids.filter(value => value !== id));
            });
            row.add_suffix(remove);
            apps.add(row);
            rows.set(id, row);
        }
    };
    const id = settings.connect('changed::auto-pip-apps', sync);
    window.connect('close-request', () => {
        settings.disconnect(id);
        return false;
    });
    sync();
    page.add(apps);
    window.add(page);
}

export default class AutoPiPPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const _ = this.gettext.bind(this);
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: _('General'), icon_name: 'preferences-system-symbolic',
        });
        const iconFile = this.dir.get_child('icon.png');
        if (iconFile.query_exists(null)) {
            const icon = Gtk.Image.new_from_file(iconFile.get_path());
            icon.pixel_size = 72;
            const branding = new Adw.PreferencesGroup();
            branding.add(icon);
            page.add(branding);
        }

        // — Behaviour group —
        const behaviourGroup = new Adw.PreferencesGroup({ title: _('Behaviour') });
        page.add(behaviourGroup);

        const addSwitch = (key, title, subtitle) => {
            const row = new Adw.SwitchRow({ title, subtitle });
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            behaviourGroup.add(row);
        };
        addSwitch('always-on-top', _('Always on Top'),
            _('Keep PiP window above all other windows'));
        addSwitch('always-on-all-workspaces', _('Always Visible on All Workspaces'),
            _('Show PiP window on every workspace'));
        addSwitch('never-in-focus', _('Never in Focus'),
            _('Return keyboard focus to another window after PiP takes it'));
        addSwitch('do-not-show-on-overview', _('Do Not Show on Overview'),
            _('Keep PiP out of workspace previews and thumbnails'));

        // — Window Position group —
        const positionGroup = new Adw.PreferencesGroup({
            title: _('Window Position'),
            description: _('Scroll down over PiP to move clockwise and up to move counterclockwise. Drag to save a new starting corner.'),
        });
        page.add(positionGroup);

        const cornerRow = new Adw.ComboRow({
            title: _('Corner'),
            model: new Gtk.StringList({
                strings: [
                    _('Top Left'),
                    _('Top Right'),
                    _('Bottom Right'),
                    _('Bottom Left'),
                ],
            }),
        });
        const syncCorner = () => {
            cornerRow.selected = CORNERS.indexOf(settings.get_string('corner'));
        };
        syncCorner();
        const cornerId = settings.connect('changed::corner', syncCorner);
        window.connect('close-request', () => {
            settings.disconnect(cornerId);
            return false;
        });
        cornerRow.connect('notify::selected', () => {
            const corner = CORNERS[cornerRow.selected];
            if (corner && corner !== settings.get_string('corner'))
                settings.set_string('corner', corner);
        });
        positionGroup.add(cornerRow);

        const offsetRow = new Adw.SpinRow({
            title: _('Offset'),
            subtitle: _('Distance from the screen corner in pixels'),
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 50,
                step_increment: 1,
            }),
        });
        settings.bind('offset', offsetRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        positionGroup.add(offsetRow);

        window.add(page);
        addAutoPiPPage(window, settings, _);
    }
}
