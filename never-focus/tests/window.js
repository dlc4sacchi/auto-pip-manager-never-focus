import Gtk from 'gi://Gtk?version=4.0';

const [title, application_id] = ARGV;
const app = new Gtk.Application({ application_id });
app.connect('activate', () => {
    const window = new Gtk.ApplicationWindow({
        application: app,
        title,
        default_width: 320,
        default_height: 180,
        decorated: false,
    });
    window.present();
});
app.run([]);
