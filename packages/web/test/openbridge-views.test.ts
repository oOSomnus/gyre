import { expect, test } from "bun:test";
import type { Workspace } from "@gyre/protocol";
import { resolveOpenBridgeViews } from "../src/lib/openbridge-views";

const workspace: Workspace = {
	id: "work", name: "Work", updatedAt: 0,
	layout: { type: "pane", paneId: "chat" },
	panes: { chat: { id: "chat", kind: "chat" }, terminal: { id: "terminal", kind: "terminal" } },
	focusedPaneId: "chat", hidden: ["terminal"], hiddenManual: ["terminal"],
};

test("OpenBridge can select a view hidden in the Classic grid", () => {
	expect(resolveOpenBridgeViews(workspace, { primary: "chat", secondary: "terminal", focused: "terminal" })).toEqual({
		primary: "chat", secondary: "terminal", focused: "terminal",
	});
	expect(workspace.hidden).toEqual(["terminal"]);
});

test("missing and duplicate views fall back to a surviving tab", () => {
	expect(resolveOpenBridgeViews(workspace, { primary: "closed", secondary: "terminal", focused: "closed" })).toEqual({
		primary: "terminal", secondary: undefined, focused: "terminal",
	});
	expect(resolveOpenBridgeViews(workspace, { primary: "toString", secondary: "missing" })).toEqual({
		primary: "chat", secondary: undefined, focused: "chat",
	});
	expect(resolveOpenBridgeViews({ ...workspace, panes: {} })).toEqual({ primary: undefined, secondary: undefined, focused: undefined });
});
