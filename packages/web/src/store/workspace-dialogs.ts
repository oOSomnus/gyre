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

function ask(request: Omit<Request, "returnFocus" | "resolve">): Promise<string | null> {
	if (useWorkspaceDialog.getState().request) return Promise.resolve(null);
	const active = document.activeElement;
	const returnFocus = active instanceof HTMLElement && active !== document.body ? active : undefined;
	return new Promise(resolve => useWorkspaceDialog.setState({ request: { ...request, returnFocus, resolve } }));
}

export function finishWorkspaceDialog(value: string | null): void {
	const { request } = useWorkspaceDialog.getState();
	if (!request) return;
	useWorkspaceDialog.setState({ request: null });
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
	if (useApp.getState().layoutMode === "classic") window.alert(message);
	else void ask({ kind: "notice", title: "Action failed", message, accept: "Close" });
}
