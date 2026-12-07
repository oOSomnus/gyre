/**
 * Renders an ```openui-lang block from a reply as live OpenUI components
 * (charts, tables, cards, forms). Loaded lazily from Markdown, so OpenUI's
 * code and styles download only when a reply contains a block.
 *
 * Actions: buttons, follow-ups and form submits in the newest reply send a user
 * message (see `sendOpenUIAction`); older replies render but do not act.
 * No data tools are connected, so Query()/Mutation() never run.
 */
import "@openuidev/react-ui/components.css";
import { type ActionEvent, type OpenUIError, type ParseResult, Renderer } from "@openuidev/react-lang";
import { defaultLightTheme, ThemeProvider } from "@openuidev/react-ui";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { Code2, LayoutDashboard } from "lucide-react";
import { Component, type ReactNode, useCallback, useState } from "react";
import { THEMES } from "../lib/themes";
import { sendOpenUIAction } from "../store/actions";
import { useApp } from "../store/app";
import { CodeBlock, CopyButton } from "./Markdown";

const typography = Object.fromEntries(
	Object.entries(defaultLightTheme)
		.filter(([key]) => key.startsWith("fontSize"))
		.map(([key, value]) => [key, `calc(${value} * var(--gyre-font-scale))`]),
);

const openBridgeTheme = {
	...typography,
	fontBody: "var(--ob-ui-font)",
	fontHeading: "var(--ob-ui-font)",
	fontLabel: "var(--ob-ui-font)",
	background: "var(--ob-background)",
	foreground: "var(--ob-background)",
	popoverBackground: "var(--ob-background)",
	elevated: "var(--ob-section)",
	sunk: "var(--ob-section)",
	highlight: "var(--ob-selected)",
	textNeutralPrimary: "var(--text)",
	textNeutralSecondary: "var(--text-dim)",
	textNeutralLink: "var(--info)",
	interactiveAccentDefault: "var(--accent)",
	interactiveAccentHover: "var(--ob-focus)",
	borderDefault: "var(--ob-divider)",
	borderInteractive: "var(--border-strong)",
	borderInteractiveSelected: "var(--ob-focus)",
	radiusM: "var(--ob-radius)",
	radiusL: "var(--ob-radius)",
	defaultChartPalette: ["var(--accent)", "var(--tool)", "var(--think)", "var(--ok)", "var(--warn)"],
};

class RenderBoundary extends Component<{ children: ReactNode; fallback: (error: string) => ReactNode; resetKey: string }, { error: string | null; key: string }> {
	state = { error: null as string | null, key: this.props.resetKey };
	static getDerivedStateFromError(error: unknown) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
	static getDerivedStateFromProps(props: { resetKey: string }, state: { key: string }) {
		// New code (streaming, or an edited block) gets a fresh attempt.
		return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
	}
	render() {
		return this.state.error ? this.props.fallback(this.state.error) : this.props.children;
	}
}

function describe(errors: OpenUIError[]): string | null {
	const real = errors.filter(e => (e as { severity?: string }).severity !== "warning");
	if (!real.length) return null;
	return real
		.slice(0, 3)
		.map(e => e.message)
		.join("\n");
}

export default function OpenUIBlock({ code, chatId, streaming, interactive }: { code: string; chatId?: string; streaming?: boolean; interactive?: boolean }) {
	const theme = useApp(s => s.theme);
	const openBridge = useApp(s => s.layoutMode === "openbridge");
	const [view, setView] = useState<"rendered" | "source">("rendered");
	const [errors, setErrors] = useState<string | null>(null);
	const [empty, setEmpty] = useState(false);
	const [stale, setStale] = useState(false);

	const onAction = useCallback(
		(event: ActionEvent) => {
			if (!chatId) return;
			if (!interactive) {
				setStale(true);
				return;
			}
			void sendOpenUIAction(chatId, event).catch(error => console.warn("OpenUI action failed", error));
		},
		[chatId, interactive],
	);
	const onParseResult = useCallback((result: ParseResult | null) => setEmpty(!result?.root), []);
	const onError = useCallback((list: OpenUIError[]) => setErrors(describe(list)), []);

	// A finished block that produced nothing falls back to its source, like a broken Mermaid diagram.
	// Partial problems (a component dropped for bad props) show as a note under what did render.
	const failed = !streaming && empty;
	const fallback = (message: string | null) => (
		<div>
			{message && (
				<div className="px-3 pt-2 text-[12px] whitespace-pre-wrap" style={{ color: "var(--err)" }}>
					{message}
				</div>
			)}
			<pre className="gy-pre">{code}</pre>
		</div>
	);

	return (
		<div className="gy-code" data-jump-kind="code" data-jump-text={code.slice(0, 20000)} data-openui>
			<div className="gy-code-head">
				<span className="gy-label">openui{failed ? " · could not render" : ""}</span>
				<div className="flex gap-1">
					<button
						type="button"
						className="gy-icon-btn"
						title={view === "rendered" ? "Show source" : "Show rendered"}
						aria-label={view === "rendered" ? "Show source" : "Show rendered"}
						onClick={() => setView(v => (v === "rendered" ? "source" : "rendered"))}
					>
						{view === "rendered" ? <Code2 size={14} /> : <LayoutDashboard size={14} />}
					</button>
					<CopyButton text={code} />
				</div>
			</div>
			{view === "source" ? (
				<CodeBlock code={code} lang="text" />
			) : (
				<>
					<div className="gy-openui p-3" style={failed ? { display: "none" } : undefined} data-interactive={interactive ? "true" : "false"}>
						<ThemeProvider mode={THEMES[theme].scheme === "light" ? "light" : "dark"} lightTheme={openBridge ? openBridgeTheme : typography} cssSelector=".gy-openui">
							<RenderBoundary resetKey={code} fallback={fallback}>
								<Renderer response={code} library={openuiLibrary} isStreaming={!!streaming} onAction={onAction} onParseResult={onParseResult} onError={onError} />
							</RenderBoundary>
						</ThemeProvider>
					</div>
					{failed && fallback(errors)}
					{!failed && !streaming && errors && (
						<div className="px-3 pb-2 text-[11.5px] whitespace-pre-wrap" style={{ color: "var(--muted)" }}>
							Some parts could not be shown: {errors}
						</div>
					)}
					{stale && !interactive && (
						<div className="px-3 pb-2 text-[11px]" style={{ color: "var(--muted)" }}>
							This reply is no longer the newest, so its buttons don't send anything. Ask in the composer instead.
						</div>
					)}
				</>
			)}
		</div>
	);
}
