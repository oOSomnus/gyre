import type { Workspace } from "@gyre/protocol";
import { readBrowserStorage, writeBrowserStorage } from "./browser-storage";

export interface OpenBridgeViews {
	primary?: string;
	secondary?: string;
	focused?: string;
}

const STORAGE_KEY = "gyre.openbridge.views";

export function readOpenBridgeViews(): Record<string, OpenBridgeViews> {
	try {
		const saved: unknown = JSON.parse(readBrowserStorage(STORAGE_KEY) ?? "{}");
		if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
		return Object.fromEntries(Object.entries(saved).filter(([, view]) => view && typeof view === "object"));
	} catch {
		return {};
	}
}

export function saveOpenBridgeViews(views: Record<string, OpenBridgeViews>): void {
	writeBrowserStorage(STORAGE_KEY, JSON.stringify(views));
}

export function resolveOpenBridgeViews(workspace: Workspace, saved?: OpenBridgeViews): OpenBridgeViews {
	const exists = (id: unknown): id is string => typeof id === "string" && Object.hasOwn(workspace.panes, id);
	const primary = [saved?.primary, saved?.secondary, workspace.focusedPaneId].find(exists) ?? Object.keys(workspace.panes)[0];
	const secondary = exists(saved?.secondary) && saved.secondary !== primary ? saved.secondary : undefined;
	return { primary, secondary, focused: secondary && saved?.focused === secondary ? secondary : primary };
}
