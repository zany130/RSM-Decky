import * as DeckyUI from "@decky/ui";
import { MenuItem, Navigation } from "@decky/ui";

import { findAppMenu, patchAppMenu } from "./appMenu";
import {
  deriveAppIdFromMenuItems,
  extractAppId,
  isAppContextMenuType,
  isGameContextMenu,
  LOG_PREFIX,
  MENU_KEY,
  patchMenuItems as patchMenuTree,
} from "./contextMenuLogic";
import { patchLegacyLibraryContextMenu, resolveLibraryContextMenu } from "./legacyLibraryMenu";

const findModuleExport =
  "findModuleExport" in DeckyUI
    ? (DeckyUI as typeof DeckyUI & { findModuleExport?: (filter: (candidate: any) => boolean) => unknown })
        .findModuleExport
    : undefined;

const deckyUi = {
  findModuleByExport: DeckyUI.findModuleByExport,
  findModuleExport,
  fakeRenderComponent: DeckyUI.fakeRenderComponent,
  afterPatch: DeckyUI.afterPatch,
};

const createMenuItem = (appid: number) => (
  <MenuItem
    key={MENU_KEY}
    onSelected={() => {
      Navigation.Navigate(`/rsm-decky/${appid}`);
    }}
  >
    RSM-Decky
  </MenuItem>
);

const applyMenuItems = (tree: any, appId: number | null): number | null => {
  try {
    return patchMenuTree(tree, appId, createMenuItem);
  } catch (error) {
    console.error(`${LOG_PREFIX} failed to patch context menu items`, error);
    return null;
  }
};

function resolveFindVar(): ((filter: (candidate: any) => boolean) => unknown) | undefined {
  const dfl = (window as Window & { DFL?: { findVar?: (filter: (value: unknown) => boolean) => unknown } }).DFL;
  return typeof dfl?.findVar === "function" ? dfl.findVar : undefined;
}

export function installContextMenuPatches(): { unpatch: () => void } {
  const deps = {
    ...deckyUi,
    findVar: resolveFindVar(),
    patchMenuItems: applyMenuItems,
    deriveAppIdFromMenuItems,
    isGameContextMenu,
    extractAppId,
  };

  let cleanup: (() => void) | null = null;
  try {
    const menu = findAppMenu(deps) ?? resolveLibraryContextMenu(deps);
    if (isAppContextMenuType(menu)) {
      cleanup = patchAppMenu(menu, deps.afterPatch, (submenu, appId) => (
        <>{submenu}{createMenuItem(appId)}</>
      ));
      if (cleanup) console.log(`${LOG_PREFIX} installed game menu prototype hook`);
    } else if (menu) {
      cleanup = patchLegacyLibraryContextMenu(menu, deps);
      if (cleanup) console.log(`${LOG_PREFIX} installed legacy LibraryContextMenu hook`);
    }
  } catch (error) {
    console.error(`${LOG_PREFIX} game menu hook failed`, error);
  }
  if (!cleanup) console.warn(`${LOG_PREFIX} no compatible game menu found`);

  return {
    unpatch() {
      const remove = cleanup;
      cleanup = null;
      try {
        remove?.();
      } catch (error) {
        console.error(`${LOG_PREFIX} context menu unpatch failed`, error);
      }
    },
  };
}

export default installContextMenuPatches;
