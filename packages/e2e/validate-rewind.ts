/** Build the web app first. Uses a fake omp with a saved history and makes no model calls. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import type { ClientMessage, ServerMessage } from "@gyre/protocol";
import { startGateway } from "../gateway/src/server";
import { rewindHistory, rewindImage } from "../gateway/test/fixtures/rewind-history";

declare global {
	interface Window {
		rewindImageReads: Array<() => Promise<void>>;
	}
}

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
	await page.evaluate(() => {
		const read = FileReader.prototype.readAsDataURL;
		window.rewindImageReads = [];
		FileReader.prototype.readAsDataURL = function (blob) {
			window.rewindImageReads.push(() => new Promise(resolve => {
				this.addEventListener("loadend", () => resolve(), { once: true });
				read.call(this, blob);
			}));
		};
	});
	const imageInput = page.locator('input[type="file"][accept="image/*"]');
	const imageFile = { name: "pending.png", mimeType: rewindImage.mimeType, buffer: Buffer.from(rewindImage.data, "base64") };
	await imageInput.setInputFiles(imageFile);
	await composer.evaluate((target, image) => {
		const data = new DataTransfer();
		data.items.add(new File([Uint8Array.from(atob(image.data), byte => byte.charCodeAt(0))], "clipboard.png", { type: image.mimeType }));
		target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	}, rewindImage);
	await page.waitForFunction(() => window.rewindImageReads.length === 2);
	await rewind.click();
	await reply.waitFor({ state: "detached" });
	await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("[data-composer]")?.value === "Second prompt");
	const draftImage = page.getByAltText("pending");
	assert((await draftImage.getAttribute("src")) === `data:${rewindImage.mimeType};base64,${rewindImage.data}`, "Rewind did not restore the attachment");
	const finishImageReads = () => page.evaluate(async () => {
		await Promise.all(window.rewindImageReads.splice(0).map(read => read()));
		await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
	});
	await finishImageReads();
	assert(await draftImage.count() === 1, "An image read from before Rewind appended to the restored draft");
	await imageInput.setInputFiles(imageFile);
	await finishImageReads();
	assert(await draftImage.count() === 2, "An image read started after Rewind did not append");
	await draftImage.last().locator("..").getByRole("button").click();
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

	await composer.fill("/rewind First prompt");
	await composer.press("Enter");
	await page.getByText("Enter /rewind to open the message picker.", { exact: true }).waitFor({ timeout: 5_000 });
	assert(await draftImage.isVisible(), "Rewind argument validation discarded the attachment");

	const observer = await browser.newPage();
	let holdHistory = false;
	const historyRequests = new Set<string>();
	const heldHistory: Array<() => void> = [];
	await observer.routeWebSocket("**/ws", socket => {
		const server = socket.connectToServer();
		socket.onMessage(raw => {
			const message = JSON.parse(String(raw)) as ClientMessage;
			if (holdHistory && message.t === "rpc" && message.command.type === "get_messages") historyRequests.add(message.reqId);
			server.send(raw);
		});
		server.onMessage(raw => {
			const message = JSON.parse(String(raw)) as ServerMessage;
			if (message.t === "result" && historyRequests.delete(message.reqId)) heldHistory.push(() => socket.send(raw));
			else socket.send(raw);
		});
	});
	await observer.goto(`${gateway.url}/#token=e2e`);
	await observer.getByText("First reply", { exact: true }).waitFor();
	const observerComposer = observer.locator('[data-composer="chat"]');
	holdHistory = true;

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
	const observerDeadline = Date.now() + 5_000;
	while (heldHistory.length < 2 && Date.now() < observerDeadline) await Bun.sleep(25);
	assert(heldHistory.length === 2, "The observer did not reload history for the new session path");
	heldHistory[0]();
	await observer.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	assert(await observerComposer.evaluate(editor => (editor as HTMLTextAreaElement).readOnly), "The stale load released the replacement history lock");
	heldHistory[1]();
	await observerComposer.fill("Continue from the observer");
	assert(await observer.getByRole("button", { name: "Send", exact: true }).isEnabled(), "The observer remained locked after loading the replacement session");
	assert(JSON.stringify(await Bun.file(sessionPath).json()) === JSON.stringify(rewindHistory), "The original saved session changed");
	assert(errors.length === 0, errors.join("\n"));
	console.log("PASS mouse and keyboard rewind, draft restoration, and reopen");
} finally {
	await browser.close();
	await gateway.stop();
	rmSync(scratch, { recursive: true, force: true });
}
