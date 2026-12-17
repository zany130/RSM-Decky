/**
 * Pure helpers for game context-menu patching.
 * Kept free of @decky/ui so regression tests can run in Node.
 */

export const MENU_KEY = "rsm-decky-menu-item";
export const LOG_PREFIX = "[RSM-Decky]";

const WALKABLE = ["props", "children", "_owner", "pendingProps", "overview", "app", "type"];

export function extractAppId(...candidates: unknown[]): number | null {
  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
      return candidate;
    }
    if (typeof candidate === "string") {
      const parsed = Number.parseInt(candidate, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
    if (candidate && typeof candidate === "object") {
      const record = candidate as Record<string, unknown>;
      const nested = extractAppId(
        record.appid,
        record.app_id,
        record.unAppID,
        record.nAppID,
        record.id
      );
      if (nested) {
        return nested;
      }
    }
  }
  return null;
}

export function findInTree(
  node: unknown,
  predicate: (value: any) => boolean,
  options: { walkable?: string[]; maxDepth?: number } = {}
): any {
  const walkable = options.walkable ?? WALKABLE;
  const maxDepth = options.maxDepth ?? 12;
  const seen = new WeakSet<object>();

  const visit = (value: unknown, depth: number): any => {
    if (value == null || depth > maxDepth) {
      return undefined;
    }
    if (predicate(value)) {
      return value;
    }
    if (typeof value !== "object") {
      return undefined;
    }
    if (seen.has(value)) {
      return undefined;
    }
    seen.add(value);

    if (Array.isArray(value)) {
      for (const child of value) {
        const found = visit(child, depth + 1);
        if (found !== undefined) {
          return found;
        }
      }
      return undefined;
    }

    for (const key of walkable) {
      if (key in (value as object)) {
        const found = visit((value as Record<string, unknown>)[key], depth + 1);
        if (found !== undefined) {
          return found;
        }
      }
    }
    return undefined;
  };

  return visit(node, 0);
}

export function coerceMenuChildren(children: any): any[] | null {
  if (!children) {
    return null;
  }
  if (Array.isArray(children)) {
    return children;
  }
  if (Array.isArray(children?.props?.children)) {
    return children.props.children;
  }
  if (Array.isArray(children?.children)) {
    return children.children;
  }
  return null;
}

export function collectMenuChildArrays(
  root: any,
  arrays: any[][] = [],
  seen = new WeakSet<object>()
): any[][] {
  if (!root) {
    return arrays;
  }
  if (Array.isArray(root)) {
    arrays.push(root);
    for (const child of root) {
      collectMenuChildArrays(child, arrays, seen);
    }
    return arrays;
  }
  if (typeof root !== "object") {
    return arrays;
  }
  if (seen.has(root)) {
    return arrays;
  }
  seen.add(root);
  collectMenuChildArrays(root.props?.children, arrays, seen);
  collectMenuChildArrays(root.children, arrays, seen);
  return arrays;
}

const onSelectedSource = (node: any): string | null => {
  const fn =
    typeof node?.props?.onSelected === "function"
      ? node.props.onSelected
      : typeof node?.onSelected === "function"
        ? node.onSelected
        : null;
  return typeof fn?.toString === "function" ? fn.toString() : null;
};

export function isGameContextMenu(items: any[]): boolean {
  if (!items?.length) {
    return false;
  }
  return !!findInTree(
    items,
    (node) => !!onSelectedSource(node)?.includes("launchSource"),
    { walkable: ["props", "children"] }
  );
}

export function isLibraryAppContextMenu(items: any[]): boolean {
  if (!items?.length) {
    return false;
  }
  return !!findInTree(
    items,
    (node) => {
      const source = onSelectedSource(node);
      if (!source) {
        return false;
      }
      return (
        source.includes("launchSource") ||
        source.includes("AppProperties") ||
        source.includes("ShowAppProperties") ||
        source.includes("InstallApp")
      );
    },
    { walkable: ["props", "children"] }
  );
}

export function findPropertiesMenuIndex(children: any[]): number {
  return children.findIndex((item) =>
    findInTree(
      item,
      (node) => typeof node?.onSelected === "function" && node.onSelected.toString().includes("AppProperties"),
      { walkable: ["props", "children", "onSelected"] }
    )
  );
}

export function pruneMenuItem(children: any, key: string = MENU_KEY): void {
  const list = coerceMenuChildren(children);
  if (!Array.isArray(list)) {
    return;
  }
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.key === key) {
      list.splice(i, 1);
    }
  }
}

export function deriveAppIdFromMenuItems(items: any[] | null, fallback: number | null): number | null {
  if (!items?.length) {
    return fallback;
  }

  const parent = items.find((entry) => entry?._owner?.pendingProps?.overview?.appid);
  const fromOwner = extractAppId(parent?._owner?.pendingProps?.overview?.appid);
  if (fromOwner) {
    return fromOwner;
  }

  const fromOverview = findInTree(
    items,
    (node) => !!(node?.overview?.appid ?? node?.props?.overview?.appid)
  );
  const overviewAppId = extractAppId(fromOverview?.overview?.appid, fromOverview?.props?.overview?.appid);
  if (overviewAppId) {
    return overviewAppId;
  }

  const foundAppNode = findInTree(
    items,
    (node) => !!(node?.app?.appid ?? node?.props?.app?.appid ?? node?.appid ?? node?.props?.appid)
  );
  const fromAppNode = extractAppId(
    foundAppNode?.app?.appid,
    foundAppNode?.props?.app?.appid,
    foundAppNode?.appid,
    foundAppNode?.props?.appid
  );
  if (fromAppNode) {
    return fromAppNode;
  }

  return fallback;
}

export function insertMenuItem(
  children: any,
  appId: number,
  createItem: (appId: number) => unknown
): boolean {
  if (!appId) {
    return false;
  }
  const list = coerceMenuChildren(children);
  if (!Array.isArray(list)) {
    return false;
  }

  pruneMenuItem(list);

  const propertiesIdx = findPropertiesMenuIndex(list);
  if (propertiesIdx < 0) {
    return false;
  }

  list.splice(propertiesIdx, 0, createItem(appId));
  return true;
}

export function patchMenuItems(
  menuItems: any,
  fallbackAppId: number | null,
  createItem: (appId: number) => unknown
): number | null {
  const candidates = collectMenuChildArrays(menuItems).filter((entries) => entries.length > 0);
  if (!candidates.length) {
    return null;
  }

  const entries =
    candidates.find((candidate) => isGameContextMenu(candidate)) ??
    candidates.find((candidate) => isLibraryAppContextMenu(candidate)) ??
    (fallbackAppId ? candidates.find((candidate) => candidate.length > 1) : null) ??
    (fallbackAppId ? candidates[0] : null);

  if (!entries) {
    return null;
  }

  const derivedAppId = deriveAppIdFromMenuItems(entries, fallbackAppId);
  if (!derivedAppId) {
    return null;
  }

  return insertMenuItem(entries, derivedAppId, createItem) ? derivedAppId : null;
}

export function isContextMenuManager(candidate: unknown): boolean {
  const proto = (candidate as { prototype?: Record<string, unknown> } | null)?.prototype;
  return (
    typeof proto?.CreateContextMenuInstance === "function" &&
    typeof proto?.GetVisibleMenus === "function"
  );
}

export function isAppContextMenuType(candidate: unknown): boolean {
  const proto = (candidate as { prototype?: Record<string, unknown> } | null)?.prototype;
  return typeof proto?.GetTargetApps === "function" && typeof proto?.BuildManageSubmenu === "function";
}

export function resolveManagerFromModule(module: unknown): any | null {
  if (!module) {
    return null;
  }
  if (isContextMenuManager(module)) {
    return module;
  }
  if (typeof module !== "object") {
    return null;
  }
  return Object.values(module as Record<string, unknown>).find((candidate) => isContextMenuManager(candidate)) ?? null;
}

export function isViteMenuWrapper(value: unknown): boolean {
  if (typeof value !== "function") {
    return false;
  }
  const source = Function.prototype.toString.call(value);
  return source.length < 220 && ["navigator:", "instance:", "..."].every((marker) => source.includes(marker));
}

export function isLegacyLibraryContextMenuExport(value: unknown): boolean {
  return typeof value === "function" && Function.prototype.toString.call(value).includes("().LibraryContextMenu");
}
