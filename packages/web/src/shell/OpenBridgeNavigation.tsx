import * as Dropdown from "@radix-ui/react-dropdown-menu";
import type { PaneKind } from "@gyre/protocol";
import { Command, Ellipsis, Folder, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { paneStatus } from "../lib/status";
import { focusedChatId, openChatPane, useApp } from "../store/app";
import { useChats } from "../store/chats";
import { confirmWorkspaceAction } from "../store/workspace-dialogs";
import { PANE_META } from "./panes";
import { OmpSetupChip } from "./TopBar";

const GROUPS: { title: string; pages: PaneKind[] }[] = [
	{ title: "Conversations", pages: ["chat", "sessions", "plan", "review"] },
	{ title: "Project", pages: ["file", "git", "terminal", "browser"] },
	{ title: "Activity", pages: ["tasks", "subagents", "jobs", "objectives", "events", "graph"] },
];

export function OpenBridgeNavigation({ onNavigate }: { onNavigate: () => void }) {
	const app = useApp();
	const workspace = app.activeWorkspace();
	const current = app.focusedPane();
	const chats = useChats(s => s.chats);
	const [renameId, setRenameId] = useState<string | null>(null);
	const workspaceId = workspace?.id;
	useEffect(() => {
		setRenameId(id => id === workspaceId ? id : null);
	}, [workspaceId]);
	const workspacePanes = Object.values(workspace?.panes ?? {});
	const chatId = focusedChatId() ?? workspacePanes.find(pane => pane.kind === "chat")?.id;
	const projectId = current?.projectId ?? app.projects[0]?.id;

	function pageLink(kind: PaneKind) {
		const { icon: Icon, title, needsProject, chatBound } = PANE_META[kind];
		const existing = workspacePanes.find(pane => pane.kind === kind && (!chatBound || pane.chatId === chatId));
		const disabled = !existing && (chatBound ? !chatId : needsProject && !projectId);
		return (
			<button key={kind} type="button" className="gy-ob-nav-item" aria-current={current?.kind === kind ? "page" : undefined} disabled={disabled} onClick={() => {
				if (existing) app.focusPane(existing.id);
				else if (chatBound && chatId) openChatPane(kind, chatId);
				else app.addPane({ kind, ...(needsProject ? { projectId } : {}) });
				onNavigate();
			}}><Icon size={19} aria-hidden /><span>{title}</span></button>
		);
	}

	return (
		<div className="gy-ob-nav-content">
			<nav aria-label="Workspaces" className="gy-ob-nav-workspaces">
				<div className="gy-ob-nav-heading">
					<h2>Workspaces</h2>
					<button type="button" className="gy-ob-control" title="New workspace" aria-label="New workspace" data-jump="new-workspace" onClick={() => {
						app.createWorkspace(`Space ${app.workspaces.length + 1}`);
						onNavigate();
					}}><Plus size={18} /></button>
				</div>
				{app.workspaces.map(ws => {
					const waiting = Object.values(ws.panes).filter(pane => pane.kind === "chat" && paneStatus(pane, chats) === "waiting").length;
					return (
						<button type="button" key={ws.id} className="gy-ob-nav-item" aria-current={ws.id === workspace?.id ? "true" : undefined} onClick={() => {
							if (ws.id !== workspace?.id) app.switchWorkspace(ws.id);
							setRenameId(null);
							onNavigate();
						}}>
							<Folder size={18} aria-hidden /><span>{ws.name}</span>
							{waiting > 0 && <span className="gy-ob-count" aria-label={`${waiting} waiting`}>{waiting}</span>}
						</button>
					);
				})}
				{workspace && (renameId === workspace.id ? (
					<form key={renameId} className="gy-ob-rename" onSubmit={event => {
						event.preventDefault();
						const name = String(new FormData(event.currentTarget).get("workspaceName") ?? "").trim();
						if (name && useApp.getState().activeWorkspaceId === renameId) app.renameWorkspace(renameId, name);
						setRenameId(null);
					}}>
						<input className="gy-input" aria-label="Workspace name" name="workspaceName" defaultValue={workspace.name} autoFocus />
						<button type="submit" className="gy-btn primary">Save</button>
						<button type="button" className="gy-ob-control" aria-label="Cancel rename" onClick={() => setRenameId(null)}><X size={16} /></button>
					</form>
				) : (
					<Dropdown.Root>
						<Dropdown.Trigger asChild>
							<button type="button" className="gy-ob-nav-item" aria-label="Workspace actions"><Ellipsis size={18} aria-hidden /><span>Manage workspace</span></button>
						</Dropdown.Trigger>
						<Dropdown.Portal>
							<Dropdown.Content align="start" sideOffset={2} className="gy-menu">
								<Dropdown.Item className="gy-menu-item" onSelect={() => setRenameId(workspace.id)}><Pencil size={16} /> Rename workspace</Dropdown.Item>
								<Dropdown.Item className="gy-menu-item" onSelect={async () => {
									if (await confirmWorkspaceAction(`Delete ${workspace.name} and close its views?`, "Delete workspace")) app.deleteWorkspace(workspace.id);
								}}><Trash2 size={16} /> Delete workspace</Dropdown.Item>
							</Dropdown.Content>
						</Dropdown.Portal>
					</Dropdown.Root>
				))}
			</nav>
			<nav aria-label="Application pages" className="gy-ob-nav-pages">
				{GROUPS.map(({ title, pages }) => (
					<section key={title} className="gy-ob-nav-group"><h2>{title}</h2>{pages.map(pageLink)}</section>
				))}
			</nav>
			<nav aria-label="Administration" className="gy-ob-nav-footer">
				<button type="button" className="gy-ob-nav-item gy-ob-nav-command" onClick={() => { onNavigate(); app.openPalette(); }}><Command size={19} /> <span>Command palette</span></button>
				{(["studio", "hooks", "settings"] as const).map(pageLink)}
				<OmpSetupChip onOpenSettings={onNavigate} />
			</nav>
		</div>
	);
}
