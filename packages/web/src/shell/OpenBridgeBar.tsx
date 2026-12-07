import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Cable, Check, ChevronDown, Command, Menu, Sun } from "lucide-react";
import { useConnectionState } from "../lib/gateway";
import { pendingAttention } from "../lib/notifications";
import { OPENBRIDGE_PALETTES, THEMES } from "../lib/themes";
import { useApp } from "../store/app";
import { useChats } from "../store/chats";
import { NotificationCenter } from "./NotificationCenter";
import { PANE_META } from "./panes";

export function OpenBridgeBar({ navigationOpen, onToggleNavigation }: { navigationOpen: boolean; onToggleNavigation: () => void }) {
	const workspaces = useApp(s => s.workspaces);
	const workspace = useApp(s => s.activeWorkspace());
	const page = useApp(s => s.focusedPane());
	const openPalette = useApp(s => s.openPalette);
	const chats = useChats(s => s.chats);
	const connected = useConnectionState() === "open";
	return (
		<header className="gy-ob-topbar" data-testid="openbridge-topbar">
			<div className="gy-ob-context">
				<button type="button" className="gy-ob-control gy-ob-navigation" aria-label="Application navigation" title="Application navigation" aria-expanded={navigationOpen} onClick={onToggleNavigation} data-jump="workspace-menu">
					<Menu size={22} />
				</button>
				<strong className="gy-ob-brand">Gyre</strong>
				<div className="gy-ob-workspace-name" title={workspace?.name}>
					<span>{workspace?.name ?? "Workspace"}</span>
					{page && <small>{PANE_META[page.kind].title}</small>}
				</div>
			</div>
			<div className="gy-ob-actions">
				<button type="button" className="gy-ob-control gy-ob-command" title="Command palette (Alt+X / Ctrl+K)" aria-label="Command palette" onClick={() => openPalette()} data-jump="palette">
					<Command size={19} />
				</button>
				<NotificationCenter attention={pendingAttention(workspaces, chats)} />
				<div className="gy-ob-connection" role="status" data-connected={connected} title={connected ? "Gateway connected" : "Reconnecting to gateway"}>
					{connected ? <Check size={15} aria-hidden /> : <Cable size={16} aria-hidden />}
					<span>{connected ? "Connected" : "Reconnecting"}</span>
				</div>
				<OpenBridgePaletteMenu />
			</div>
		</header>
	);
}

function OpenBridgePaletteMenu() {
	const theme = useApp(s => s.theme);
	const setTheme = useApp(s => s.setTheme);
	return (
		<Dropdown.Root>
			<Dropdown.Trigger asChild>
				<button type="button" className="gy-ob-control gy-ob-brilliance" aria-label="Display palette" title={`Display palette: ${THEMES[theme].shortLabel}`} data-jump="theme">
					<Sun size={19} /> <span className="gy-ob-action-label">{THEMES[theme].shortLabel}</span> <ChevronDown size={13} className="gy-ob-action-label" />
				</button>
			</Dropdown.Trigger>
			<Dropdown.Portal>
				<Dropdown.Content align="end" sideOffset={2} className="gy-menu gy-ob-brilliance-menu">
					<Dropdown.Label className="gy-ob-menu-title">Display palette</Dropdown.Label>
					<Dropdown.RadioGroup value={theme}>
						{OPENBRIDGE_PALETTES.map(id => (
							<Dropdown.RadioItem key={id} value={id} className="gy-menu-item gy-ob-palette-option" data-testid={`menu-theme-${id}`} onSelect={() => setTheme(id)}>
								<span className="gy-ob-palette-preview" style={{ background: THEMES[id].swatches[1], color: THEMES[id].xterm.foreground }}>Aa</span>
								<span>{THEMES[id].shortLabel}</span>
								<Dropdown.ItemIndicator><Check size={17} /></Dropdown.ItemIndicator>
							</Dropdown.RadioItem>
						))}
					</Dropdown.RadioGroup>
				</Dropdown.Content>
			</Dropdown.Portal>
		</Dropdown.Root>
	);
}
