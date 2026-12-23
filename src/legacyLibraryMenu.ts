/**
 * Legacy LibraryContextMenu render patch for older webpack-based Steam clients.
 * Discovery must never throw: the `().LibraryContextMenu` export is gone on current Stable.
 */

import {
  isAppContextMenuType,
  isLegacyLibraryContextMenuExport,
  isViteMenuWrapper,
  LOG_PREFIX,
  pruneMenuItem,
} from "./contextMenuLogic";

export type PatchHandle = { unpatch: () => void };

export interface LegacyMenuDeps {
  findModuleByExport: (filter: (candidate: any) => boolean) => unknown;
  findModuleExport?: (filter: (candidate: any) => boolean) => unknown;
  fakeRenderComponent: (component: any) => { type?: any };
  afterPatch: (obj: any, key: string, handler: (...args: any[]) => any) => PatchHandle;
  findVar?: (filter: (candidate: any) => boolean) => unknown;
  patchMenuItems: (tree: any, appId: number | null) => number | null;
  deriveAppIdFromMenuItems: (items: any[], fallback: number | null) => number | null;
  isGameContextMenu: (items: any[]) => boolean;
  extractAppId: (...candidates: unknown[]) => number | null;
}

function resolveMenuCandidate(find: () => unknown, fakeRenderComponent: LegacyMenuDeps["fakeRenderComponent"]): any {
  try {
    const wrapper = find();
    if (typeof wrapper !== "function") {
      return undefined;
    }
    const component = fakeRenderComponent(wrapper)?.type;
    if (typeof component?.prototype?.render === "function") {
      return component;
    }
  } catch (error) {
    console.warn(`${LOG_PREFIX} context menu lookup failed`, error);
  }
  return undefined;
}

export function resolveLibraryContextMenu(deps: LegacyMenuDeps): any | null {
  const siblingFromLegacyModule = (): unknown => {
    const module = deps.findModuleByExport((value: unknown) => isLegacyLibraryContextMenuExport(value));
    if (!module || typeof module !== "object") {
      return undefined;
    }
    return Object.values(module as Record<string, unknown>).find(
      (value) => typeof value === "function" && Function.prototype.toString.call(value).includes("navigator:")
    );
  };

  const legacy = resolveMenuCandidate(siblingFromLegacyModule, deps.fakeRenderComponent);
  if (legacy) {
    return legacy;
  }

  // A short Vite wrapper alone is too broad to justify patching a shared renderer.
  if (typeof deps.findModuleExport === "function") {
    const exported = resolveMenuCandidate(
      () => deps.findModuleExport?.(isViteMenuWrapper),
      deps.fakeRenderComponent
    );
    if (isAppContextMenuType(exported)) {
      return exported;
    }
  }

  if (typeof deps.findVar === "function") {
    const fromVar = resolveMenuCandidate(() => deps.findVar?.(isViteMenuWrapper), deps.fakeRenderComponent);
    if (isAppContextMenuType(fromVar)) {
      return fromVar;
    }
  }

  return null;
}

export function patchLegacyLibraryContextMenu(
  LibraryContextMenu: any,
  deps: LegacyMenuDeps
): (() => void) | null {
  if (typeof LibraryContextMenu?.prototype?.render !== "function") {
    return null;
  }

  const patches: {
    outer?: PatchHandle;
    inner?: PatchHandle;
    extras: PatchHandle[];
  } = { extras: [] };

  patches.outer = deps.afterPatch(
    LibraryContextMenu.prototype,
    "render",
    (_args: Record<string, unknown>[], component: any) => {
      let appid = deps.extractAppId(component?._owner?.pendingProps?.overview?.appid) ?? 0;
      if (!appid) {
        const foundApp = deps.deriveAppIdFromMenuItems(
          Array.isArray(component?.props?.children) ? component.props.children : [],
          null
        );
        if (foundApp) {
          appid = foundApp;
        }
      }

      if (!patches.inner && component) {
        patches.inner = deps.afterPatch(component, "type", (_innerArgs: any[], ret: any) => {
          const renderedType = ret?.type;
          if (renderedType?.prototype?.render) {
            patches.extras.push(
              deps.afterPatch(renderedType.prototype, "render", (_renderArgs: any[], ret2: any) => {
                const menuItems = ret2?.props?.children?.[0];
                if (!Array.isArray(menuItems) || !deps.isGameContextMenu(menuItems)) {
                  return ret2;
                }
                deps.patchMenuItems(menuItems, appid || null);
                return ret2;
              })
            );
          }

          if (renderedType?.prototype?.shouldComponentUpdate) {
            patches.extras.push(
              deps.afterPatch(
                renderedType.prototype,
                "shouldComponentUpdate",
                ([nextProps]: any, shouldUpdate: any) => {
                  const menuItems = nextProps?.children;
                  if (!Array.isArray(menuItems)) {
                    return shouldUpdate;
                  }
                  pruneMenuItem(menuItems);
                  if (shouldUpdate === true) {
                    deps.patchMenuItems(menuItems, appid || null);
                  }
                  return shouldUpdate;
                }
              )
            );
          } else if (appid) {
            deps.patchMenuItems(ret, appid);
          }
          return ret;
        });
      } else if (appid) {
        deps.patchMenuItems(component?.props?.children, appid);
      }

      return component;
    }
  );

  return () => {
    patches.outer?.unpatch();
    patches.inner?.unpatch();
    patches.extras.reverse().forEach((patch) => patch.unpatch());
    patches.extras = [];
  };
}
