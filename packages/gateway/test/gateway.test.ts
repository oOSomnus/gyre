import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { type ClientMessage, type RewindResult, type ServerMessage, uiRequestKind } from "@gyre/protocol";
import { Chat, ChatManager, type Subscriber } from "../src/chats";
import { configKeyAllowed, OmpCli } from "../src/omp-cli";
import { OmpCommandError, OmpProcess } from "../src/omp-process";
import { type Gateway, startGateway } from "../src/server";
import { deleteMcp, listAgents, listMcp, parseAgentMarkdown, renderAgentMarkdown, saveAgent, saveMcp, setMcpEnabled, StudioError } from "../src/studio";
import { rewindHistory, rewindImage } from "./fixtures/rewind-history";

const FAKE_OMP = join(import.meta.dir, "fixtures/fake-omp.ts");
const tmp = mkdtempSync(join(tmpdir(), "gyre-test-"));
const settingsTmp = mkdtempSync(join(tmpdir(), "gyre-settings-"));

afterAll(() => {
	rmSync(tmp, { recursive: true, force: true });
	rmSync(settingsTmp, { recursive: true, force: true });
});

function collector() {
	const messages: ServerMessage[] = [];
	const subscriber: Subscriber = { send: m => messages.push(m) };
	const frames = () => messages.flatMap(m => (m.t === "frame" ? [m.frame] : []));
	return { messages, subscriber, frames };
}

async function until(check: () => boolean, timeoutMs = 5000) {
	const start = Date.now();
	while (!check()) {
		if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
		await Bun.sleep(20);
	}
}

describe("OmpProcess", () => {
	test("negotiates protocol v2, correlates responses and reassembles chunked frames", async () => {
		const frames: unknown[] = [];
		const proc = new OmpProcess({ cwd: tmp, ompPath: FAKE_OMP, onFrame: f => frames.push(f), onExit: () => {} });
		const ready = await proc.start();
		expect(ready.type).toBe("ready");
		expect(proc.protocolVersion).toBe(2);

		const state = await proc.call<{ sessionId: string }>({ type: "get_state" });
		expect(state.sessionId).toBe("s1");

		// 1.5 MB exceeds the 1 MiB physical frame limit, so it arrives as rpc_chunk frames.
		const big = await proc.call<{ blob: string }>({ type: "big" });
		expect(big.blob.length).toBe(1_500_000);

		await expect(proc.call({ type: "does_not_exist" })).rejects.toBeInstanceOf(OmpCommandError);
		await proc.stop();
		expect(proc.running).toBe(false);
	});
});

describe("ChatManager", () => {
	test("streams frames, tracks pending dialogs, replays them, and round-trips answers", async () => {
		const manager = new ChatManager({ ompPath: FAKE_OMP, idleReapMs: 0 });
		const a = collector();
		const chat = await manager.open({ projectId: "p1", cwd: tmp, subscriber: a.subscriber });
		expect(chat.info.status).toBe("ready");
		expect(chat.info.sessionPath).toBe("/tmp/fake-session.jsonl");

		const ack = await chat.process.call<{ agentInvoked: boolean }>({ type: "prompt", message: "hi" });
		expect(ack.agentInvoked).toBe(true);
		await until(() => chat.pendingUi.has("ui1"));
		expect(chat.busy).toBe(true);
		expect(a.frames().map(f => f.type)).toContain("message_update");

		// A late subscriber (e.g. a reloaded page) gets the open dialog replayed.
		const b = collector();
		manager.subscribe(chat, b.subscriber);
		expect(b.frames().some(f => f.type === "extension_ui_request" && f.id === "ui1")).toBe(true);

		manager.resolveUi(chat, "ui1");
		chat.process.respondUi({ id: "ui1", value: "Green" });
		await until(() => a.frames().some(f => f.type === "session_settled"));
		expect(a.frames().some(f => f.type === "notice" && f.message === "picked=Green")).toBe(true);
		expect(chat.busy).toBe(false);
		expect(chat.pendingUi.size).toBe(0);

		await manager.closeAll();
	});

	test("replays exactly what a late subscriber needs: sticky presentation, open and unknown dialogs", () => {
		const chat = new Chat({ chatId: "c", projectId: "p", cwd: tmp, status: "ready" }, {} as OmpProcess);
		const ui = (method: string, extra: Record<string, unknown> = {}) => ({ type: "extension_ui_request", id: `${method}-${Math.random()}`, method, ...extra });
		const frames = [
			ui("setStatus", { statusKey: "lint", statusText: "old" }),
			ui("setStatus", { statusKey: "lint", statusText: "new" }),
			ui("setWidget", { widgetKey: "w", widgetLines: ["x"] }),
			ui("setTitle", { title: "T" }),
			ui("notify", { message: "one-shot" }),
			ui("open_url", { url: "https://example.com" }),
			{ ...ui("select", { options: ["a"] }), id: "keep" },
			{ ...ui("confirm"), id: "withdrawn" },
			ui("cancel", { targetId: "withdrawn" }),
			// A method omp may add later: it might be waiting for an answer, so it is kept.
			{ ...ui("pick_file"), id: "future" },
		];
		for (const frame of frames) chat.trackFrame(frame);

		const late = collector();
		chat.replayTo(late.subscriber);
		expect(late.messages[0]).toMatchObject({ t: "chat_replay" });
		const replayed = late.frames();
		expect(replayed.filter(f => f.method === "setStatus").map(f => f.statusText)).toEqual(["new"]);
		expect(replayed.some(f => f.method === "setWidget")).toBe(true);
		expect(replayed.some(f => f.method === "setTitle")).toBe(true);
		expect(replayed.some(f => f.method === "notify" || f.method === "open_url" || f.method === "cancel")).toBe(false);
		expect(replayed.filter(f => uiRequestKind(String(f.method)) === "dialog").map(f => f.id)).toEqual(["keep", "future"]);
	});

	test("gives omp the highest sub-agent level any UI asked for, and sub-agent events only to UIs that asked", async () => {
		const manager = new ChatManager({ ompPath: FAKE_OMP, idleReapMs: 0 });
		const watcher = collector();
		const other = collector();
		const chat = await manager.open({ projectId: "p1", cwd: tmp, subscriber: watcher.subscriber });
		manager.subscribe(chat, other.subscriber);
		const level = async () => (await chat.process.call<{ level: string }>({ type: "get_subagent_level" })).level;

		await manager.setSubagentLevel(chat, other.subscriber, "progress");
		expect(await level()).toBe("progress");
		await manager.setSubagentLevel(chat, watcher.subscriber, "events");
		expect(await level()).toBe("events");
		// Lowering one UI keeps the level another still needs.
		await manager.setSubagentLevel(chat, other.subscriber, "off");
		expect(await level()).toBe("events");

		await chat.process.call({ type: "emit_subagent_event" });
		await until(() => other.frames().some(f => f.type === "notice" && f.message === "after-subagent-event"));
		expect(watcher.frames().some(f => f.type === "subagent_event")).toBe(true);
		expect(other.frames().some(f => f.type === "subagent_event")).toBe(false);

		// The watching UI leaves: omp drops back to what the rest asked for.
		manager.unsubscribeAll(watcher.subscriber);
		expect(chat.subagentLevel()).toBe("off");
		// omp itself got the downgrade (commands are handled in order).
		expect(await level()).toBe("off");
		await manager.setSubagentLevel(chat, other.subscriber, "progress");
		expect(await level()).toBe("progress");

		await manager.closeAll();
	});

	test("a chat whose socket left while it was opening is reaped, not leaked", async () => {
		const manager = new ChatManager({ ompPath: FAKE_OMP, idleReapMs: 50 });
		const gone: Subscriber = { connected: false, send: () => {} };
		const chat = await manager.open({ projectId: "p1", cwd: tmp, subscriber: gone });
		expect(chat.subscribers.size).toBe(0);
		await until(() => manager.get(chat.info.chatId) === undefined);
		await manager.closeAll();
	});

	test("reports a failed start without throwing", async () => {
		const manager = new ChatManager({ ompPath: join(tmp, "missing-omp") });
		const chat = await manager.open({ projectId: "p1", cwd: tmp });
		expect(chat.info.status).toBe("exited");
		expect(chat.info.error).toBeTruthy();
	});
});

describe("HTTP + WebSocket gateway", () => {
	let gateway: Gateway;
	const project = join(tmp, "project");

	beforeAll(async () => {
		mkdirSync(join(project, "src"), { recursive: true });
		writeFileSync(join(project, "src/a.ts"), "export const a = 1;\n");
		writeFileSync(join(tmp, "secret.txt"), "outside");
		gateway = await startGateway({ host: "127.0.0.1", port: 0, token: "tok", dataDir: tmp, ompPath: FAKE_OMP, idleReapMs: 0 });
	});
	afterAll(async () => {
		await gateway.stop();
	});

	const authed = { "x-gyre-token": "tok", "content-type": "application/json" };

	test("requires the token and a loopback Host header", async () => {
		expect((await fetch(`${gateway.url}/api/projects`)).status).toBe(401);
		expect((await fetch(`${gateway.url}/api/projects`, { headers: { ...authed, host: "evil.example" } })).status).toBe(403);
		expect((await fetch(`${gateway.url}/api/health`)).status).toBe(200);
	});

	test("projects, file listing and traversal protection", async () => {
		const bad = await fetch(`${gateway.url}/api/projects`, { method: "POST", headers: authed, body: JSON.stringify({ path: join(tmp, "nope") }) });
		expect(bad.status).toBe(400);
		const created = await (await fetch(`${gateway.url}/api/projects`, { method: "POST", headers: authed, body: JSON.stringify({ path: project }) })).json();
		expect(created.name).toBe("project");

		const list = await (await fetch(`${gateway.url}/api/fs/list?projectId=${created.id}&path=src`, { headers: authed })).json();
		expect(list.map((e: { name: string }) => e.name)).toEqual(["a.ts"]);
		const file = await (await fetch(`${gateway.url}/api/fs/read?projectId=${created.id}&path=src/a.ts`, { headers: authed })).json();
		expect(file.content).toContain("export const a");

		const escape = await fetch(`${gateway.url}/api/fs/read?projectId=${created.id}&path=../secret.txt`, { headers: authed });
		expect(escape.status).toBe(403);
	});

	test("websocket: rejects bad tokens, opens chats and forwards rpc", async () => {
		const bad = new WebSocket(`ws://127.0.0.1:${gateway.port}/ws`);
		const closed = new Promise<number>(resolve => (bad.onclose = e => resolve(e.code)));
		bad.onopen = () => bad.send(JSON.stringify({ t: "hello", token: "wrong" }));
		expect(await closed).toBe(4401);

		const registered = await (await fetch(`${gateway.url}/api/projects`, { method: "POST", headers: authed, body: JSON.stringify({ path: project }) })).json();
		const projects = [registered];
		const ws = new WebSocket(`ws://127.0.0.1:${gateway.port}/ws`);
		const messages: ServerMessage[] = [];
		ws.onmessage = e => messages.push(JSON.parse(String(e.data)));
		await new Promise(resolve => (ws.onopen = resolve));
		ws.send(JSON.stringify({ t: "hello", token: "tok" }));
		await until(() => messages.some(m => m.t === "welcome"));

		ws.send(JSON.stringify({ t: "open_chat", reqId: "o1", projectId: projects[0].id }));
		await until(() => messages.some(m => m.t === "result" && m.reqId === "o1"));
		const opened = messages.find(m => m.t === "result" && m.reqId === "o1");
		expect(opened && opened.t === "result" && opened.ok).toBe(true);
		const chatId = opened && opened.t === "result" && opened.ok ? (opened.data as { chatId: string }).chatId : "";

		ws.send(JSON.stringify({ t: "rpc", reqId: "r1", chatId, command: { type: "get_available_commands" } }));
		await until(() => messages.some(m => m.t === "result" && m.reqId === "r1"));
		const commands = messages.find(m => m.t === "result" && m.reqId === "r1");
		expect(commands && commands.t === "result" && commands.ok && (commands.data as { commands: unknown[] }).commands.length).toBe(1);

		ws.send(JSON.stringify({ t: "rpc", reqId: "r2", chatId, command: { type: "bogus" } }));
		await until(() => messages.some(m => m.t === "result" && m.reqId === "r2"));
		const failed = messages.find(m => m.t === "result" && m.reqId === "r2");
		expect(failed && failed.t === "result" && !failed.ok && failed.code).toBe("unknown_command");
		ws.close();
	});

	test("rewind validates the active branch, snapshots into the current pane, and publishes the new path", async () => {
		const registered = gateway.store.addProject("Rewind", project);
		const sessionPath = join(tmp, "rewind-history.json");
		const original = {
			...rewindHistory,
			entries: [...rewindHistory.entries, { ...rewindHistory.entries[2], id: "off-branch" }],
		};
		await Bun.write(sessionPath, JSON.stringify(original));
		const ws = new WebSocket(`ws://127.0.0.1:${gateway.port}/ws`);
		const inbox: ServerMessage[] = [];
		ws.onmessage = event => inbox.push(JSON.parse(String(event.data)));
		await new Promise(resolve => (ws.onopen = resolve));
		const send = (message: ClientMessage) => ws.send(JSON.stringify(message));
		const reply = async (reqId: string) => {
			const find = () => inbox.find(message => message.t === "result" && message.reqId === reqId);
			await until(() => Boolean(find()));
			return find();
		};
		const chatId = "chat-rewind";
		const open = (reqId: string) => send({ t: "open_chat", chatId, reqId, projectId: registered.id, sessionPath });
		const rpc = (reqId: string, type: string, payload = {}) => send({ t: "rpc", chatId, reqId, command: { type, ...payload } });
		const rewind = (reqId: string, entryId: string, leafId = rewindHistory.leafId) =>
			send({ t: "rewind_chat", chatId, reqId, entryId, leafId, sessionPath });
		try {
			send({ t: "hello", token: "tok" });
			await until(() => inbox.some(message => message.t === "welcome"));
			open("open");
			expect(await reply("open")).toMatchObject({ ok: true });

			rewind("latest", "second-reply");
			expect(await reply("latest")).toMatchObject({ ok: true, data: { outcome: "already_there" } });
			rewind("stale-tip", "first-reply", "first-reply");
			expect(await reply("stale-tip")).toMatchObject({ ok: false, code: "stale_rewind" });
			rewind("off-branch", "off-branch");
			expect(await reply("off-branch")).toMatchObject({ ok: false, code: "stale_rewind" });

			await Bun.write(sessionPath, JSON.stringify({ ...original, cancelRewind: true }));
			rewind("cancelled", "first-prompt");
			expect(await reply("cancelled")).toMatchObject({ ok: true, data: { outcome: "cancelled" } });
			await Bun.write(sessionPath, JSON.stringify(original));

			rpc("pending-turn", "prompt", { message: "busy" });
			await until(() => inbox.some(message => message.t === "frame" && message.frame.id === "ui1"));
			rewind("busy", "first-prompt");
			expect(await reply("busy")).toMatchObject({ ok: false, code: "session_busy" });
			send({ t: "ui_response", chatId, response: { id: "ui1", value: "Green" } });
			await until(() => inbox.some(message => message.t === "frame" && message.frame.type === "session_settled"));

			rewind("user", "second-prompt");
			rewind("duplicate", "first-prompt");
			rpc("blocked-prompt", "prompt", { message: "do not start" });
			expect(await reply("duplicate")).toMatchObject({ ok: false, code: "rewind_pending" });
			expect(await reply("blocked-prompt")).toMatchObject({ ok: false, code: "rewind_pending" });
			const data: RewindResult = { outcome: "rewound", draft: { text: "Second prompt", images: [rewindImage] } };
			expect(await reply("user")).toMatchObject({ ok: true, data });
			const changed = inbox.find(message => message.t === "chat" && message.chat.rewindRevision === 1);
			expect(changed).toMatchObject({ t: "chat", chat: { chatId, status: "ready" } });
			expect(changed?.t === "chat" && changed.chat.sessionPath).not.toBe(sessionPath);
			rpc("history", "get_messages");
			expect(await reply("history")).toMatchObject({ ok: true, data: { messages: rewindHistory.entries.slice(0, 2).map(entry => entry.message) } });

			send({ t: "close_chat", chatId });
			await until(() => !gateway.chats.get(chatId));
			open("resume");
			expect(await reply("resume")).toMatchObject({ ok: true });
			rpc("source", "get_entries");
			expect(await reply("source")).toMatchObject({ ok: true, data: original });
			rewind("assistant", "first-reply");
			expect(await reply("assistant")).toMatchObject({ ok: true, data: { outcome: "rewound" } });
			rpc("assistant-history", "get_messages");
			expect(await reply("assistant-history")).toMatchObject({ ok: true, data: { messages: rewindHistory.entries.slice(0, 2).map(entry => entry.message) } });
		} finally {
			ws.close();
		}
	}, 15_000);

	test("websocket: closing a chat while it is still opening stops its process; a newer open keeps it", async () => {
		const registered = await (await fetch(`${gateway.url}/api/projects`, { method: "POST", headers: authed, body: JSON.stringify({ path: project }) })).json();
		const ws = new WebSocket(`ws://127.0.0.1:${gateway.port}/ws`);
		const messages: ServerMessage[] = [];
		ws.onmessage = e => messages.push(JSON.parse(String(e.data)));
		await new Promise(resolve => (ws.onopen = resolve));
		ws.send(JSON.stringify({ t: "hello", token: "tok" }));
		await until(() => messages.some(m => m.t === "welcome"));
		const resultOf = async (reqId: string) => {
			await until(() => messages.some(m => m.t === "result" && m.reqId === reqId));
			return messages.find(m => m.t === "result" && m.reqId === reqId) as Extract<ServerMessage, { t: "result" }>;
		};

		// Closed before the open finished: nothing may keep running.
		ws.send(JSON.stringify({ t: "open_chat", reqId: "c1", projectId: registered.id, chatId: "cancel-me" }));
		ws.send(JSON.stringify({ t: "close_chat", chatId: "cancel-me" }));
		expect((await resultOf("c1")).ok).toBe(false);
		expect(gateway.chats.get("cancel-me")).toBeUndefined();

		// Closed, then opened again: the older open's cancellation must not stop the newer one.
		ws.send(JSON.stringify({ t: "open_chat", reqId: "c2", projectId: registered.id, chatId: "reopen-me" }));
		ws.send(JSON.stringify({ t: "close_chat", chatId: "reopen-me" }));
		ws.send(JSON.stringify({ t: "open_chat", reqId: "c3", projectId: registered.id, chatId: "reopen-me" }));
		await resultOf("c2");
		expect((await resultOf("c3")).ok).toBe(true);
		await until(() => gateway.chats.get("reopen-me")?.info.status === "ready");
		await Bun.sleep(100);
		expect(gateway.chats.get("reopen-me")?.info.status).toBe("ready");
		ws.close();
		await gateway.chats.close("reopen-me");
	});
});

// ---------------------------------------------------------------- settings, studio files, remote access

describe("omp config allowlist", () => {
	test("only UI-managed keys are allowed", () => {
		expect(configKeyAllowed("modelRoles")).toBe(true);
		expect(configKeyAllowed("modelRoles.smol")).toBe(true);
		expect(configKeyAllowed("task.agentModelOverrides")).toBe(true);
		expect(configKeyAllowed("mcp.enableProjectConfig")).toBe(true);
		expect(configKeyAllowed("enabledProviders")).toBe(true);
		expect(configKeyAllowed("task.maxConcurrency")).toBe(false);
		expect(configKeyAllowed("providers.openai.apiKey")).toBe(false);
		expect(configKeyAllowed("modelRolesX")).toBe(false);
	});
});

describe("Agent Studio files", () => {
	const agentDir = join(settingsTmp, "agent");
	const project = join(settingsTmp, "proj");

	test("frontmatter round-trips", () => {
		const text = renderAgentMarkdown({ name: "x", description: "Does x", tools: ["read", "grep"], model: "@smol", empty: "" }, "Be brief.");
		const parsed = parseAgentMarkdown(text);
		expect(parsed.frontmatter).toEqual({ name: "x", description: "Does x", tools: ["read", "grep"], model: "@smol" });
		expect(parsed.instructions.trim()).toBe("Be brief.");
	});

	test("save validates names and descriptions and confines files", () => {
		expect(() => saveAgent({ scope: "user", agentDir, name: "../evil", frontmatter: { description: "d" }, instructions: "" })).toThrow(StudioError);
		expect(() => saveAgent({ scope: "user", agentDir, name: "main", frontmatter: { description: "d" }, instructions: "" })).toThrow(/reserved/);
		expect(() => saveAgent({ scope: "user", agentDir, name: "ok", frontmatter: {}, instructions: "" })).toThrow(/description/);
		expect(() => saveAgent({ scope: "project", agentDir, name: "ok", frontmatter: { description: "d" }, instructions: "" })).toThrow(/projectId/);
		const saved = saveAgent({
			scope: "user",
			agentDir,
			name: "reviewer",
			frontmatter: { description: "Strict review", model: "@slow" },
			instructions: "Review hard.",
		});
		expect(saved.path).toBe(join(agentDir, "agents", "reviewer.md"));
		expect(readFileSync(saved.path ?? "", "utf8")).toContain('model: "@slow"');
	});

	test("rename removes the old file; list applies omp precedence", () => {
		saveAgent({ scope: "user", agentDir, name: "reviewer", frontmatter: { description: "Old" }, instructions: "" });
		expect(existsSync(join(agentDir, "agents", "reviewer.md"))).toBe(true);
		saveAgent({ scope: "user", agentDir, name: "reviewer2", previousName: "reviewer", frontmatter: { description: "Renamed" }, instructions: "" });
		expect(existsSync(join(agentDir, "agents", "reviewer.md"))).toBe(false);
		mkdirSync(project, { recursive: true });
		saveAgent({ scope: "project", agentDir, projectPath: project, name: "scout", frontmatter: { description: "Project scout" }, instructions: "" });
		const list = listAgents({
			agentDir,
			projectPath: project,
			bundled: [{ name: "scout", content: "---\nname: scout\ndescription: Bundled scout\n---\nbody" }],
		});
		const scouts = list.filter(a => a.name === "scout");
		expect(scouts.map(a => [a.scope, Boolean(a.shadowed)])).toEqual([
			["project", false],
			["bundled", true],
		]);
		expect(list.some(a => a.name === "reviewer2" && a.scope === "user")).toBe(true);
	});

	test("MCP servers: save, enable/disable, delete, preserving other keys", () => {
		mkdirSync(agentDir, { recursive: true });
		writeFileSync(join(agentDir, "mcp.json"), JSON.stringify({ $schema: "x", mcpServers: { keep: { type: "stdio", command: "keep" } } }));
		expect(() => saveMcp({ scope: "user", agentDir, name: "bad name", config: { command: "x" } })).toThrow(StudioError);
		expect(() => saveMcp({ scope: "user", agentDir, name: "web", config: { type: "http", url: "not a url" } })).toThrow(/url/);
		saveMcp({ scope: "user", agentDir, name: "gh", config: { command: "npx", args: ["-y", "gh-mcp"] } });
		setMcpEnabled({ scope: "user", agentDir, name: "gh", enabled: false });
		let list = listMcp(agentDir);
		expect(list.find(s => s.name === "gh")?.enabled).toBe(false);
		expect(list.find(s => s.name === "gh")?.config.type).toBe("stdio");
		setMcpEnabled({ scope: "user", agentDir, name: "gh", enabled: true });
		deleteMcp({ scope: "user", agentDir, name: "keep" });
		list = listMcp(agentDir);
		expect(list.map(s => [s.name, s.enabled])).toEqual([["gh", true]]);
		expect(JSON.parse(readFileSync(join(agentDir, "mcp.json"), "utf8")).$schema).toBe("x");
	});
});

describe("ChatManager: extensions, per-chat env and restart", () => {
	test("passes extensions and per-chat env to omp, and restarts on the same chat id", async () => {
		const manager = new ChatManager({
			ompPath: FAKE_OMP,
			extensions: ["/path/to/ext.ts"],
			envFor: chatId => ({ GYRE_PLAN_PREFS: `/prefs/${chatId}.json`, PLANNOTATOR_BROWSER: "none" }),
		});
		const messages: ServerMessage[] = [];
		const subscriber: Subscriber = { send: m => messages.push(m) };
		const chat = await manager.open({ projectId: "p", cwd: settingsTmp, chatId: "c1", subscriber });
		const env = await chat.process.call<{ planPrefs: string; browser: string; argv: string[] }>({ type: "get_env" });
		expect(env.planPrefs).toBe("/prefs/c1.json");
		expect(env.browser).toBe("none");
		expect(env.argv).toContain("-e");
		expect(env.argv).toContain("/path/to/ext.ts");
		const restarted = await manager.restart("c1");
		expect(restarted?.info.chatId).toBe("c1");
		expect(restarted?.info.status).toBe("ready");
		expect(restarted?.subscribers.has(subscriber)).toBe(true);
		expect(restarted?.process).not.toBe(chat.process);
		await manager.closeAll();
	});
});

class FakeCli extends OmpCli {
	store: Record<string, unknown> = { modelRoles: { smol: "a/b" } };
	override async configGet(key: string) {
		if (!configKeyAllowed(key)) return super.configGet(key);
		return this.store[key] ?? null;
	}
	override async configSet(key: string, value: unknown) {
		if (!configKeyAllowed(key)) return super.configSet(key, value);
		this.store[key] = value;
		return value;
	}
	override async agentDir() {
		return join(settingsTmp, "agent-gw");
	}
	override async bundledAgents() {
		return [];
	}
}

describe("Gateway: settings, plan prefs, remote access and terminals", () => {
	let gateway: Gateway;
	const web = join(settingsTmp, "web");
	const project = join(settingsTmp, "gwproject");
	const authed = { "x-gyre-token": "tok", "content-type": "application/json" };
	const cli = new FakeCli();

	beforeAll(async () => {
		mkdirSync(web, { recursive: true });
		mkdirSync(join(project, "src"), { recursive: true });
		writeFileSync(join(project, "src/a.ts"), "x");
		writeFileSync(join(web, "index.html"), "<html><head></head><body></body></html>");
		gateway = await startGateway({
			host: "127.0.0.1",
			port: 0,
			token: "tok",
			dataDir: relative(process.cwd(), join(settingsTmp, "data")),
			webDist: web,
			ompPath: FAKE_OMP,
			idleReapMs: 0,
			allowedHosts: ["laptop.tailnet.ts.net"],
			ompCli: cli,
		});
	});
	afterAll(async () => {
		await gateway.stop();
	});

	test("omp config: allowlisted keys read/write, others refused", async () => {
		const got = await (await fetch(`${gateway.url}/api/omp/config?key=modelRoles`, { headers: authed })).json();
		expect(got.value).toEqual({ smol: "a/b" });
		const put = await fetch(`${gateway.url}/api/omp/config`, {
			method: "PUT",
			headers: authed,
			body: JSON.stringify({ key: "modelRoles", value: { plan: "x/y" } }),
		});
		expect(put.status).toBe(200);
		expect(cli.store.modelRoles).toEqual({ plan: "x/y" });
		const refused = await fetch(`${gateway.url}/api/omp/config?key=providers.openai.apiKey`, { headers: authed });
		expect(refused.status).toBe(403);
	});

	test("feature switches: booleans only, merged, mirrored to the file omp reads", async () => {
		expect(await (await fetch(`${gateway.url}/api/features`, { headers: authed })).json()).toEqual({ openui: false });
		const bad = await fetch(`${gateway.url}/api/features`, { method: "PUT", headers: authed, body: JSON.stringify({ openui: "yes" }) });
		expect(bad.status).toBe(400);
		const on = await fetch(`${gateway.url}/api/features`, { method: "PUT", headers: authed, body: JSON.stringify({ openui: true, unknown: true }) });
		expect(await on.json()).toEqual({ openui: true });
		expect(await (await fetch(`${gateway.url}/api/features`, { headers: authed })).json()).toEqual({ openui: true });
		const created = await (await fetch(`${gateway.url}/api/projects`, { method: "POST", headers: authed, body: JSON.stringify({ path: project }) })).json();
		const chat = await gateway.chats.open({ projectId: created.id, cwd: project, chatId: "features-chat" });
		const env = await chat.process.call<{ features: string }>({ type: "get_env" });
		expect(env.features).toBe(join(settingsTmp, "data", "features.json"));
		expect(JSON.parse(readFileSync(env.features, "utf8"))).toEqual({ openui: true });
		await fetch(`${gateway.url}/api/features`, { method: "PUT", headers: authed, body: JSON.stringify({ openui: false }) });
		// The same file, rewritten in place: a running omp sees the change on its next turn.
		expect(JSON.parse(readFileSync(env.features, "utf8"))).toEqual({ openui: false });
		await gateway.chats.close("features-chat");
	});

	test("plan prefs are sanitized and reach the chat's omp process", async () => {
		const bad = await (
			await fetch(`${gateway.url}/api/chats/c9/plan-prefs`, { method: "PUT", headers: authed, body: JSON.stringify({ role: "../x", context: "weird" }) })
		).json();
		expect(bad).toEqual({ role: "default", context: "compact" });
		const good = await (
			await fetch(`${gateway.url}/api/chats/c9/plan-prefs`, { method: "PUT", headers: authed, body: JSON.stringify({ role: "slow", context: "fresh" }) })
		).json();
		expect(good).toEqual({ role: "slow", context: "fresh" });
		const created = await (await fetch(`${gateway.url}/api/projects`, { method: "POST", headers: authed, body: JSON.stringify({ path: project }) })).json();
		const chat = await gateway.chats.open({ projectId: created.id, cwd: project, chatId: "c9" });
		const env = await chat.process.call<{ planPrefs: string; inbox: string }>({ type: "get_env" });
		expect(JSON.parse(readFileSync(env.planPrefs, "utf8"))).toEqual({ role: "slow", context: "fresh" });
		expect(env.inbox).toBe("0");
		const stat = await (
			await fetch(`${gateway.url}/api/fs/stat`, {
				method: "POST",
				headers: authed,
				body: JSON.stringify({ projectId: created.id, paths: ["src/a.ts", "src", "nope.ts", "../secret"] }),
			})
		).json();
		expect(stat).toEqual({ "src/a.ts": "file", src: "dir" });
	});

	test("agents and kv endpoints", async () => {
		const saved = await fetch(`${gateway.url}/api/agents`, {
			method: "PUT",
			headers: authed,
			body: JSON.stringify({ scope: "user", name: "helper", frontmatter: { description: "Helps" }, instructions: "Help." }),
		});
		expect(saved.status).toBe(200);
		const list = await (await fetch(`${gateway.url}/api/agents`, { headers: authed })).json();
		expect(list.map((a: { name: string }) => a.name)).toContain("helper");
		const invalid = await fetch(`${gateway.url}/api/agents`, {
			method: "PUT",
			headers: authed,
			body: JSON.stringify({ scope: "user", name: "a b", frontmatter: { description: "x" } }),
		});
		expect(invalid.status).toBe(400);
		await fetch(`${gateway.url}/api/kv/ui.agentDrafts`, { method: "PUT", headers: authed, body: JSON.stringify({ a: 1 }) });
		expect(await (await fetch(`${gateway.url}/api/kv/ui.agentDrafts`, { headers: authed })).json()).toEqual({ a: 1 });
		expect((await fetch(`${gateway.url}/api/kv/settings`, { headers: authed })).status).toBe(404);
	});

	test("kv conditional writes: If-Match succeeds on the read version and refuses a changed record", async () => {
		const url = `${gateway.url}/api/kv/ui.condTest`;
		const missing = await fetch(url, { headers: authed });
		expect(missing.headers.get("etag")).toBe('"absent"');
		const created = await fetch(url, { method: "PUT", headers: { ...authed, "if-match": '"absent"' }, body: JSON.stringify({ a: 1 }) });
		expect(created.status).toBe(200);
		const read = await fetch(url, { headers: authed });
		const etag = read.headers.get("etag") ?? "";
		expect(etag).toBe(created.headers.get("etag") ?? "");
		// Someone else writes in between.
		await fetch(url, { method: "PUT", headers: authed, body: JSON.stringify({ a: 2 }) });
		const stale = await fetch(url, { method: "PUT", headers: { ...authed, "if-match": etag }, body: JSON.stringify({}) });
		expect(stale.status).toBe(412);
		expect(await (await fetch(url, { headers: authed })).json()).toEqual({ a: 2 });
	});

	test("remote access: allowed hosts, no token in the page, login cookie", async () => {
		// Remote host name: allowed, but the page carries no token.
		const page = await (await fetch(`${gateway.url}/`, { headers: { host: "laptop.tailnet.ts.net" } })).text();
		expect(page).not.toContain('"tok"');
		expect(page).toContain('"remote":true');
		expect((await fetch(`${gateway.url}/`, { headers: { host: "evil.example" } })).status).toBe(403);
		// Local page gets the token.
		expect(await (await fetch(`${gateway.url}/`)).text()).toContain('"token":"tok"');
		// Login exchanges the token for a cookie that authorizes the API and the page.
		expect((await fetch(`${gateway.url}/api/login`, { method: "POST", body: JSON.stringify({ token: "nope" }) })).status).toBe(401);
		const login = await fetch(`${gateway.url}/api/login`, { method: "POST", body: JSON.stringify({ token: "tok" }) });
		const cookie = login.headers.get("set-cookie") ?? "";
		expect(cookie).toContain("HttpOnly");
		const pair = cookie.split(";")[0] ?? "";
		expect((await fetch(`${gateway.url}/api/projects`, { headers: { cookie: pair } })).status).toBe(200);
		const remotePage = await (await fetch(`${gateway.url}/`, { headers: { host: "laptop.tailnet.ts.net", cookie: pair } })).text();
		expect(remotePage).toContain('"token":"tok"');
	});

	test("terminals survive detach and replay scrollback on reattach", async () => {
		const registered = await (await fetch(`${gateway.url}/api/projects`, { method: "POST", headers: authed, body: JSON.stringify({ path: project }) })).json();
		const projects = [registered];
		const ws = new WebSocket(`ws://127.0.0.1:${gateway.port}/ws`);
		const inbox: ServerMessage[] = [];
		ws.onmessage = e => inbox.push(JSON.parse(String(e.data)));
		await new Promise(resolve => (ws.onopen = resolve));
		ws.send(JSON.stringify({ t: "hello", token: "tok" }));
		await until(() => inbox.some(m => m.t === "welcome"));
		ws.send(JSON.stringify({ t: "pty_open", reqId: "p1", projectId: projects[0].id, cols: 80, rows: 20, key: "pane-1" }));
		await until(() => inbox.some(m => m.t === "result" && m.reqId === "p1"));
		const first = inbox.find(m => m.t === "result" && m.reqId === "p1") as { data: { ptyId: string; reused: boolean } };
		expect(first.data.reused).toBe(false);
		ws.send(JSON.stringify({ t: "pty_input", ptyId: first.data.ptyId, data: "printf 'gy-%s\\n' 42\n" }));
		await until(() => inbox.some(m => m.t === "pty_data" && m.data.includes("gy-42")));
		ws.send(JSON.stringify({ t: "pty_detach", ptyId: first.data.ptyId }));
		inbox.length = 0;
		ws.send(JSON.stringify({ t: "pty_open", reqId: "p2", projectId: projects[0].id, cols: 100, rows: 20, key: "pane-1" }));
		await until(() => inbox.some(m => m.t === "result" && m.reqId === "p2"));
		const second = inbox.find(m => m.t === "result" && m.reqId === "p2") as { data: { ptyId: string; reused: boolean; cols: number } };
		expect(second.data).toMatchObject({ ptyId: first.data.ptyId, reused: true, cols: 80 });
		await until(() => inbox.some(m => m.t === "pty_data" && m.data.includes("gy-42")));
		const listed = await (await fetch(`${gateway.url}/api/ptys`, { headers: authed })).json();
		expect(listed.map((p: { key: string }) => p.key)).toContain("pane-1");
		ws.send(JSON.stringify({ t: "pty_close", ptyId: first.data.ptyId }));
		await until(() => inbox.some(m => m.t === "pty_exit"));
		ws.close();
	});
});
