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

const appMenu = loadTs("src/appMenuCreation.ts", (id) => {
  if (id === "./contextMenuLogic") {
    return logic;
  }
  throw new Error(`unexpected import ${id}`);
});

const {
  MENU_KEY,
  extractAppId,
  resolveManagerFromModule,
  isViteMenuWrapper,
  isLegacyLibraryContextMenuExport,
  pruneMenuItem,
  patchMenuItems,
  deriveAppIdFromMenuItems,
} = logic;

const { patchAppMenuCreation } = appMenu;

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
assert.equal(resolveManagerFromModule(undefined), null);
assert.equal(resolveManagerFromModule(null), null);
assert.equal(resolveManagerFromModule({ foo: 1 }), null);
assert.equal(isLegacyLibraryContextMenuExport(undefined), false);
assert.equal(
  isViteMenuWrapper(function tiny() {
    return { navigator: 1, instance: 2 };
  }),
  false
);

class Manager {
  CreateContextMenuInstance(element) {
    return element;
  }
  GetVisibleMenus() {
    return [];
  }
}
assert.equal(resolveManagerFromModule({ Manager }), Manager);
assert.equal(resolveManagerFromModule(Manager), Manager);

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

// --- menu-creation hook ---
function makePatch(obj, key, handler, after) {
  const original = obj[key];
  obj[key] = function patched(...args) {
    if (!after) {
      handler.call(this, args);
    }
    const ret = original.apply(this, args);
    return after ? handler.call(this, args, ret) : ret;
  };
  return {
    unpatch() {
      obj[key] = original;
    },
  };
}

class AppMenu {
  constructor(props) {
    this.props = props;
    Object.defineProperty(this, "render", {
      configurable: true,
      writable: true,
      value: () => ({ props: { children: [[launchItem(), propertiesItem()]] } }),
    });
  }
  GetTargetApps() {}
  BuildManageSubmenu() {}
}

function installHook() {
  const calls = [];
  const cleanup = patchAppMenuCreation({
    findModuleByExport: () => ({ Manager }),
    beforePatch: (obj, key, handler) => makePatch(obj, key, handler, false),
    afterPatch: (obj, key, handler) => makePatch(obj, key, handler, true),
    patchMenuItems: (tree, id) => {
      calls.push(id);
      const list = tree?.props?.children?.[0];
      if (Array.isArray(list)) {
        pruneMenuItem(list);
        list.splice(1, 0, rsmItem(id));
      }
      return id;
    },
  });
  return { cleanup, calls };
}

const first = installHook();
const element = {
  type: () => ({ type: AppMenu, props: { overview: { appid: 42 } } }),
  props: { overview: { appid: 42 } },
};
new Manager().CreateContextMenuInstance(element);
const rendered = element.type();
const instance = new rendered.type(rendered.props);
const firstRender = instance.render();
assert.equal(firstRender.props.children[0].filter((item) => item?.key === MENU_KEY).length, 1);
assert.deepEqual(first.calls, [42]);

instance.render();
assert.equal(instance.render().props.children[0].filter((item) => item?.key === MENU_KEY).length, 1);

const rerendered = element.type();
const instance2 = new rerendered.type(rerendered.props);
assert.equal(instance2.render().props.children[0].filter((item) => item?.key === MENU_KEY).length, 1);

const unrelatedElement = { type: () => ({ type: AppMenu }), props: {} };
const originalType = unrelatedElement.type;
new Manager().CreateContextMenuInstance(unrelatedElement);
assert.equal(unrelatedElement.type, originalType);

first.cleanup();
const afterCleanup = instance.render();
assert.equal(afterCleanup.props.children[0].some((item) => item?.key === MENU_KEY), false);
assert.equal(element.type().type, AppMenu);

const missing = patchAppMenuCreation({
  findModuleByExport: () => undefined,
  beforePatch: () => {
    throw new Error("should not patch");
  },
  afterPatch: () => {
    throw new Error("should not patch");
  },
  patchMenuItems: () => null,
});
assert.equal(missing, null);

const reloaded = installHook();
new Manager().CreateContextMenuInstance(element);
const reloadedRendered = element.type();
const reloadedInstance = new reloadedRendered.type(reloadedRendered.props);
assert.equal(reloadedInstance.render().props.children[0].filter((item) => item?.key === MENU_KEY).length, 1);
reloaded.cleanup();

const switched = installHook();
const other = {
  type: () => ({ type: AppMenu, props: { overview: { appid: 99 } } }),
  props: { overview: { appid: 99 } },
};
new Manager().CreateContextMenuInstance(other);
const otherRendered = other.type();
const otherInstance = new otherRendered.type(otherRendered.props);
assert.equal(otherInstance.render().props.children[0].find((item) => item?.key === MENU_KEY).appId, 99);
assert.equal(switched.calls.at(-1), 99);
switched.cleanup();

console.log(
  "Context menu tests passed: discovery, missing modules, app ids, duplicates, unrelated menus, repeated renders, cleanup, reload"
);
