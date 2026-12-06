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
	await composer.fill("");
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
	await page.keyboard.press("Escape");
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

await step("Hook Studio generates a hook from the guided form", async () => {
	await page.evaluate(() => (window as unknown as { __gyre: Mc }).__gyre.useApp.getState().addPane({ kind: "hooks" }));
	const pane = page.locator('[data-pane][data-kind="hooks"]').last();
	await pane.getByTestId("new-hook").click();
	await pane.getByTestId("new-hook-form").waitFor();
	await pane.getByTestId("hook-action").selectOption("block");
	await pane.getByTestId("generate-hook").click();
	await pane.locator(".monaco-editor").waitFor({ timeout: 15_000 });
	await pane.getByText("block: true").first().waitFor({ timeout: 5000 });
	if ((await pane.getByTestId("hook-name").inputValue()) !== "bash.ts") throw new Error("unexpected suggested hook name");
	await shot(page, "23-hook-studio");
	// Not saved: the fixture project gets no hook. Closing asks about the unsaved hook.
	page.once("dialog", dialog => void dialog.accept());
	await pane.locator('[data-jump="close"]').click();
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
