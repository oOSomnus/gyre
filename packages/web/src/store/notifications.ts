/**
 * The notification center: notifications raised from chat-store transitions, kept in
 * localStorage (newest 200), shown in the top bar's bell. A notification about a pane the
 * user is looking at is not raised; with desktop notifications on, a hidden tab also gets
 * a system notification.
 */
import { create } from "zustand";
import { readBrowserStorage, writeBrowserStorage } from "../lib/browser-storage";
import { detectNotifications, hookTarget, type NotificationDraft, type PendingAttention } from "../lib/notifications";
import { paneTitle } from "../shell/panes";
import { openChatPane, openJobsPane, openOrRevealPane, useApp } from "./app";
import { useChats } from "./chats";

export interface Notification extends NotificationDraft {
	id: string;
	ts: number;
	read: boolean;
}

const STORAGE_KEY = "gyre.notifications";
const SETTINGS_KEY = "gyre.desktopNotifications";
export const MAX_NOTIFICATIONS = 200;

function load(): Notification[] {
	try {
		const list = JSON.parse(readBrowserStorage(STORAGE_KEY) ?? "[]") as Notification[];
		return Array.isArray(list) ? list.slice(0, MAX_NOTIFICATIONS) : [];
	} catch {
		return [];
	}
}

interface NotificationStore {
	items: Notification[];
	open: boolean;
	desktop: boolean;
	push(drafts: NotificationDraft[]): void;
	markAllRead(): void;
	markRead(id: string): void;
	clear(): void;
	setOpen(open: boolean): void;
	setDesktop(on: boolean): void;
}

const save = (items: Notification[]) => {
	writeBrowserStorage(STORAGE_KEY, JSON.stringify(items));
};

export const useNotifications = create<NotificationStore>((set, get) => ({
	items: load(),
	open: false,
	desktop: readBrowserStorage(SETTINGS_KEY) === "1",
	push(drafts) {
		if (!drafts.length) return;
		const known = new Set(get().items.map(n => n.key));
		// Also one per key within this batch.
		const fresh = drafts.filter(d => !known.has(d.key) && !!known.add(d.key)).map(d => ({ ...d, id: crypto.randomUUID(), ts: Date.now(), read: false }));
		if (!fresh.length) return;
		const items = [...fresh.reverse(), ...get().items].slice(0, MAX_NOTIFICATIONS);
		set({ items });
		save(items);
		if (get().desktop) for (const n of fresh) showDesktop(n);
	},
	markAllRead() {
		const items = get().items.map(n => (n.read ? n : { ...n, read: true }));
		set({ items });
		save(items);
	},
	markRead(id) {
		const items = get().items.map(n => (n.id === id ? { ...n, read: true } : n));
		set({ items });
		save(items);
	},
	clear() {
		set({ items: [] });
		save([]);
	},
	setOpen: open => set({ open }),
	setDesktop(on) {
		writeBrowserStorage(SETTINGS_KEY, on ? "1" : "0");
		set({ desktop: on });
	},
}));

export const desktopNotificationsSupported = () => typeof Notification !== "undefined";

function showDesktop(n: Notification): void {
	if (!desktopNotificationsSupported() || Notification.permission !== "granted" || !document.hidden) return;
	try {
		const shown = new Notification(n.title, { body: n.body, tag: n.key });
		shown.onclick = () => {
			window.focus();
			openNotification(n);
		};
	} catch {}
}

/** The pane the user is looking at: focused in the active workspace while the page is visible. */
function watching(chatId: string): boolean {
	if (typeof document !== "undefined" && document.hidden) return false;
	const focused = useApp.getState().focusedPane();
	return !!focused && (focused.id === chatId || focused.chatId === chatId);
}

/** Go to what a notification is about: Hook Studio for a failing hook, else its chat. */
export function openNotification(n: Notification): void {
	useNotifications.getState().markRead(n.id);
	const projectId = useChats.getState().chats[n.chatId]?.info.projectId;
	const project = useApp.getState().projects.find(p => p.id === projectId);
	const hook = hookTarget(n.extensionPath, project?.path);
	if (hook) {
		// A Hook Studio pane keeps its project and open hook in its spec, so only one already
		// showing this hook is reused; any other stays as it is and a new pane opens.
		openOrRevealPane({ kind: "hooks", projectId, section: hook }, p => p.kind === "hooks" && p.projectId === projectId && p.section === hook);
		return;
	}
	if (n.kind === "plan") {
		openChatPane("plan", n.chatId);
		return;
	}
	if (n.kind === "job") {
		openJobsPane();
		return;
	}
	useApp.getState().revealPane(n.chatId);
}

/** Open a live request where it belongs, even if another pane fills the grid. */
export function openPendingAttention({ chatId, kind }: PendingAttention): string | null {
	const chat = useChats.getState().chats[chatId];
	const live = kind === "plan" ? chat?.plan?.phase === "reviewing" : chat?.pendingUi.length;
	if (!live) return null;
	const app = useApp.getState();
	const owner = app.workspaces.find(ws => ws.panes[chatId]?.kind === "chat");
	if (!owner) return null;
	const plan = kind === "plan"
		? app.workspaces.flatMap(ws => Object.values(ws.panes)).find(p => p.kind === "plan" && p.chatId === chatId)
		: undefined;
	const existing = kind === "question" ? chatId : plan?.id;
	const maximized = useApp.getState().maximizedPaneId;
	if (maximized && maximized !== existing) app.toggleMaximize(maximized);
	if (existing) {
		app.revealPane(existing);
		return existing;
	}
	if (app.activeWorkspaceId !== owner.id) app.switchWorkspace(owner.id);
	return app.addPane({ kind: "plan", chatId, projectId: owner.panes[chatId]?.projectId }, { nextTo: chatId, direction: "row" });
}

/** Raise notifications from chat-store changes. Call once at startup. */
export function wireNotifications(): () => void {
	return useChats.subscribe((state, prev) => {
		const drafts = detectNotifications(prev.chats, state.chats, chatId => paneTitle({ id: chatId, kind: "chat" })).filter(
			d => !(watching(d.chatId) && (d.kind === "done" || d.kind === "needs-you" || d.kind === "plan")),
		);
		useNotifications.getState().push(drafts);
	});
}
