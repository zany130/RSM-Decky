import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadTs(relPath, requireImpl) {
  const filename = path.join(root, relPath);
  const source = fs.readFileSync(filename, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  });
  const module = { exports: {} };
  const fn = new Function("module", "exports", "require", outputText);
  fn(module, module.exports, requireImpl);
  return module.exports;
}

const logic = loadTs("src/contextMenuLogic.ts", () => {
  throw new Error("contextMenuLogic should not import other modules");
});

const appMenu = loadTs("src/appMenu.ts", (id) => {
  if (id === "./contextMenuLogic") {
    return logic;
  }
  throw new Error(`unexpected import ${id}`);
});

const {
  MENU_KEY,
  extractAppId,
  isViteMenuWrapper,
  isLegacyLibraryContextMenuExport,
  pruneMenuItem,
  patchMenuItems,
  deriveAppIdFromMenuItems,
} = logic;

const { findAppMenu, patchAppMenu } = appMenu;

const legacy = loadTs("src/legacyLibraryMenu.ts", (id) => {
  if (id === "./contextMenuLogic") {
    return logic;
  }
  throw new Error(`unexpected import ${id}`);
});

const resolvedMissing = legacy.resolveLibraryContextMenu({
  findModuleByExport: () => undefined,
  fakeRenderComponent: () => {
    throw new Error("should not fake-render missing menu");
  },
  afterPatch: () => ({ unpatch() {} }),
  patchMenuItems: () => null,
  deriveAppIdFromMenuItems: () => null,
  isGameContextMenu: () => false,
  extractAppId,
});
assert.equal(resolvedMissing, null);
assert.equal(legacy.patchLegacyLibraryContextMenu(undefined, {}), null);

function propertiesItem() {
  return { onSelected: function AppProperties() {} };
}

function launchItem() {
  return { props: { onSelected: function play() { return "launchSource"; } } };
}

function rsmItem(appId) {
  return { key: MENU_KEY, appId };
}

// --- extractAppId ---
assert.equal(extractAppId(0, null, undefined, "nope"), null);
assert.equal(extractAppId("570"), 570);
assert.equal(extractAppId({ appid: 42 }), 42);
assert.equal(extractAppId({ app_id: "730" }), 730);
assert.equal(extractAppId(undefined, { overview: { appid: 1 } }), null, "does not deep-walk arbitrary objects beyond known id fields");

// --- missing module structures must not throw ---
assert.equal(isLegacyLibraryContextMenuExport(undefined), false);
assert.equal(
  isViteMenuWrapper(function tiny() {
    return { navigator: 1, instance: 2 };
  }),
  false
);

// --- insertion, duplicates, unrelated menus ---
const gameMenu = [launchItem(), propertiesItem()];
assert.equal(patchMenuItems(gameMenu, 111, rsmItem), 111);
assert.equal(gameMenu.filter((item) => item?.key === MENU_KEY).length, 1);
assert.equal(gameMenu[1].appId, 111);

assert.equal(patchMenuItems(gameMenu, 111, rsmItem), 111);
assert.equal(gameMenu.filter((item) => item?.key === MENU_KEY).length, 1);

const nested = { props: { children: [launchItem(), propertiesItem()] } };
assert.equal(patchMenuItems(nested, 222, rsmItem), 222);
assert.equal(nested.props.children.filter((item) => item?.key === MENU_KEY).length, 1);

const unrelated = [{ label: "Settings" }, { label: "Help" }];
assert.equal(patchMenuItems(unrelated, null, rsmItem), null);
assert.equal(unrelated.some((item) => item?.key === MENU_KEY), false);

const manageSubmenu = [{ onSelected: function Uninstall() {} }];
assert.equal(patchMenuItems(manageSubmenu, 333, rsmItem), null);

pruneMenuItem([{ key: MENU_KEY }, { key: MENU_KEY }, propertiesItem()]);

// --- app id from menu tree / switching games ---
const gameA = [
  launchItem(),
  { _owner: { pendingProps: { overview: { appid: 10 } } } },
  propertiesItem(),
];
assert.equal(deriveAppIdFromMenuItems(gameA, 99), 10);
assert.equal(patchMenuItems(gameA, 99, rsmItem), 10);
assert.equal(gameA.find((item) => item?.key === MENU_KEY).appId, 10);

const gameB = [
  launchItem(),
  { _owner: { pendingProps: { overview: { appid: 20 } } } },
  propertiesItem(),
];
assert.equal(patchMenuItems(gameB, 10, rsmItem), 20);
assert.equal(gameB.find((item) => item?.key === MENU_KEY).appId, 20);

// Exercise Decky's real patch chaining and removal, including out-of-order unload.
const { afterPatch } = await import("../node_modules/@decky/ui/dist/utils/patcher.js");
const manage = Object.freeze({ key: "manage" });
class AppMenu {
  constructor(appid) {
    this.props = { overview: { appid }, includeMultiSelect: false };
  }
  GetTargetApps() {
    return this.props.includeMultiSelect ? [] : [this.props.overview];
  }
  GetPrimaryActionMenuItem() {}
  BuildManageSubmenu(apps) {
    assert.equal(apps[0], this.props.overview);
    return manage;
  }
  render() {
    // Steam's MobX observer replaces render permanently on the first call.
    Object.defineProperty(this, "render", {
      value: () => this.BuildManageSubmenu(this.GetTargetApps()),
      writable: false, configurable: false,
    });
    return this.render();
  }
}

const wrapperLookup = {
  findModuleByExport: () => undefined,
  findModuleExport: () => function wrapper() {},
  fakeRenderComponent: () => ({ type: AppMenu }),
};
assert.equal(legacy.resolveLibraryContextMenu(wrapperLookup), AppMenu);
assert.equal(legacy.resolveLibraryContextMenu({
  ...wrapperLookup, fakeRenderComponent: () => ({ type: class Unrelated { render() {} } }),
}), null);
assert.equal(findAppMenu({}), null);
assert.equal(findAppMenu({ findVar: () => AppMenu }), AppMenu);
assert.equal(findAppMenu({ findModuleExport: () => AppMenu }), AppMenu);
assert.equal(findAppMenu({ findModuleByExport: () => ({ unrelated: 1, AppMenu }) }), AppMenu);
assert.equal(findAppMenu({ findVar: () => class Other {} }), null);
const original = AppMenu.prototype.BuildManageSubmenu;
const render = AppMenu.prototype.render;
const defineProperty = Object.defineProperty;
const install = () => patchAppMenu(AppMenu, afterPatch, (result, id) => [result, rsmItem(id)]);
const launch = () => afterPatch(AppMenu.prototype, "BuildManageSubmenu", (_, result) => [result, "launch"]);
const debug = console.debug;
console.debug = () => {};
try {
  for (const rsmFirst of [true, false]) {
    for (const removeRsmFirst of [true, false]) {
      const other = rsmFirst ? null : launch();
      const remove = install();
      const launchPatch = other ?? launch();
      assert.equal(AppMenu.prototype.render, render);
      assert.equal(Object.defineProperty, defineProperty);
      // A plugin such as ThemeDeck may supply its own derived menu class.
      class Wrapped extends AppMenu {}
      const menu = new Wrapped(42);
      for (const id of [42, 42, 730]) {
        menu.props.overview.appid = id;
        const items = menu.render().flat();
        assert.equal(items[0], manage);
        assert.ok(items.includes("launch"));
        assert.deepEqual(items.filter(item => item.key === MENU_KEY), [rsmItem(id)]);
      }
      if (removeRsmFirst) {
        remove();
        assert.deepEqual(menu.render(), [manage, "launch"]);
        launchPatch.unpatch();
      } else {
        launchPatch.unpatch();
        assert.deepEqual(menu.render(), [manage, rsmItem(730)]);
        remove();
      }
      remove();
      assert.equal(menu.render(), manage);
      assert.equal(AppMenu.prototype.BuildManageSubmenu, original);
    }
  }
  let callback;
  const remove = patchAppMenu(AppMenu, (_, key, handler) => {
    assert.equal(key, "BuildManageSubmenu");
    callback = handler;
    return { unpatch() {} };
  }, (_, id) => rsmItem(id));
  for (const apps of [undefined, [], [{ appid: 0 }], [{ appid: 1 }, { appid: 2 }], [{ appid: NaN }]]) {
    assert.equal(callback([apps], manage), manage);
  }
  remove();
  assert.equal(callback([[{ appid: 42 }]], manage), manage);
  Object.freeze(AppMenu.prototype);
  assert.equal(install(), null);
} finally {
  console.debug = debug;
}
console.log("Context menu tests passed: discovery, selection, sealed renders, patch order, cleanup and reload");
