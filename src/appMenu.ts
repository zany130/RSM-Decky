import { isAppContextMenuType, LOG_PREFIX } from "./contextMenuLogic";
import type { LegacyMenuDeps } from "./legacyLibraryMenu";

type MenuDeps = Pick<LegacyMenuDeps, "findVar" | "findModuleExport" | "findModuleByExport" | "afterPatch">;

// Like ThemeDeck PR #46 and SteamGridDB, locate the game menu class directly.
// Some Steam builds keep it in a module variable rather than an export.
export function findAppMenu(deps: MenuDeps): any | null {
  for (const lookup of [deps.findVar, deps.findModuleExport, deps.findModuleByExport]) {
    if (!lookup) continue;
    try {
      const result = lookup(isAppContextMenuType);
      if (isAppContextMenuType(result)) return result;
      if (result && typeof result === "object") {
        const match = Object.values(result).find(isAppContextMenuType);
        if (match) return match;
      }
    } catch (error) {
      console.warn(`${LOG_PREFIX} app menu lookup failed`, error);
    }
  }
  return null;
}

// MobX can seal render on the instance after its first call. Steam still
// calls this prototype method on each render, with the current selection.
// Its result is a top-level sibling of Properties, even after a refresh.
export function patchAppMenu(
  menu: any,
  afterPatch: MenuDeps["afterPatch"],
  appendItem: (submenu: any, appId: number) => unknown
): (() => void) | null {
  if (!isAppContextMenuType(menu)) return null;
  const proto = menu.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "BuildManageSubmenu");
  if (!descriptor?.writable || typeof descriptor.value !== "function") return null;

  let active = true;
  const patch = afterPatch(proto, "BuildManageSubmenu", ([apps], submenu) => {
    if (!active || !Array.isArray(apps) || apps.length !== 1) return submenu;
    try {
      const id = apps[0]?.appid;
      if (!Number.isSafeInteger(id) || id <= 0) return submenu;
      return appendItem(submenu, id);
    } catch (error) {
      console.error(`${LOG_PREFIX} failed to add game menu item`, error);
      return submenu;
    }
  });
  return () => {
    if (!active) return;
    active = false;
    patch.unpatch();
  };
}
