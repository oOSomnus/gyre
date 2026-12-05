/** Build the web app first. Uses a fake omp with a saved history and makes no model calls. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { startGateway } from "../gateway/src/server";
import { rewindHistory, rewindImage } from "../gateway/test/fixtures/rewind-history";

const scratch = mkdtempSync(join(tmpdir(), "gyre-rewind-e2e-"));
const sessionPath = join(scratch, "original.json");
await Bun.write(sessionPath, JSON.stringify(rewindHistory));
const gateway = await startGateway({
	host: "127.0.0.1",
	port: 0,
	token: "e2e",
	dataDir: scratch,
	webDist: join(import.meta.dir, "../web/dist"),
	ompPath: join(import.meta.dir, "../gateway/test/fixtures/fake-omp.ts"),
});
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
const assert = (ok: unknown, message: string) => {
	if (!ok) throw new Error(message);
};

try {
	const project = gateway.store.addProject("Rewind", scratch);
	gateway.store.saveWorkspace({
		id: "rewind",
		name: "Rewind",
		panes: { chat: { id: "chat", kind: "chat", projectId: project.id, sessionPath } },
		layout: { type: "pane", paneId: "chat" },
		focusedPaneId: "chat",
		updatedAt: 1,
	});
	const page = await browser.newPage({ viewport: { width: 340, height: 840 } });
	const errors: string[] = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(`${gateway.url}/#token=e2e`);
	const composer = page.locator('[data-composer="chat"]');
	const prompt = page.locator(".gy-card.user").filter({ hasText: "Second prompt" });
	const reply = page.locator(".gy-card.assistant").filter({ hasText: "Second reply" });
	await reply.getByRole("button", { name: "rewind", exact: true }).waitFor();
	assert(await reply.locator(".gy-card-meta").evaluate(meta => meta.scrollWidth <= meta.clientWidth), "Assistant actions overflowed a narrow pane");
	await page.setViewportSize({ width: 1280, height: 840 });
	const fork = prompt.getByRole("button", { name: "fork", exact: true });
	const rewind = prompt.getByRole("button", { name: "rewind", exact: true });
	assert(await fork.isVisible(), "Fork is missing beside Rewind");
	await rewind.click();
	await reply.waitFor({ state: "detached" });
	await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("[data-composer]")?.value === "Second prompt");
	const draftImage = page.getByAltText("pending");
	assert((await draftImage.getAttribute("src")) === `data:${rewindImage.mimeType};base64,${rewindImage.data}`, "Rewind did not restore the attachment");
	await page.getByText("First reply", { exact: true }).waitFor();

	await page.keyboard.press("Control+k");
	await page.getByPlaceholder(/Type a command/).fill("/rewind");
	await page.getByRole("option", { name: /\/rewind/ }).click();
	const picker = page.getByRole("dialog", { name: "Rewind to a message" });
	await picker.waitFor();
	await page.keyboard.press("Escape");
	await picker.waitFor({ state: "detached" });
	assert((await composer.inputValue()) === "Second prompt", "Closing the picker discarded the draft");
	assert(await draftImage.isVisible(), "Closing the picker discarded the attachment");

	await composer.fill("/rewind");
	await composer.press("Enter");
	const search = picker.getByRole("combobox", { name: "Search messages" });
	await search.waitFor();
	await picker.getByRole("option", { name: /First reply/ }).waitFor();
	await search.press("ArrowDown");
	await search.press("Enter");
	await picker.waitFor({ state: "detached" });
	await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("[data-composer]")?.value === "First prompt");
	await page.getByText("What are we building?").waitFor();
	assert(await draftImage.count() === 0, "The first prompt inherited the later image");

	const currentPath = gateway.chats.get("chat")?.info.sessionPath;
	assert(currentPath && currentPath !== sessionPath, "The chat did not switch sessions");
	const workspace = () => gateway.store.listWorkspaces().find(item => item.id === "rewind");
	const deadline = Date.now() + 5_000;
	while (workspace()?.panes.chat?.sessionPath !== currentPath && Date.now() < deadline) await Bun.sleep(50);
	assert(workspace()?.panes.chat?.sessionPath === currentPath, "The rewound session path was not saved");
	assert(Object.keys(workspace()?.panes ?? {}).length === 1, "Rewind created another pane");
	await page.reload();
	await page.getByText("What are we building?").waitFor();
	assert(gateway.chats.get("chat")?.info.sessionPath === currentPath, "The pane reopened the original session");

	await composer.fill("/new");
	await composer.press("Enter");
	const freshDeadline = Date.now() + 5_000;
	while (workspace()?.panes.chat?.sessionPath === currentPath && Date.now() < freshDeadline) await Bun.sleep(50);
	assert(workspace()?.panes.chat?.sessionPath !== currentPath, "A fresh session could not be started after rewinding");
	await composer.fill("Continue from the fresh session");
	assert(await page.getByRole("button", { name: "Send", exact: true }).isEnabled(), "The fresh session composer is blocked");
	assert(JSON.stringify(await Bun.file(sessionPath).json()) === JSON.stringify(rewindHistory), "The original saved session changed");
	assert(errors.length === 0, errors.join("\n"));
	console.log("PASS mouse and keyboard rewind, draft restoration, and reopen");
} finally {
	await browser.close();
	await gateway.stop();
	rmSync(scratch, { recursive: true, force: true });
}
