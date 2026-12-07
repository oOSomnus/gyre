/**
 * End-to-end smoke test: drives the real UI in Chromium against a running
 * gateway (which drives a real omp). No model calls are made unless
 * E2E_LIVE=1, which adds one real model turn at the end.
 *
 *   GYRE_URL=http://127.0.0.1:7399 GYRE_TOKEN=e2e \
 *   E2E_OUT=/tmp/shots bun run.ts
 *
 * Uses fixtures/demo-project by default (override with E2E_PROJECT). Its
 * `.omp/extensions/gyre-e2e.ts` registers `/pick-color` (select) and
 * `/confirm-demo` (confirm) so real omp dialogs can be exercised.
 * Start the gateway with GYRE_OMP_ARGS=--no-session and a fresh
 * GYRE_DATA_DIR so the run starts from the welcome screen.
 */
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";

const url = process.env.GYRE_URL ?? "http://127.0.0.1:7399";
const token = process.env.GYRE_TOKEN ?? "e2e";
const project = process.env.E2E_PROJECT ?? join(import.meta.dir, "fixtures/demo-project");
const out = process.env.E2E_OUT ?? "e2e-out";
mkdirSync(out, { recursive: true });

const executablePath =
	process.env.CHROMIUM_PATH;

const results: Array<{ step: string; ok: boolean; detail?: string }> = [];
async function step(name: string, fn: () => Promise<void>) {
	try {
		await fn();
		results.push({ step: name, ok: true });
		console.log(`✓ ${name}`);
	} catch (error) {
		await page.screenshot({ path: join(out, `fail-${results.length}.png`) }).catch(() => undefined);
		results.push({ step: name, ok: false, detail: String((error as Error).message).split("\n")[0] });
		console.log(`✗ ${name}: ${String((error as Error).message).split("\n")[0]}`);
	}
}
const shot = (page: Page, name: string) => page.screenshot({ path: join(out, `${name}.png`) });

const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors: string[] = [];
page.on("console", msg => msg.type() === "error" && consoleErrors.push(msg.text()));
page.on("pageerror", err => consoleErrors.push(String(err)));

await step("loads and authenticates", async () => {
	await page.goto(`${url}/#token=${token}`);
	await page.getByText("Gyre", { exact: true }).first().waitFor({ timeout: 15_000 });
	if (await page.locator("html").getAttribute("data-layout") !== "classic") throw new Error("Classic is not the default layout");
});

await step("adds a project via the welcome dialog", async () => {
	const pathInput = page.getByPlaceholder("~/workspace/my-app");
	if (await pathInput.isVisible({ timeout: 3000 }).catch(() => false)) {
		await shot(page, "01-welcome");
		await pathInput.fill(project);
		await page.getByTestId("add-project-submit").click();
	}
	await page.locator("[data-composer]").first().waitFor({ timeout: 15_000 });
});

await step("chat becomes ready (omp started)", async () => {
	await page.locator("[data-composer]:not([disabled])").first().waitFor({ timeout: 60_000 });
	await page.getByText("What are we building?").waitFor({ timeout: 30_000 });
	await shot(page, "02-chat-ready");
});

await step("/clear and /new run in Gyre, not as a prompt", async () => {
	const composer = page.locator("[data-composer]").first();
	await composer.click();
	await composer.fill("/cle");
	await page.locator("button", { hasText: "/clear" }).filter({ hasText: "gyre" }).first().waitFor({ timeout: 10_000 });
	await composer.fill("/clear");
	await composer.press("Enter");
	await page.getByText("Context cleared.").first().waitFor({ timeout: 15_000 });
	if ((await composer.inputValue()) !== "") throw new Error("composer not emptied");
	const leaked = await page.locator(".gy-card", { hasText: "/clear" }).count();
	if (leaked > 0) throw new Error("/clear was sent to the model as a prompt");
	await composer.fill("/new");
	await composer.press("Enter");
	await page.waitForFunction(() => (document.querySelector("[data-composer]") as HTMLTextAreaElement | null)?.value === "", null, { timeout: 5_000 });
	await page.locator("[data-composer]:not([disabled])").first().waitFor({ timeout: 30_000 });
	if ((await page.locator(".gy-card", { hasText: "/new" }).count()) > 0) throw new Error("/new was sent as a prompt");
	await shot(page, "02b-clear");
});

await step("slash autocomplete lists omp commands", async () => {
	const composer = page.locator("[data-composer]").first();
	await composer.click();
	await composer.fill("/");
	await page.locator("button", { hasText: "/session" }).first().waitFor({ timeout: 10_000 });
	await composer.fill("/pick");
	await page.getByText("/pick-color").first().waitFor({ timeout: 10_000 });
	await shot(page, "03-slash");
	await composer.fill("/openui");
	await page.getByRole("button", { name: /\/openui.*Request an OpenUI visualization/ }).click();
	if (await composer.inputValue() !== "/openui ") throw new Error("/openui autocomplete did not leave room for a prompt");
	await composer.fill("");
});

await step("the latest transcript card opens as thinking, tool output and text stream", async () => {
	const chatId = await page.locator("[data-composer]").first().getAttribute("data-composer");
	const scroller = page.locator(".gy-chat-scroll").first();
	const previous = await page.evaluate(id => {
		const store = (window as unknown as { __gyre: Mc }).__gyre.useChats.getState();
		const { items, frames, toolExec } = store.chats[id!];
		const history = Array.from({ length: 40 }, (_, i) => ({
			kind: "message", key: `history-${i}`, message: { role: "user", content: `Earlier prompt ${i}` },
		}));
		store.patch(id, { items: [...history, { kind: "message", key: "current-prompt", message: { role: "user", content: "Latest prompt" } }] });
		return { items, frames, toolExec };
	}, chatId);
	const apply = (frame: Record<string, unknown>) => page.evaluate(([id, data]) => {
		(window as unknown as { __gyre: Mc }).__gyre.useChats.getState().apply(id, data);
	}, [chatId, frame] as const);
	const assistant = (type: string, content: unknown[]) => apply({ type, messageId: "stream-test", message: { role: "assistant", content } });
	const user = scroller.locator(".gy-card.user").last();
	const thinking = scroller.locator(".gy-card.thinking");
	const shell = scroller.locator(".gy-card.tool.shell");
	const reply = scroller.locator(".gy-card.assistant");
	const thought = { type: "thinking", thinking: "The agent is thinking." };
	const call = { type: "toolCall", id: "stream-shell", name: "bash", arguments: { command: "printf example" } };
	try {
		await assistant("message_start", []);
		await scroller.getByText("Waiting for the model…").waitFor();
		await user.locator(".gy-card-body").waitFor();
		await assistant("message_update", [thought]);
		await thinking.locator(".gy-card-body").waitFor();
		await user.locator(".gy-card-body").waitFor({ state: "hidden" });
		await assistant("message_update", [thought, call]);
		await apply({ type: "tool_execution_update", toolCallId: call.id, partialResult: { content: [{ type: "text", text: "Partial shell output" }] } });
		await shell.getByText("Partial shell output").waitFor();
		const archivedThinking = thinking.getByRole("button", { name: /Thinking/, expanded: false });
		await archivedThinking.press("Enter");
		await thinking.locator(".gy-card-body").waitFor();
		await shell.getByText("Partial shell output").waitFor();
		await assistant("message_update", [thought, call, { type: "text", text: "Streaming reply" }]);
		await reply.locator(".gy-card-body").getByText("Streaming reply").waitFor();
		await thinking.locator(".gy-card-body").waitFor({ state: "hidden" });
		await shell.locator(".gy-card-body").waitFor({ state: "hidden" });
		if (await reply.locator("button.gy-card-label").count()) throw new Error("The latest reply can be collapsed");
		const bottomGap = await scroller.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
		if (bottomGap > 10) throw new Error("The transcript stopped following new cards");
		await scroller.evaluate(el => { el.scrollTop = 0; });
		const jumpToLatest = scroller.getByRole("button", { name: "Latest", exact: true });
		await jumpToLatest.waitFor();
		await assistant("message_end", [thought, call, { type: "text", text: "Finished reply" }]);
		await reply.locator(".gy-card-body").getByText("Finished reply").waitFor();
		if (await scroller.evaluate(el => el.scrollTop) > 10) throw new Error("Streaming interrupted scrollback");
		await jumpToLatest.click();
		await shot(page, "03b-latest-transcript-card");
	} finally {
		await page.evaluate(([id, state]) => (window as unknown as { __gyre: Mc }).__gyre.useChats.getState().patch(id, state), [chatId, previous] as const);
	}
});

await step("builtin slash command renders command output", async () => {
	const composer = page.locator("[data-composer]").first();
	await composer.fill("/session");
	await composer.press("Enter");
	await page.getByText("command output").first().waitFor({ timeout: 15_000 });
	await shot(page, "04-command-output");
});

await step("select dialog answered with Alt+2", async () => {
	const composer = page.locator("[data-composer]").first();
	await composer.fill("/pick-color");
	await composer.press("Enter");
	await page.getByText("Pick a color", { exact: true }).waitFor({ timeout: 15_000 });
	await shot(page, "05-select-dialog");
	await page.keyboard.press("Alt+2");
	await page.getByText("picked=Green").waitFor({ timeout: 10_000 });
});

await step("confirm dialog answered by click", async () => {
	const composer = page.locator("[data-composer]").first();
	await composer.fill("/confirm-demo");
	await composer.press("Enter");
	await page.getByText("Ship it to production?").waitFor({ timeout: 15_000 });
	await page.locator("[data-dialog-id] button", { hasText: "Yes" }).click();
	await page.getByText("confirmed=true").waitFor({ timeout: 10_000 });
	await shot(page, "06-dialogs-answered");
});

await step("command palette opens with omp commands", async () => {
	await page.keyboard.press("Control+k");
	await page.getByPlaceholder(/Type a command/).waitFor({ timeout: 5000 });
	await page.getByText(/omp commands \(\d+\)/).waitFor({ timeout: 5000 });
	await shot(page, "07-palette");
	await page.getByPlaceholder(/Type a command/).fill("/openui");
	await page.getByRole("option", { name: /\/openui.*Request an OpenUI visualization/ }).click();
	const composer = page.locator("[data-composer]").first();
	await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("[data-composer]")?.value === "/openui ");
	await composer.fill("");
});

await step("model picker lists models from omp", async () => {
	await page.locator("[data-composer]").first().click();
	await page.keyboard.press("Control+m");
	await page.getByPlaceholder(/Search models/).waitFor({ timeout: 5000 });
	await page.locator("[cmdk-item]").first().waitFor({ timeout: 30_000 });
	await shot(page, "08-model-picker");
	await page.keyboard.press("Escape");
});

await step("terminal pane runs a shell", async () => {
	await page.keyboard.press("Control+k");
	await page.getByPlaceholder(/Type a command/).fill("New terminal");
	await page.keyboard.press("Enter");
	await page.locator(".xterm").first().waitFor({ timeout: 10_000 });
	await page.waitForTimeout(1500);
	await page.locator(".xterm").first().click();
	await page.keyboard.type("echo gyre-$((40+2))\n");
	await page.getByText("gyre-42").first().waitFor({ timeout: 10_000 });
	await shot(page, "09-terminal");
});

async function chooseLayout(layout: "Classic" | "OpenBridge") {
	await page.keyboard.press("Control+k");
	await page.getByPlaceholder(/Type a command/).fill(`Layout: ${layout}`);
	await page.keyboard.press("Enter");
	await page.waitForFunction(value => document.documentElement.dataset.layout === value, layout.toLowerCase());
}

await step("OpenBridge splits pages and keeps the live draft, shell, and Classic tile geometry", async () => {
	const composer = page.locator("[data-composer]").first();
	const terminal = page.locator(".xterm").first();
	const chatId = await composer.getAttribute("data-composer");
	const grid = () => page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().activeWorkspace().layout);
	const savedGrid = await grid();
	await composer.fill("Unsent draft survives layout changes");
	await terminal.click();
	await page.keyboard.type("export GYRE_LAYOUT_TEST=alive\n");
	try {
		await chooseLayout("OpenBridge");
		await page.getByTestId("openbridge-topbar").waitFor();
		await page.getByRole("navigation", { name: "Application pages" }).waitFor();
		await page.getByRole("button", { name: "Open alongside" }).click();
		await page.locator(`[role="menuitem"][data-view-target="${chatId}"]`).click();
		await page.locator('.gy-ob-view-surface[data-split="true"]').waitFor();
		if (await composer.inputValue() !== "Unsent draft survives layout changes") throw new Error("layout switch lost the draft");
		await terminal.click();
		await page.keyboard.type("echo layout-$GYRE_LAYOUT_TEST\n");
		await page.getByText("layout-alive", { exact: true }).first().waitFor({ timeout: 5000 });
		await shot(page, "openbridge-chat-terminal");
		await page.setViewportSize({ width: 750, height: 900 });
		await page.locator('.gy-ob-view-surface[data-split="false"]').waitFor();
		await page.locator(`#ob-tab-${chatId}`).click();
		if (await composer.inputValue() !== "Unsent draft survives layout changes") throw new Error("tab switch lost the draft");
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.locator('.gy-ob-view-surface[data-split="true"]').waitFor();
		if (JSON.stringify(await grid()) !== JSON.stringify(savedGrid)) throw new Error("OpenBridge rewrote the Classic grid");
	} finally {
		await page.setViewportSize({ width: 1440, height: 900 });
		await chooseLayout("Classic");
		if (await composer.inputValue() !== "Unsent draft survives layout changes") throw new Error("switching back lost the draft");
		await composer.fill("");
	}
});

await step("file pane shows project files in Monaco", async () => {
	await page.keyboard.press("Control+k");
	await page.getByPlaceholder(/Type a command/).fill("Files");
	await page.keyboard.press("Enter");
	const pane = page.locator('[data-pane][data-kind="file"]').last();
	await pane.getByRole("button", { name: "src", exact: true }).click();
	await pane.getByRole("button", { name: "app.ts", exact: true }).click();
	await page.locator(".monaco-editor").first().waitFor({ timeout: 15_000 });
	await page.getByText("export function add").first().waitFor({ timeout: 10_000 });
	await shot(page, "10-files");
});

await step("jump marks label actionable elements", async () => {
	await page.keyboard.press("Alt+j");
	await page.locator(".gy-mark").first().waitFor({ timeout: 5000 });
	const count = await page.locator(".gy-mark").count();
	if (count < 5) throw new Error(`only ${count} marks`);
	await shot(page, "11-jump-marks");
	await page.keyboard.press("Escape");
});

const THEME_IDS = [
	"graphite", "carbon", "riso", "blacklight", "greenbar", "phosphor", "dune", "dusk",
	"openbridge-bright", "openbridge-dusk", "openbridge-day", "openbridge-night",
] as const;
const LABELS: Record<(typeof THEME_IDS)[number], string> = {
	graphite: "Graphite",
	carbon: "Carbon",
	riso: "Riso",
	blacklight: "Blacklight",
	greenbar: "Greenbar",
	phosphor: "Phosphor",
	dune: "Dune",
	dusk: "Dusk",
	"openbridge-bright": "OpenBridge Bright",
	"openbridge-dusk": "OpenBridge Dusk",
	"openbridge-day": "OpenBridge Day",
	"openbridge-night": "OpenBridge Night",
};

await step("each theme applies (palette)", async () => {
	if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== "graphite") throw new Error("default theme is not graphite");
	for (const id of THEME_IDS) {
		await page.keyboard.press("Control+k");
		await page.getByPlaceholder(/Type a command/).fill(`Theme: ${LABELS[id]}`);
		await page.keyboard.press("Enter");
		await page.waitForFunction(t => document.documentElement.dataset.theme === t, id, { timeout: 3000 });
		await page.locator("header canvas").first().waitFor({ timeout: 3000 });
		await page.waitForTimeout(400);
		await shot(page, `12-theme-${id}`);
	}
});

await step("theme persists across reload", async () => {
	for (const id of ["riso", "openbridge-night"] as const) {
		await page.keyboard.press("Control+k");
		await page.getByPlaceholder(/Type a command/).fill(`Theme: ${LABELS[id]}`);
		await page.keyboard.press("Enter");
		await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, id, { timeout: 3000 });
		await page.reload();
		await page.locator("[data-composer]").first().waitFor({ timeout: 30_000 });
		await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, id, { timeout: 3000 });
	}
	await page.keyboard.press("Control+k");
	await page.getByPlaceholder(/Type a command/).fill("Theme: Graphite");
	await page.keyboard.press("Enter");
	await page.waitForFunction(() => document.documentElement.dataset.theme === "graphite");
});

// ---------------------------------------------------------------- v0.2 features

type Mc = { useApp: { getState(): any }; useChats: { getState(): any } };

await step("OpenBridge is selectable from the workspace menu and narrow Settings pane", async () => {
	const menu = page.locator('[data-jump="workspace-menu"]');
	let settingsId: string | undefined;
	try {
		await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().setTheme("graphite"));
		await menu.press("Enter");
		await page.getByTestId("menu-theme-openbridge-night").waitFor();
		await page.keyboard.press("End");
		await page.getByTestId("menu-theme-openbridge-night").and(page.locator(":focus")).waitFor({ timeout: 3000 });
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.documentElement.dataset.theme === "openbridge-night", null, { timeout: 3000 });

		await page.setViewportSize({ width: 390, height: 844 });
		settingsId = await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().addPane({ kind: "settings", section: "general" }));
		const day = page.getByTestId("theme-openbridge-day");
		await day.click();
		await page.waitForFunction(() => document.documentElement.dataset.theme === "openbridge-day", null, { timeout: 3000 });
		if ((await day.getAttribute("aria-pressed")) !== "true") throw new Error("OpenBridge Day was not marked as selected");
		await shot(page, "12-theme-openbridge-settings-mobile");
	} finally {
		await page.keyboard.press("Escape");
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.evaluate(id => {
			const app = (window as unknown as { __gyre: Mc }).__gyre.useApp.getState();
			if (id) app.closePane(id);
			app.setTheme("graphite");
		}, settingsId);
	}
});

const chatIdOf = () =>
	page.evaluate(() => {
		const mc = (window as unknown as { __gyre: Mc }).__gyre;
		const ws = mc.useApp.getState().activeWorkspace();
		return Object.values(ws.panes as Record<string, { id: string; kind: string }>).find(p => p.kind === "chat")?.id ?? "";
	});

await step("gyroscope reflects agent state", async () => {
	const gyro = page.locator("header .gy-gyro").first();
	const stateIs = (want: string) => page.waitForFunction(w => document.querySelector("header .gy-gyro")?.getAttribute("data-state") === w, want, { timeout: 5000 });
	await stateIs("idle");
	const chatId = await chatIdOf();
	await page.evaluate(id => (window as unknown as { __gyre: Mc }).__gyre.useChats.getState().patch(id, { busy: true }), chatId);
	await stateIs("working");
	await page.evaluate(
		id => (window as unknown as { __gyre: Mc }).__gyre.useChats.getState().apply(id, { type: "extension_ui_request", id: "fake-gyro", method: "confirm", title: "Gyro test?", message: "" }),
		chatId,
	);
	await stateIs("needs");
	await page.waitForTimeout(900);
	await gyro.screenshot({ path: join(out, "12-gyro-needs.png") });
	await page.evaluate(id => (window as unknown as { __gyre: Mc }).__gyre.useChats.getState().patch(id, { busy: false, pendingUi: [] }), chatId);
	await stateIs("idle");
});

await step("plan mode toggles from the chat strip (Gyre omp extension)", async () => {
	const chat = page.locator('[data-pane][data-kind="chat"]').first();
	await chat.locator('[data-jump="plan-mode"]').click();
	await page.getByText("Plan mode · planning").first().waitFor({ timeout: 15_000 });
	await shot(page, "14-plan-mode");
	await chat.locator('[data-jump="plan-mode"]').click();
	await page.getByText("Plan mode · planning").first().waitFor({ state: "detached", timeout: 15_000 });
});

await step("submitted plan opens the review pane with role/context choices", async () => {
	const chatId = await chatIdOf();
	await page.evaluate(id => {
		const mc = (window as unknown as { __gyre: Mc }).__gyre;
		const state = { phase: "reviewing", title: "Add caching", planFilePath: "local://cache-plan.md", planContent: "# Add caching\n\n## Approach\n\n1. Add an LRU cache.\n\n## Verification\n\n- bun test", revision: 1, updatedAt: Date.now() };
		mc.useChats.getState().apply(id, { type: "extension_ui_request", id: "fake-plan", method: "setWidget", widgetKey: "gyre.plan", widgetLines: [JSON.stringify(state)] });
	}, chatId);
	const planPane = page.locator('[data-pane][data-kind="plan"]');
	await planPane.waitFor({ timeout: 5000 });
	await planPane.getByTestId("plan-role").waitFor();
	await planPane.getByText("Add an LRU cache.").waitFor();
	await planPane.getByTestId("plan-context").selectOption("fresh");
	await shot(page, "15-plan-review");
	// Back to idle without sending anything to omp.
	await page.evaluate(id => {
		const mc = (window as unknown as { __gyre: Mc }).__gyre;
		mc.useChats.getState().apply(id, { type: "extension_ui_request", id: "fake-plan-2", method: "setWidget", widgetKey: "gyre.plan" });
	}, chatId);
	await planPane.locator('[data-jump="close"]').click();
});

await step("file pane edits and saves a file (Ctrl+S)", async () => {
	const projectId = await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().projects[0]?.id);
	const read = () =>
		page.evaluate(
			async ([pid, tok]) => (await fetch(`/api/fs/read?projectId=${pid}&path=src/app.ts`, { headers: { "x-gyre-token": tok } })).json(),
			[projectId, token] as const,
		);
	const original = (await read()) as { content: string };
	try {
		await page.evaluate(pid => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().addPane({ kind: "file", projectId: pid, filePath: "src/app.ts" }), projectId);
		const pane = page.locator('[data-pane][data-kind="file"]').last();
		await pane.locator(".monaco-editor").waitFor({ timeout: 15_000 });
		await pane.locator(".monaco-editor .view-lines").click();
		await page.keyboard.press("Control+End");
		await page.keyboard.type("\n// saved by e2e");
		await pane.locator("[data-unsaved]").waitFor({ timeout: 5000 });
		await page.keyboard.press("Control+s");
		await pane.locator("[data-unsaved]").waitFor({ state: "detached", timeout: 10_000 });
		if (!((await read()) as { content: string }).content.includes("// saved by e2e")) throw new Error("the save did not reach the file");
		await shot(page, "22-file-edit");
		await pane.locator('[data-jump="close"]').click();
	} finally {
		// Put the fixture back however the step went.
		await page.evaluate(
			async ([pid, tok, content]) => {
				const read = await fetch(`/api/fs/read?projectId=${pid}&path=src/app.ts`, { headers: { "x-gyre-token": tok } });
				if (!read.ok) throw new Error(`restoring the fixture: read failed with ${read.status}`);
				const current = await read.json();
				const write = await fetch("/api/fs/write", {
					method: "PUT",
					headers: { "x-gyre-token": tok, "content-type": "application/json" },
					body: JSON.stringify({ projectId: pid, path: "src/app.ts", content, baseVersion: current.version }),
				});
				if (!write.ok) throw new Error(`restoring the fixture: write failed with ${write.status}`);
			},
			[projectId, token, original.content] as const,
		);
	}
});

await step("Hook Studio keeps its generated hook and unsaved edits across layouts and tabs", async () => {
	const chatId = await chatIdOf();
	const hookId = await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().addPane({ kind: "hooks" }));
	const pane = page.locator(`[data-pane="${hookId}"]`);
	await pane.getByTestId("new-hook").click();
	await pane.getByTestId("new-hook-form").waitFor();
	await pane.getByTestId("hook-action").selectOption("block");
	await pane.getByTestId("generate-hook").click();
	await pane.locator(".monaco-editor").waitFor({ timeout: 15_000 });
	await pane.getByText("block: true").first().waitFor({ timeout: 5000 });
	if ((await pane.getByTestId("hook-name").inputValue()) !== "bash.ts") throw new Error("unexpected suggested hook name");
	await shot(page, "23-hook-studio");
	await pane.getByTestId("hook-name").fill("unsaved-draft.ts");
	await pane.locator(".monaco-editor").click();
	await page.keyboard.press("Control+End");
	await page.keyboard.insertText("// unsaved buffer");
	try {
		await chooseLayout("OpenBridge");
		await page.setViewportSize({ width: 750, height: 900 });
		await page.locator(`#ob-tab-${chatId}`).click();
		await pane.waitFor({ state: "detached" });
		await page.locator(`#ob-tab-${hookId}`).click();
		await pane.getByText("// unsaved buffer", { exact: true }).first().waitFor();
		if (await pane.getByTestId("hook-name").inputValue() !== "unsaved-draft.ts") throw new Error("switching away from Hook Studio lost the editor state");
		await page.keyboard.press("Alt+m");
		await page.keyboard.press("x");
		const discard = page.getByRole("dialog", { name: "Discard and close" });
		await discard.waitFor();
		const tabs = page.getByRole("tab");
		const count = await tabs.count();
		await page.keyboard.press("n");
		await page.keyboard.press("t");
		if (await tabs.count() !== count) throw new Error("modal keystrokes created background panes");
		await page.keyboard.press("Escape");
		await discard.waitFor({ state: "hidden" });
		await page.keyboard.press("x");
		await discard.getByRole("button", { name: "Discard and close" }).press("Enter");
		await pane.waitFor({ state: "detached" });
	} finally {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.keyboard.press("Escape");
		await chooseLayout("Classic");
	}
});

await step("background jobs pane lists the agent's jobs", async () => {
	const chatId = await chatIdOf();
	const jobs = (list: unknown[] | undefined) =>
		page.evaluate(
			([id, lines]) =>
				(window as unknown as { __gyre: Mc }).__gyre.useChats
					.getState()
					.apply(id, { type: "extension_ui_request", id: `jobs-${Math.random()}`, method: "setWidget", widgetKey: "gyre.jobs", widgetLines: lines ?? undefined }),
			[chatId, list ? [JSON.stringify({ jobs: list })] : null] as const,
		);
	await jobs([{ id: "e2e-job", type: "bash", status: "running", label: "sleep 60", intent: "Waiting on the build", command: "sleep 60", startTime: Date.now() }]);
	await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().addPane({ kind: "jobs" }));
	const pane = page.locator('[data-pane][data-kind="jobs"]').last();
	await pane.locator('[data-job="e2e-job"]').waitFor({ timeout: 5000 });
	await pane.getByText("Waiting on the build").waitFor();
	await shot(page, "24-jobs");
	await jobs(undefined);
	await pane.getByText("No background jobs.").waitFor({ timeout: 5000 });
	await pane.locator('[data-jump="close"]').click();
});

await step("review pane opens for the chat (Alt+R)", async () => {
	const chatId = await chatIdOf();
	await page.evaluate(id => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().focusPane(id), chatId);
	await page.keyboard.press("Alt+r");
	const pane = page.locator('[data-pane][data-kind="review"]').last();
	await pane.waitFor({ timeout: 5000 });
	// The real extension has published this session's turns (none yet: no model calls in this run).
	await pane.getByText(/No turns recorded yet|git repository|Waiting for the chat/).waitFor({ timeout: 10_000 });
	await shot(page, "25-review");
	await pane.locator('[data-jump="close"]').click();
});

await step("notification center collects warnings (Alt+N)", async () => {
	const chatId = await chatIdOf();
	await page.evaluate(
		id => (window as unknown as { __gyre: Mc }).__gyre.useChats.getState().apply(id, { type: "notice", level: "warning", message: "e2e warning" }),
		chatId,
	);
	await page.keyboard.press("Alt+n");
	const center = page.locator("[data-notification-center]");
	await center.waitFor({ timeout: 5000 });
	await center.locator('[data-notification="warning"]').first().waitFor();
	await center.getByText("e2e warning").first().waitFor();
	await shot(page, "26-notifications");
	await page.keyboard.press("Escape");
	await center.waitFor({ state: "detached", timeout: 5000 });
});

await step("browser pane shows a local page", async () => {
	await page.evaluate(u => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().addPane({ kind: "browser", url: `${u}/api/health` }), url);
	const pane = page.locator('[data-pane][data-kind="browser"]').last();
	await pane.locator("iframe").waitFor({ timeout: 5000 });
	await pane.frameLocator("iframe").locator("body").getByText('"ok":true').waitFor({ timeout: 10_000 });
	await shot(page, "27-browser");
	await pane.locator('[data-jump="close"]').click();
});

await step("KaTeX and file links render in replies", async () => {
	const chatId = await chatIdOf();
	await page.evaluate(id => {
		const mc = (window as unknown as { __gyre: Mc }).__gyre;
		mc.useChats.getState().apply(id, {
			type: "message_end",
			messageId: "fake-math",
			message: { role: "assistant", timestamp: Date.now(), content: [{ type: "text", text: "Energy: $$E = mc^2$$ see `src/app.ts` and\n\n| a | b |\n|---|---|\n| 1 | 2 |" }] },
		});
	}, chatId);
	await page.locator(".katex").first().waitFor({ timeout: 5000 });
	await page.locator(".gy-file-link", { hasText: "src/app.ts" }).first().waitFor({ timeout: 5000 });
	await shot(page, "16-katex");
});

await step("marks offer actions for a table", async () => {
	await page.keyboard.press("Alt+w");
	await page.locator(".gy-mark").first().waitFor({ timeout: 5000 });
	const label = await page.evaluate(() => {
		const table = document.querySelector("[data-jump-kind=table]")?.getBoundingClientRect();
		if (!table) return null;
		const marks = [...document.querySelectorAll<HTMLElement>(".gy-mark")];
		const near = marks.find(m => Math.abs(m.getBoundingClientRect().left - (table.left - 4)) < 3 && Math.abs(m.getBoundingClientRect().top - Math.max(0, table.top - 6)) < 3);
		return near?.textContent ?? null;
	});
	if (!label) throw new Error("no mark on the table");
	await page.keyboard.type(label);
	await page.getByTestId("jump-menu").getByText("Copy as Markdown").waitFor({ timeout: 3000 });
	await shot(page, "17-marks-menu");
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
});

await step("pane palette (Alt+C) lists actions for the focused pane", async () => {
	await page.locator('[data-pane][data-kind="chat"] [data-composer]').first().click();
	await page.keyboard.press("Alt+c");
	await page.getByPlaceholder("Actions for the focused pane…").waitFor({ timeout: 3000 });
	await page.getByText("Float above the grid").waitFor();
	await page.keyboard.press("Escape");
});

await step("auto-tiling hides panes that do not fit and the hidden bar restores them", async () => {
	for (let i = 0; i < 5; i++) {
		await page.evaluate(() => {
			const mc = (window as unknown as { __gyre: Mc }).__gyre;
			const app = mc.useApp.getState();
			app.addPane({ kind: "settings" });
		});
	}
	await page.getByTestId("hidden-bar").waitFor({ timeout: 5000 });
	await shot(page, "18-hidden-bar");
	const chip = page.locator("[data-hidden-pane]").first();
	const id = await chip.getAttribute("data-hidden-pane");
	await chip.click();
	await page.locator(`[data-pane="${id}"]`).waitFor({ timeout: 5000 });
});

await step("keyboard mode: numbers, float/dock, hide", async () => {
	await page.keyboard.press("Alt+m");
	await page.getByTestId("kbd-mode").waitFor();
	await page.locator(".gy-pane-number").first().waitFor();
	await page.keyboard.press("1");
	await page.keyboard.press("f");
	const floating = await page.evaluate(() => {
		const mc = (window as unknown as { __gyre: Mc }).__gyre;
		const ws = mc.useApp.getState().activeWorkspace();
		return Object.keys(ws.floating ?? {}).length;
	});
	if (floating < 1) throw new Error("pane did not float");
	await shot(page, "19-floating");
	await page.keyboard.press("f");
	await page.keyboard.press("Escape");
	// Clean up the settings panes added above.
	await page.evaluate(() => {
		const mc = (window as unknown as { __gyre: Mc }).__gyre;
		const app = mc.useApp.getState();
		for (const pane of Object.values(app.activeWorkspace().panes as Record<string, { id: string; kind: string }>)) if (pane.kind === "settings") app.closePane(pane.id);
	});
});

await step("settings: models & roles lists omp's roles", async () => {
	await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().addPane({ kind: "settings", section: "roles" }));
	await page.getByTestId("role-edit-plan").waitFor({ timeout: 10_000 });
	await page.getByTestId("role-edit-task").waitFor();
	await shot(page, "20-roles");
	await page.locator('[data-pane][data-kind="settings"] [data-jump="close"]').last().click();
});

await step("phone layout shows one pane with a tab strip", async () => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.waitForTimeout(400);
	await shot(page, "21-phone");
	const tabs = await page.locator("nav .gy-chrome-btn").count();
	if (tabs < 1) throw new Error("no pane tabs");
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.waitForTimeout(400);
});

await step("layout persists across reload", async () => {
	const before = await page.locator("[data-pane]").count();
	const workspaceId = await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().activeWorkspaceId);
	const saved = page.waitForResponse(
		response =>
			response.request().method() === "PUT" &&
			response.url().endsWith(`/api/workspaces/${workspaceId}`) &&
			response.ok() &&
			String(response.request().postDataJSON()?.name ?? "").endsWith(" saved"),
	);
	await page.evaluate(() => {
		const app = (window as unknown as { __gyre: Mc }).__gyre.useApp.getState();
		const ws = app.activeWorkspace();
		app.renameWorkspace(ws.id, `${ws.name} saved`);
	});
	await saved;
	await page.reload();
	await page.locator("[data-pane]").first().waitFor({ timeout: 15_000 });
	const after = await page.locator("[data-pane]").count();
	if (after !== before) throw new Error(`panes before=${before} after=${after}`);
	// The chat re-attaches to the same live omp process (no restart).
	await page.locator("[data-composer]:not([disabled])").first().waitFor({ timeout: 20_000 });
	if (await page.getByText("omp is not running").isVisible()) throw new Error("chat process was lost on reload");
	await shot(page, "13-after-reload");
});

await step("OpenBridge workspace drawer and live plan routing", async () => {
	const chatId = await chatIdOf();
	const originalWorkspace = await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().activeWorkspaceId as string);
	let temporaryWorkspace: string | undefined;
	try {
		await chooseLayout("OpenBridge");
		await page.setViewportSize({ width: 1100, height: 900 });
		const nav = page.getByRole("button", { name: "Application navigation" });
		await nav.press("Enter");
		const drawer = page.getByRole("dialog", { name: "Application navigation" });
		await drawer.getByRole("navigation", { name: "Workspaces" }).locator('[aria-current="true"]').waitFor();
		const settings = await drawer.getByRole("button", { name: "Settings", exact: true }).boundingBox();
		if (!settings || settings.y + settings.height > 900) throw new Error("drawer Settings is clipped");
		await shot(page, "openbridge-workspaces");
		await page.keyboard.press("Escape");
		await nav.and(page.locator(":focus")).waitFor({ timeout: 3000 });
		await page.keyboard.press("Alt+w");
		await page.locator(".gy-mark").first().waitFor();
		await page.keyboard.press("Escape");
		await nav.click();
		await drawer.getByRole("button", { name: "New workspace" }).click();
		temporaryWorkspace = await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().activeWorkspaceId as string);
		await page.evaluate(id => {
			const chat = (window as unknown as { __gyre: Mc }).__gyre.useChats.getState();
			const plan = { phase: "reviewing", title: "OpenBridge plan", planContent: "# Test the new layout\n\nKeep the current workspace in view.", revision: 10, updatedAt: Date.now() };
			chat.apply(id, { type: "extension_ui_request", id: "openbridge-test-plan", method: "setWidget", widgetKey: "gyre.plan", widgetLines: [JSON.stringify(plan)] });
		}, chatId);
		await page.keyboard.press("Alt+n");
		const attention = page.locator('[data-notification-center] [data-attention="plan"]');
		await attention.getByText("OpenBridge plan", { exact: true }).waitFor();
		if ((await page.locator('[data-pane][data-kind="plan"]').count()) !== 0) throw new Error("background plan changed the current workspace");
		await attention.click();
		const planPane = page.locator('[data-pane][data-kind="plan"]');
		await planPane.getByText("Keep the current workspace in view.").waitFor();
		await planPane.and(page.locator(":focus")).waitFor();
		await page.setViewportSize({ width: 750, height: 900 });
		const sectionFeedback = planPane.getByPlaceholder(/Comment on/);
		const overallFeedback = planPane.getByTestId("plan-feedback");
		await sectionFeedback.fill("Check the fallback.");
		await overallFeedback.fill("Keep the current plan draft.");
		const planId = await planPane.getAttribute("data-pane");
		await page.locator(`#ob-tab-${chatId}`).click();
		await planPane.waitFor({ state: "detached" });
		await page.locator(`#ob-tab-${planId}`).click();
		if (await sectionFeedback.inputValue() !== "Check the fallback." || await overallFeedback.inputValue() !== "Keep the current plan draft.") {
			throw new Error("switching away from Plan lost feedback");
		}
		await page.setViewportSize({ width: 1440, height: 900 });
		await shot(page, "openbridge-plan");
		await planPane.getByRole("button", { name: "Close view", exact: true }).click();
	} finally {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.keyboard.press("Escape");
		await page.evaluate(([workspace, temp, id]) => {
			const mc = (window as unknown as { __gyre: Mc }).__gyre;
			mc.useChats.getState().apply(id, { type: "extension_ui_request", id: "openbridge-test-plan-clear", method: "setWidget", widgetKey: "gyre.plan" });
			if (temp && temp !== workspace) mc.useApp.getState().deleteWorkspace(temp);
			mc.useApp.getState().switchWorkspace(workspace);
		}, [originalWorkspace, temporaryWorkspace, chatId] as const);
	}
});

await step("OpenBridge palettes persist separately and Settings uses mobile master–detail", async () => {
	let settingsId: string | undefined;
	try {
		await chooseLayout("OpenBridge");
		await page.getByRole("navigation", { name: "Application pages" }).getByRole("button", { name: "Chat", exact: true }).click();
		for (const theme of ["openbridge-bright", "openbridge-day", "openbridge-dusk", "openbridge-night"] as const) {
			await page.getByRole("button", { name: "Display palette", exact: true }).click();
			if (await page.getByTestId("menu-theme-graphite").count()) throw new Error("Classic palette offered in OpenBridge");
			await page.getByTestId(`menu-theme-${theme}`).click();
			await page.waitForFunction(id => document.documentElement.dataset.theme === id, theme);
			const placeholderContrast = await page.locator("[data-composer]").first().evaluate(node => {
				const luminance = (rgb: string) => {
					const channels = (rgb.match(/[\d.]+/g) ?? []).map(value => Number(value) / 255);
					const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
					return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;
				};
				const placeholder = getComputedStyle(node, "::placeholder");
				if (!placeholder.color.startsWith("rgb(") || placeholder.opacity !== "1") return 0;
				const text = luminance(placeholder.color);
				const surface = luminance(getComputedStyle(node.closest(".gy-composer")!).backgroundColor);
				return (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05);
			});
			if (!(placeholderContrast >= 4.5)) throw new Error(`composer placeholder contrast is too low in ${theme}`);
			await shot(page, `openbridge-${theme}-desktop`);
		}
		await page.reload();
		await page.getByTestId("openbridge-topbar").waitFor();
		await page.waitForFunction(() => document.documentElement.dataset.theme === "openbridge-night");
		await page.setViewportSize({ width: 390, height: 844 });
		settingsId = await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().addPane({ kind: "settings", section: "general" }));
		const setting = page.getByLabel("Layout", { exact: true });
		await setting.waitFor();
		await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().setFontSize(24));
		await page.waitForFunction(() => {
			const list = document.querySelector('[aria-label="Open views"]');
			const tab = list?.querySelector('[aria-selected="true"]');
			if (!tab || !list || tab.textContent?.trim() !== "Settings") return false;
			const selected = tab.getBoundingClientRect();
			const strip = list.getBoundingClientRect();
			return selected.left >= strip.left - 1 && selected.right <= strip.right + 1;
		});
		await shot(page, "openbridge-night-mobile");
		if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error("mobile layout overflows the viewport");
		const back = page.getByRole("button", { name: "All settings sections" });
		const general = page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "General", exact: true });
		await back.press("Enter");
		await general.and(page.locator(":focus")).waitFor();
		await page.keyboard.press("Enter");
		await back.and(page.locator(":focus")).waitFor();
		await setting.selectOption("classic");
		if (await page.locator("html").getAttribute("data-theme") !== "graphite") throw new Error("switching back did not restore the Classic theme");
		await page.evaluate(() => localStorage.setItem("gyre.layout", "invalid"));
		await page.reload();
		await page.waitForFunction(() => document.documentElement.dataset.layout === "classic");
		if (await page.locator("html").getAttribute("data-theme") !== "graphite") throw new Error("invalid layout reset the Classic theme");
	} finally {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.evaluate(id => {
			const state = (window as unknown as { __gyre: Mc }).__gyre.useApp.getState();
			if (id) state.closePane(id);
			state.setFontSize(13.5);
			state.setLayoutMode("classic");
			state.setTheme("graphite");
		}, settingsId);
	}
});

await step("OpenBridge Files uses a keyboard-accessible create dialog and mobile tree", async () => {
	try {
		await chooseLayout("OpenBridge");
		await page.getByRole("navigation", { name: "Application pages" }).getByRole("button", { name: "Files", exact: true }).click();
		const files = page.locator('[data-pane][data-kind="file"]');
		const create = files.getByRole("button", { name: "New file" });
		await create.press("Enter");
		const dialog = page.getByRole("dialog", { name: "New file (path relative to the project)" });
		await dialog.getByRole("textbox").fill("cancelled-file.txt");
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await create.and(page.locator(":focus")).waitFor();
		await page.setViewportSize({ width: 390, height: 844 });
		const projectFiles = files.getByRole("button", { name: "Project files" });
		if (await projectFiles.isVisible()) await projectFiles.click();
		await create.waitFor();
		const sourceFile = files.getByRole("button", { name: "app.ts", exact: true });
		if (!await sourceFile.isVisible()) await files.getByRole("button", { name: "src", exact: true }).click();
		await sourceFile.click();
		await files.locator(".monaco-editor").waitFor();
		await projectFiles.click();
		await create.waitFor();
	} finally {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.keyboard.press("Escape");
		await chooseLayout("Classic");
	}
});

// Optional: one real model turn (costs a few tokens on the configured provider).
// Enable with E2E_LIVE=1; checks streaming text, thinking and tool cards.
if (process.env.E2E_LIVE === "1") {
	await step("live turn with a real model (E2E_LIVE=1)", async () => {
		const composer = page.locator("[data-composer]:not([disabled])").first();
		await composer.waitFor({ timeout: 60_000 });
		await composer.click();
		await composer.fill("Use the bash tool to run `ls src`, then read src/app.ts and reply in one short sentence describing what it exports.");
		await composer.press("Enter");
		await page.locator(".gy-card.tool").first().waitFor({ timeout: 120_000 });
		await shot(page, "20-live-tool");
		// Wait for the turn to settle (the chat strip returns to idle).
		await page.getByText("idle", { exact: true }).first().waitFor({ timeout: 180_000 });
		await page.waitForTimeout(800);
		await shot(page, "21-live-done");
		if ((await page.locator(".gy-card.assistant").count()) < 1) throw new Error("no assistant reply");
	});
}

await browser.close();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} steps passed`);
if (consoleErrors.length) console.log(`console errors (${consoleErrors.length}):\n  ${consoleErrors.slice(0, 10).join("\n  ")}`);
process.exit(failed.length ? 1 : 0);
