import { readBrowserStorage } from "./browser-storage";

export const LAYOUT_MODES = { classic: "Classic", openbridge: "OpenBridge" } as const;
export type LayoutMode = keyof typeof LAYOUT_MODES;
export const LAYOUT_MODE_KEY = "gyre.layout";

export function isLayoutMode(value: unknown): value is LayoutMode {
	return typeof value === "string" && Object.hasOwn(LAYOUT_MODES, value);
}

export function readLayoutMode(): LayoutMode {
	const saved = readBrowserStorage(LAYOUT_MODE_KEY);
	return isLayoutMode(saved) ? saved : "classic";
}
