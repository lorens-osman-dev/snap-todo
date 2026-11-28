import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Run the real indicator with Shell/GI doubles; no display or user settings needed.
function createIndicator(shellVersion, useDrawer = false) {
  const calls = { preferences: 0, menuToggles: 0, drawerToggles: 0 };
  class Actor {
    connect() {}
    add_child() {}
    show() {}
    set_text() {}
  }
  class Button extends Actor {
    constructor() {
      super();
      this.handlers = new Map();
      this.menu = {
        isOpen: false,
        toggle() { this.isOpen = !this.isOpen; calls.menuToggles++; },
        close() { this.isOpen = false; },
      };
      if (shellVersion >= 50) {
        this._clickGesture = {
          enabled: true,
          set_enabled(enabled) { this.enabled = enabled; },
        };
      }
    }
    connect(signal, callback) { this.handlers.set(signal, callback); }
    remove_style_class_name() {}
    add_style_class_name() {}
  }
  const Clutter = {
    EVENT_STOP: true, EVENT_PROPAGATE: false,
    EventType: { BUTTON_PRESS: 1, BUTTON_RELEASE: 2, TOUCH_BEGIN: 3, TOUCH_END: 4, MOTION: 5 },
    ActorAlign: { CENTER: 0 },
  };
  const source = readFileSync(new URL('../src/ui/indicator.ts', import.meta.url), 'utf8');
  const javascript = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    transformers: { before: [context => root => ts.visitNode(root, function visit(node) {
      return ts.isImportDeclaration(node) ? undefined : ts.visitEachChild(node, visit, context);
    })] },
  }).outputText.replace('export const SnapTodoIndicator', 'globalThis.SnapTodoIndicator');
  const context = vm.createContext({
    GObject: { registerClass: cls => cls }, St: { BoxLayout: Actor, Icon: Actor, Label: Actor },
    Clutter, PanelMenu: { Button }, Main: { overview: { connect() { return 1; } } },
    TodoMenu: class { refresh() {} },
  });
  vm.runInContext(javascript, context);
  const settings = { get_boolean: key => key === 'use-drawer' ? useDrawer : true, connect() { return 1; } };
  const drawer = {
    isOpen: false, addBtn: new Actor(), entry: { clutter_text: new Actor() },
    toggle() { this.isOpen = !this.isOpen; calls.drawerToggles++; },
    close() { this.isOpen = false; }, updateCounts() {},
  };
  const indicator = new context.SnapTodoIndicator(settings,
    { snapshot: () => ({ todos: [], completed: [] }), getUseDrawer: () => useDrawer },
    drawer, { openPreferences() { calls.preferences++; } });

  function dispatch(type, button = 0) {
    const event = { type: () => type, get_button: () => button };
    const capture = indicator.handlers.get('captured-event');
    if (capture?.(indicator, event)) return;
    // Shell 50's action consumes the event before button-press-event;
    // older Shells toggle in the generic event vfunc before that signal.
    if (shellVersion >= 50 && indicator._clickGesture.enabled &&
        (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN)) {
      indicator.menu.toggle();
      return;
    }
    if (shellVersion < 50 &&
        (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN))
      indicator.menu.toggle();
    if (type === Clutter.EventType.BUTTON_PRESS)
      indicator.handlers.get('button-press-event')?.(indicator, event);
  }
  return { calls, indicator, drawer, settings, dispatch, types: Clutter.EventType };
}

for (const shellVersion of [49, 50]) {
  for (const useDrawer of [false, true]) {
    for (const touch of [false, true]) {
      test(`Shell ${shellVersion}: ${touch ? 'touch' : 'left-click'} toggles only the ${useDrawer ? 'drawer' : 'menu'}`, () => {
        const fixture = createIndicator(shellVersion, useDrawer);
        const press = touch ? fixture.types.TOUCH_BEGIN : fixture.types.BUTTON_PRESS;
        const release = touch ? fixture.types.TOUCH_END : fixture.types.BUTTON_RELEASE;
        fixture.dispatch(press, touch ? 0 : 1);
        fixture.dispatch(release, touch ? 0 : 1);
        assert.equal(fixture.drawer.isOpen, useDrawer);
        assert.equal(fixture.indicator.menu.isOpen, !useDrawer);
        fixture.dispatch(press, touch ? 0 : 1);
        fixture.dispatch(release, touch ? 0 : 1);
        assert.equal(fixture.drawer.isOpen, false);
        assert.equal(fixture.indicator.menu.isOpen, false);
        assert.equal(fixture.calls.preferences, 0);
        assert.equal(fixture.calls.menuToggles, useDrawer ? 0 : 2);
        assert.equal(fixture.calls.drawerToggles, useDrawer ? 2 : 0);
      });
    }
  }
  for (const useDrawer of [false, true]) {
    test(`Shell ${shellVersion}: right-click opens preferences in ${useDrawer ? 'drawer' : 'menu'} mode`, () => {
      const fixture = createIndicator(shellVersion, useDrawer);
      fixture.drawer.isOpen = true;
      fixture.indicator.menu.isOpen = true;
      fixture.dispatch(fixture.types.BUTTON_PRESS, 3);
      fixture.dispatch(fixture.types.BUTTON_RELEASE, 3);
      assert.equal(fixture.calls.preferences, 1);
      assert.equal(fixture.calls.menuToggles, 0);
      assert.equal(fixture.calls.drawerToggles, 0);
      assert.equal(fixture.indicator.menu.isOpen, false);
      assert.equal(fixture.drawer.isOpen, false);
    });
  }
}
