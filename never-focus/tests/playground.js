import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const testPlayer = ARGV[0] === '--test-player';
const app = new Adw.Application({
    application_id: testPlayer ? 'org.example.PipTest' : 'org.example.PipPlayground',
});
const uuid = 'auto-pip-manager-never-focus@saint.local';

function showPlayer() {
    const player = new Gtk.ApplicationWindow({
        application: app,
        title: testPlayer ? 'Test Player' : 'Picture-in-Picture',
        default_width: testPlayer ? 640 : 320,
        default_height: testPlayer ? 400 : 180,
    });
    const header = new Gtk.HeaderBar();
    header.title_widget = new Gtk.Label({
        label: testPlayer ? 'Test Player' : 'PiP', css_classes: ['heading'],
    });
    if (testPlayer) {
        const resize = new Gtk.Button({ label: 'Shrink' });
        resize.connect('clicked', () => {
            const small = player.get_width() < 500;
            player.set_default_size(small ? 640 : 320, small ? 400 : 200);
            resize.label = small ? 'Shrink' : 'Enlarge';
        });
        header.pack_start(resize);
    }
    player.set_titlebar(header);

    const canvas = new Gtk.DrawingArea({ content_width: 160, content_height: 90 });
    const start = GLib.get_monotonic_time();
    canvas.set_draw_func((_canvas, cr, w, h) => {
        const t = (GLib.get_monotonic_time() - start) / 1e6;
        cr.setSourceRGB(0.06, 0.10, 0.18);
        cr.paint();
        const radius = Math.min(w, h) * 0.095;
        for (let i = 16; i >= 0; i--) {
            const phase = t - i * 0.018;
            const x = w / 2 + (w / 2 - radius * 1.6) * Math.sin(phase * 1.5);
            const y = h / 2 + (h / 2 - radius * 1.6) * Math.sin(phase * 3);
            cr.setSourceRGBA(0.28, 0.92, 0.78, (17 - i) / 17);
            cr.arc(x, y, radius * (1 - i / 20), 0, Math.PI * 2);
            cr.fill();
        }
    });
    canvas.add_tick_callback(() => {
        canvas.queue_draw();
        return GLib.SOURCE_CONTINUE;
    });
    player.child = new Gtk.WindowHandle({ child: canvas });
    player.present();
}

app.connect('activate', () => {
    if (testPlayer) {
        showPlayer();
        return;
    }
    const main = new Adw.ApplicationWindow({
        application: app, title: 'PiP Playground', default_width: 460,
    });
    const layout = new Adw.ToolbarView();
    const header = new Adw.HeaderBar();
    const prefs = new Gtk.Button({ icon_name: 'emblem-system-symbolic', tooltip_text: 'PiP settings' });
    prefs.connect('clicked', () => Gio.Subprocess.new(['gnome-extensions', 'prefs', uuid],
        Gio.SubprocessFlags.NONE));
    header.pack_start(prefs);
    layout.add_top_bar(header);
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 18,
        margin_start: 32, margin_end: 32, margin_top: 24, margin_bottom: 32,
    });
    const open = new Gtk.Button({
        label: 'Open PiP', halign: Gtk.Align.CENTER, css_classes: ['pill', 'suggested-action'],
    });
    const entry = new Gtk.Entry({ placeholder_text: 'Type here to test keyboard focus' });
    open.connect('clicked', () => {
        entry.grab_focus();
        showPlayer();
    });
    box.append(open);
    box.append(new Gtk.Label({
        label: 'Scroll down for clockwise, up for counterclockwise.\nDrag the animation to snap it to a corner.',
        justify: Gtk.Justification.CENTER, wrap: true,
    }));
    box.append(entry);
    box.append(new Gtk.Separator());
    const buttons = new Gtk.Box({ spacing: 10, halign: Gtk.Align.CENTER });
    const video = GLib.getenv('PIP_TEST_VIDEO') ??
        '/usr/share/help/C/gnome-help/figures/display-dual-monitors.webm';
    if (GLib.find_program_in_path('showtime') && GLib.file_test(video, GLib.FileTest.IS_REGULAR)) {
        const play = new Gtk.Button({ label: 'Play Video' });
        play.connect('clicked', () => {
            // Wait for the player to register its media controls before decoding.
            play.sensitive = false;
            const watch = Gio.bus_watch_name(Gio.BusType.SESSION,
                'org.mpris.MediaPlayer2.org.gnome.Showtime', Gio.BusNameWatcherFlags.NONE,
                () => {
                    Gio.bus_unwatch_name(watch);
                    GLib.Source.remove(timeout);
                    Gio.Subprocess.new(['showtime', '--new-window', video], Gio.SubprocessFlags.NONE);
                    play.sensitive = true;
                }, null);
            const timeout = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 8000, () => {
                Gio.bus_unwatch_name(watch);
                play.sensitive = true;
            });
            Gio.Subprocess.new(['showtime'], Gio.SubprocessFlags.NONE);
        });
        buttons.append(play);
    }
    const test = new Gtk.Button({ label: 'Open Test Player' });
    test.connect('clicked', () => Gio.Subprocess.new(['gjs', '-m',
        GLib.get_home_dir() + '/playground.js', '--test-player'], Gio.SubprocessFlags.NONE));
    buttons.append(test);
    box.append(buttons);
    box.append(new Gtk.Label({
        label: 'In settings, add Test Player under Automatic PiP.\nThen open Test Player and click Shrink.',
        justify: Gtk.Justification.CENTER, wrap: true,
    }));
    layout.content = box;
    main.content = layout;
    main.present();
    if (GLib.getenv('PIP_PLAYGROUND_CHECK') === '1') {
        GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 500, () => {
            open.emit('clicked');
            const player = app.get_windows().find(w => w !== main);
            GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, 1000, () => player?.close());
        });
    }
});
app.run([]);
