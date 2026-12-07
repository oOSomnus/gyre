import { create } from "zustand";
import { useApp } from "./app";

interface Request {
	kind: "confirm" | "prompt" | "notice";
	title: string;
	message?: string;
	initial?: string;
	accept: string;
	danger?: boolean;
	returnFocus?: HTMLElement;
	resolve(value: string | null): void;
}

export const useWorkspaceDialog = create<{ request: Request | null }>(() => ({ request: null }));
const notices: string[] = [];

function notice(message: string, returnFocus?: HTMLElement): Request {
	return { kind: "notice", title: "Action failed", message, accept: "Close", returnFocus, resolve: () => {} };
}

function focusToRestore(): HTMLElement | undefined {
	const active = document.activeElement;
	return active instanceof HTMLElement && active !== document.body ? active : undefined;
}

function ask(request: Omit<Request, "returnFocus" | "resolve">): Promise<string | null> {
	if (useWorkspaceDialog.getState().request) return Promise.resolve(null);
	const returnFocus = focusToRestore();
	return new Promise(resolve => useWorkspaceDialog.setState({ request: { ...request, returnFocus, resolve } }));
}

export function finishWorkspaceDialog(value: string | null): void {
	const { request } = useWorkspaceDialog.getState();
	if (!request) return;
	const next = notices.shift();
	useWorkspaceDialog.setState({ request: next === undefined ? null : notice(next, request.returnFocus) });
	request.resolve(value);
}

export async function confirmWorkspaceAction(message: string, accept: string): Promise<boolean> {
	if (useApp.getState().layoutMode === "classic") return window.confirm(message);
	return (await ask({ kind: "confirm", title: accept, message, accept, danger: true })) !== null;
}

export async function promptWorkspace(title: string, accept: string, initial = ""): Promise<string | null> {
	if (useApp.getState().layoutMode === "classic") return window.prompt(title, initial);
	return ask({ kind: "prompt", title, initial, accept });
}

export function showWorkspaceError(message: string): void {
	if (useWorkspaceDialog.getState().request) notices.push(message);
	else if (useApp.getState().layoutMode === "classic") window.alert(message);
	else useWorkspaceDialog.setState({ request: notice(message, focusToRestore()) });
}
