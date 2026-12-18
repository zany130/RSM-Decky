/**
 * Game context menu patch.
 *
 * Current Steam Stable (Dec 2026) dropped the `().LibraryContextMenu` webpack
 * signature that older Decky plugins used. Discovery of that export now yields
 * undefined, and `Object.values(undefined)` crashed plugin load.
 *
 * Primary hook: intercept CreateContextMenuInstance (ThemeDeck v4.0.1-beta.1).
 * Fallback: legacy LibraryContextMenu render patch when that component still exists.
 * Both paths share MENU_KEY so a game menu never gets duplicate entries.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import * as DeckyUI from "@decky/ui";
import { MenuItem, Navigation } from "@decky/ui";

import { patchAppMenuCreation } from "./appMenuCreation";
import {
  deriveAppIdFromMenuItems,
  extractAppId,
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
  beforePatch: DeckyUI.beforePatch,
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

export const LibraryContextMenu = (() => {
  try {
    return resolveLibraryContextMenu({
      ...deckyUi,
      findVar: resolveFindVar(),
      patchMenuItems: applyMenuItems,
      deriveAppIdFromMenuItems,
      isGameContextMenu,
      extractAppId,
    });
  } catch (error) {
    console.error(`${LOG_PREFIX} unable to resolve LibraryContextMenu`, error);
    return null;
  }
})();

export function installContextMenuPatches(): { unpatch: () => void } {
  const unpatchers: Array<() => void> = [];

  const creationUnpatch = patchAppMenuCreation({
    findModuleByExport: deckyUi.findModuleByExport,
    beforePatch: deckyUi.beforePatch,
    afterPatch: deckyUi.afterPatch,
    patchMenuItems: applyMenuItems,
  });
  if (creationUnpatch) {
    unpatchers.push(creationUnpatch);
    console.log(`${LOG_PREFIX} installed Steam menu-creation hook`);
  }

  const legacyUnpatch = patchLegacyLibraryContextMenu(LibraryContextMenu, {
    ...deckyUi,
    patchMenuItems: applyMenuItems,
    deriveAppIdFromMenuItems,
    isGameContextMenu,
    extractAppId,
  });
  if (legacyUnpatch) {
    unpatchers.push(legacyUnpatch);
    console.log(`${LOG_PREFIX} installed legacy LibraryContextMenu hook`);
  }

  if (!unpatchers.length) {
    console.warn(
      `${LOG_PREFIX} no game context-menu hook attached; RSM-Decky will load but will not appear in game menus`
    );
  }

  return {
    unpatch: () => {
      unpatchers.splice(0).reverse().forEach((unpatch) => {
        try {
          unpatch();
        } catch (error) {
          console.error(`${LOG_PREFIX} context menu unpatch failed`, error);
        }
      });
    },
  };
}

export default installContextMenuPatches;
