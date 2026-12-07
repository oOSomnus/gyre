import * as Dialog from "@radix-ui/react-dialog";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import type { PaneSpec, Workspace } from "@gyre/protocol";
import { Columns2, FolderPlus, Plus, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { resolveOpenBridgeViews } from "../lib/openbridge-views";
import { paneStatus } from "../lib/status";
import { closePaneAndResources } from "../store/actions";
import { useApp } from "../store/app";
import { useChats } from "../store/chats";
import { OpenBridgeBar } from "./OpenBridgeBar";
import { OpenBridgeNavigation } from "./OpenBridgeNavigation";
import { OmpSetupGuide } from "./OmpSetup";
import { PaneContent, PaneMenu, PaneStatusLabel } from "./PaneGrid";
import { PANE_META, paneTitle } from "./panes";
import { NewPaneMenu } from "./TopBar";

const NAV_WIDE = "(min-width: 1200px)";
function watchWideNavigation(onChange: () => void) {
	const query = matchMedia(NAV_WIDE);
	query.addEventListener("change", onChange);
	return () => query.removeEventListener("change", onChange);
}
const isWideNavigation = () => matchMedia(NAV_WIDE).matches;

export function OpenBridgeWorkspace({ notice }: { notice?: ReactNode }) {
	const workspace = useApp(s => s.activeWorkspace());
	const wide = useSyncExternalStore(watchWideNavigation, isWideNavigation, () => false);
	const [desktopNavigation, setDesktopNavigation] = useState(true);
	const [overlayNavigation, setOverlayNavigation] = useState(false);
	const navigationOpen = wide ? desktopNavigation : overlayNavigation;

	return (
		<div className="gy-ob-app">
			<OpenBridgeBar navigationOpen={navigationOpen} onToggleNavigation={() => {
				if (wide) setDesktopNavigation(open => !open);
				else setOverlayNavigation(open => !open);
			}} />
			{notice}
			<div className="gy-ob-application-body">
				{wide && desktopNavigation && <aside className="gy-ob-sidebar"><OpenBridgeNavigation onNavigate={() => {}} /></aside>}
				{!wide && (
					<Dialog.Root open={overlayNavigation} onOpenChange={setOverlayNavigation}>
						<Dialog.Portal>
							<Dialog.Overlay className="gy-ob-drawer-overlay" />
							<Dialog.Content className="gy-ob-drawer" aria-describedby={undefined} onCloseAutoFocus={event => {
								event.preventDefault();
								document.querySelector<HTMLElement>(".gy-ob-navigation")?.focus();
							}}>
								<div className="gy-ob-drawer-head">
									<Dialog.Title>Application navigation</Dialog.Title>
									<Dialog.Close className="gy-ob-control" aria-label="Close navigation"><X size={21} /></Dialog.Close>
								</div>
								<OpenBridgeNavigation onNavigate={() => setOverlayNavigation(false)} />
							</Dialog.Content>
						</Dialog.Portal>
					</Dialog.Root>
				)}
				<main className="gy-ob-main" aria-label="Workspace">
					{workspace && <OpenBridgePages workspace={workspace} />}
				</main>
			</div>
		</div>
	);
}

function OpenBridgePages({ workspace }: { workspace: Workspace }) {
	const panes = Object.values(workspace.panes);
	const stored = useApp(s => s.openBridgeViews[workspace.id]);
	const focusPane = useApp(s => s.focusPane);
	const maximized = useApp(s => s.maximizedPaneId);
	const view = resolveOpenBridgeViews(workspace, stored);
	const chats = useChats(s => s.chats);
	const surface = useRef<HTMLDivElement>(null);
	const tabList = useRef<HTMLDivElement>(null);
	const activeTab = useRef<HTMLButtonElement>(null);
	const [splitFits, setSplitFits] = useState(false);
	useEffect(() => {
		const element = surface.current;
		if (!element) return;
		const resize = new ResizeObserver(([entry]) => setSplitFits((entry?.contentRect.width ?? 0) >= 860));
		resize.observe(element);
		return () => resize.disconnect();
	}, []);
	useEffect(() => {
		const tab = activeTab.current;
		const list = tabList.current;
		if (!tab || !list) return;
		const reveal = () => tab.scrollIntoView({ block: "nearest", inline: "nearest" });
		reveal();
		const resize = new ResizeObserver(reveal);
		resize.observe(tab);
		resize.observe(list);
		return () => resize.disconnect();
	}, [view.focused]);
	const split = splitFits && Boolean(view.secondary) && maximized !== view.focused;
	const visible = split ? [view.primary, view.secondary] : [view.focused];

	function switchTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
		const last = panes.length - 1;
		const nextIndex = {
			ArrowLeft: index === 0 ? last : index - 1,
			ArrowRight: index === last ? 0 : index + 1,
			Home: 0,
			End: last,
		}[event.key];
		const next = nextIndex === undefined ? undefined : panes[nextIndex];
		if (!next) return;
		event.preventDefault();
		focusPane(next.id);
		document.getElementById(`ob-tab-${next.id}`)?.focus();
	}

	return (
		<>
			<div className="gy-ob-tab-bar">
				<div ref={tabList} role="tablist" aria-label="Open views" className="gy-ob-tabs">
					{panes.map((pane, index) => {
						const Icon = PANE_META[pane.kind].icon;
						const title = paneTitle(pane);
						const selected = pane.id === view.focused;
						const status = paneStatus(pane, chats);
						return (
							<button key={pane.id} ref={selected ? activeTab : undefined} id={`ob-tab-${pane.id}`} type="button" role="tab" title={title} aria-selected={selected} aria-controls={`ob-view-${pane.id}`} tabIndex={selected ? 0 : -1} onClick={() => focusPane(pane.id)} onKeyDown={event => switchTab(event, index)}>
								<Icon size={18} aria-hidden /><span className="gy-ob-tab-label">{title}</span>
								{(status === "waiting" || status === "error") && <PaneStatusLabel status={status} />}
							</button>
						);
					})}
				</div>
				<div className="gy-ob-tab-actions">
					<NewPaneMenu><button type="button" className="gy-ob-control" title="New view" aria-label="New view" data-jump="new-pane"><Plus size={21} /></button></NewPaneMenu>
					{panes.length > 1 && <SplitMenu panes={panes} secondary={view.secondary} />}
				</div>
			</div>
			<div className="gy-ob-view-surface" ref={surface} data-split={split}>
				{panes.length === 0 && <EmptyWorkspace />}
				{panes.map(pane => visible.includes(pane.id)
					? <ViewPanel key={pane.id} pane={pane} focused={pane.id === view.focused} secondary={split && pane.id === view.secondary} status={paneStatus(pane, chats)} />
					: <div key={pane.id} role="tabpanel" id={`ob-view-${pane.id}`} aria-labelledby={`ob-tab-${pane.id}`} hidden />)}
			</div>
		</>
	);
}

function SplitMenu({ panes, secondary }: { panes: PaneSpec[]; secondary?: string }) {
	const openAlongside = useApp(s => s.openAlongside);
	return (
		<Dropdown.Root>
			<Dropdown.Trigger asChild>
				<button type="button" className="gy-ob-control" aria-label="Open alongside" title="Open alongside" data-selected={Boolean(secondary)}><Columns2 size={19} /></button>
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Content className="gy-menu" align="end" sideOffset={2}>
					<Dropdown.Label className="gy-ob-menu-title">Open alongside</Dropdown.Label>
					{panes.map(pane => <Dropdown.Item key={pane.id} className="gy-menu-item" data-view-target={pane.id} onSelect={() => openAlongside(pane.id)}>{pane.id === secondary ? `Unpin ${paneTitle(pane)}` : paneTitle(pane)}</Dropdown.Item>)}
				</Dropdown.Content>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}

function ViewPanel({ pane, focused, secondary, status }: { pane: PaneSpec; focused: boolean; secondary: boolean; status: ReturnType<typeof paneStatus> }) {
	const project = useApp(s => s.projects.find(item => item.id === pane.projectId));
	const planTitle = useChats(s => pane.kind === "plan" && pane.chatId ? s.chats[pane.chatId]?.plan?.title : undefined);
	const focusPane = useApp(s => s.focusPane);
	const { icon: Icon, title } = PANE_META[pane.kind];
	const name = planTitle || paneTitle(pane);
	const Heading = secondary ? "h2" : "h1";
	return (
		<section role="tabpanel" id={`ob-view-${pane.id}`} aria-labelledby={`ob-tab-${pane.id}`} tabIndex={0} className="gy-ob-view" data-pane={pane.id} data-kind={pane.kind} data-focused={focused} data-secondary={secondary} onMouseDownCapture={() => focusPane(pane.id)} onFocusCapture={() => focusPane(pane.id)}>
			<header className="gy-ob-view-header">
				<Icon size={23} aria-hidden />
				<div className="gy-ob-view-heading">
					<Heading title={name}>{name}</Heading>
					{(project || name !== title) && <span>{[name !== title && title, project?.name].filter(Boolean).join(" / ")}</span>}
				</div>
				<PaneStatusLabel status={status} />
				<PaneMenu pane={pane} floating={false} />
				<button type="button" className="gy-ob-control" aria-label="Close view" title="Close view" data-jump="close" onClick={() => closePaneAndResources(pane)}><X size={19} /></button>
			</header>
			<div className="gy-ob-view-content"><PaneContent pane={pane} focused={focused} /></div>
		</section>
	);
}

function EmptyWorkspace() {
	const { projects, addPane, setAddProjectOpen } = useApp();
	return (
		<div className="gy-ob-empty">
			<FolderPlus size={32} aria-hidden />
			<h1>{projects.length ? "Open a view" : "Add a project"}</h1>
			<p>{projects.length ? "Choose a page from application navigation or start a new chat." : "Select a project folder to start using Gyre."}</p>
			{projects.length ? (
				<div className="gy-ob-empty-actions">{projects.map(project => (
					<button key={project.id} type="button" className="gy-btn primary" onClick={() => addPane({ kind: "chat", projectId: project.id })}>New chat in {project.name}</button>
				))}</div>
			) : <button type="button" className="gy-btn primary" onClick={() => setAddProjectOpen(true)}>Add project</button>}
			<OmpSetupGuide />
		</div>
	);
}
