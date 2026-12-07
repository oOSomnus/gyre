import type { HookFile, HookPhase } from "@gyre/protocol";
import { createStore } from "zustand";
import { EMPTY_FORM, type HookForm } from "../lib/hook-templates";

type Scope = HookFile["scope"];

interface Editing {
	scope: Scope;
	phase: HookPhase;
	name: string;
	content: string;
	/** Null while the hook is new. */
	version: string | null;
	/** Where the file is saved now, so a rename or move replaces it. */
	saved?: { scope: Scope; phase: HookPhase; name: string };
}

function initialDraft(projectId: string | undefined) {
	return {
		projectId,
		editing: null as Editing | null,
		buffer: "",
		creating: false,
		form: EMPTY_FORM as HookForm,
		busy: false,
		message: null as { text: string; tone: "ok" | "err" } | null,
		diagnostics: [] as string[],
		restartable: null as Scope | null,
	};
}

function createHookDraft(projectId: string | undefined) {
	return Object.assign(createStore(() => initialDraft(projectId)), { editorGeneration: { current: 0 } });
}

export type HookDraft = ReturnType<typeof createHookDraft>;
const drafts = new Map<string, HookDraft>();

export const hookKey = (h: { scope: Scope; phase: HookPhase; name: string }) => `${h.scope}:${h.phase}:${h.name}`;

export function hookIsDirty(editing: Editing | null, buffer: string): boolean {
	return !!editing && (buffer !== editing.content || editing.version === null || (!!editing.saved && hookKey(editing.saved) !== hookKey(editing)));
}

export function hookDraft(paneId: string, projectId: string | undefined): HookDraft {
	let draft = drafts.get(paneId);
	if (!draft) {
		draft = createHookDraft(projectId);
		drafts.set(paneId, draft);
	}
	return draft;
}

export function resetHookDraft(draft: HookDraft, projectId: string | undefined): void {
	draft.editorGeneration.current++;
	draft.setState(initialDraft(projectId));
}

export function discardHookDraft(paneId: string): void {
	const draft = drafts.get(paneId);
	if (draft) draft.editorGeneration.current++;
	drafts.delete(paneId);
}

export function unsavedHookLabel(paneId: string): string | undefined {
	const state = drafts.get(paneId)?.getState();
	if (state?.editing && (state.busy || hookIsDirty(state.editing, state.buffer))) return `Hook ${state.editing.name}`;
	if (state?.creating && state.form !== EMPTY_FORM) return "New hook";
}
