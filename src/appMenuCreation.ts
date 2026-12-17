/**
 * Steam client (Dec 2026+) no longer exports the `().LibraryContextMenu` marker.
 * Intercept context-menu creation and identify app menus by structure/methods.
 *
 * Approach adapted from ThemeDeck v4.0.1-beta.1 (BSD-3-Clause):
 * https://github.com/BrenticusMaximus/ThemeDeck/commit/7820f7b60a97448198cf528d98614da5657e74b8
 */

import {
  extractAppId,
  isAppContextMenuType,
  isContextMenuManager,
  LOG_PREFIX,
  resolveManagerFromModule,
} from "./contextMenuLogic";

export type PatchHandle = { unpatch: () => void };

export interface AppMenuCreationDeps {
  findModuleByExport: (filter: (candidate: any) => boolean) => unknown;
  beforePatch: (obj: any, key: string, handler: (...args: any[]) => any) => PatchHandle;
  afterPatch: (obj: any, key: string, handler: (...args: any[]) => any) => PatchHandle;
  patchMenuItems: (tree: any, appId: number | null) => number | null;
}

export function patchAppMenuCreation(deps: AppMenuCreationDeps): (() => void) | null {
  const patches: PatchHandle[] = [];
  const wrapped = new WeakMap<object, any>();
  let active = true;

  try {
    const module = deps.findModuleByExport(
      (candidate: any) => isContextMenuManager(candidate)
    );
    const Manager = resolveManagerFromModule(module);
    if (!Manager?.prototype) {
      console.warn(
        `${LOG_PREFIX} context menu manager not found; skipping Steam menu-creation hook`
      );
      return null;
    }

    patches.push(
      deps.beforePatch(Manager.prototype, "CreateContextMenuInstance", (args: any[]) => {
        const element = args[0];
        if (!extractAppId(element?.props?.overview?.appid) || typeof element?.type !== "function") {
          return;
        }

        patches.push(
          deps.afterPatch(element, "type", (_args: any[], rendered: any) => {
            const Original = rendered?.type;
            if (!active || !isAppContextMenuType(Original)) {
              return rendered;
            }

            let Wrapped = wrapped.get(Original);
            if (!Wrapped) {
              Wrapped = class extends Original {
                constructor(...ctorArgs: any[]) {
                  super(...ctorArgs);
                  patches.push(
                    deps.afterPatch(this, "render", (_renderArgs: any[], result: any) => {
                      if (active) {
                        deps.patchMenuItems(result, extractAppId(this.props?.overview?.appid));
                      }
                      return result;
                    })
                  );
                }
              };
              wrapped.set(Original, Wrapped);
            }

            return { ...rendered, type: Wrapped };
          })
        );
      })
    );
  } catch (error) {
    console.error(`${LOG_PREFIX} app menu creation patch failed`, error);
    return null;
  }

  return () => {
    active = false;
    for (const patch of [...patches].reverse()) {
      try {
        patch.unpatch();
      } catch (error) {
        console.error(`${LOG_PREFIX} failed to unpatch menu-creation hook`, error);
      }
    }
    patches.length = 0;
  };
}
