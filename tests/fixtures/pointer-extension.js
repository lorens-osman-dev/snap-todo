import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { SnapTodoIndicator } from './ui/indicator.js';
import { TodoDrawer } from './ui/drawer.js';
import { TodosService } from './services/todosService.js';

const delay = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
  resolve();
  return GLib.SOURCE_REMOVE;
}));

// Installed only in the isolated compositor, never in the release extension.
export default class PointerProbe extends Extension {
  enable() {
    this.settings = this.getSettings();
    this.service = new TodosService(this.settings);
    this.drawer = new TodoDrawer(this.service, this);
    this.preferences = 0;
    this.indicator = new SnapTodoIndicator(this.settings, this.service, this.drawer, this);
    Main.panel.addToStatusArea(this.uuid, this.indicator);
    this.run().catch(error => this.report({ success: false, error: String(error), stack: error.stack }));
  }

  openPreferences() {
    this.preferences++;
    super.openPreferences();
  }

  report(result) {
    GLib.file_set_contents(GLib.getenv('SNAP_PROBE_RESULT'), JSON.stringify(result));
  }

  async run() {
    await delay(2500);
    Main.overview.hide();
    await delay(1200);
    const pointer = Clutter.get_default_backend().get_default_seat()
      .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const click = async button => {
      const [x, y] = this.indicator.get_transformed_position();
      const [width, height] = this.indicator.get_transformed_size();
      pointer.notify_absolute_motion(GLib.get_monotonic_time(), x + width / 2, y + height / 2);
      await delay(100);
      pointer.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.PRESSED);
      await delay(100);
      pointer.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.RELEASED);
      await delay(450);
    };
    const results = [];
    const check = (name, predicate) => {
      results.push({ name, pass: Boolean(predicate) });
      if (!predicate) throw new Error(JSON.stringify(results));
    };

    this.settings.set_boolean('use-drawer', true);
    await delay(200);
    await click(1);
    check('drawer left-click opens drawer without popup', this.drawer.isOpen && !this.indicator.menu.isOpen);
    await click(1);
    check('second left-click closes drawer', !this.drawer.isOpen && !this.indicator.menu.isOpen);
    await click(1);
    await click(3);
    check('right-click while drawer is open requests preferences once',
      this.preferences === 1 && !this.indicator.menu.isOpen && !this.drawer.isOpen);
    await delay(1500);
    const preferencesWindow = global.get_window_actors().map(actor => actor.meta_window)
      .find(window => window.get_wm_class()?.includes('Extensions'));
    check('preferences window is displayed', preferencesWindow !== undefined);
    preferencesWindow.delete(global.get_current_time());
    await delay(500);

    this.settings.set_boolean('use-drawer', false);
    await delay(200);
    await click(1);
    check('menu left-click opens popup', this.indicator.menu.isOpen && !this.drawer.isOpen);
    this.indicator.menu.close();
    await delay(200);
    await click(3);
    check('menu right-click requests preferences once',
      this.preferences === 2 && !this.indicator.menu.isOpen && !this.drawer.isOpen);
    this.report({ success: true, results });
  }

  disable() {
    this.indicator?.destroy();
    this.drawer?.destroy();
  }
}
