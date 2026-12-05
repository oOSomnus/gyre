/**
 * Chat registry: one omp process per open chat, fan-out of its frames to
 * subscribed UI connections, and replay of state a reconnecting UI needs.
 */
import { type ChatInfo, type OmpFrame, type ServerMessage, uiRequestKind } from "@gyre/protocol";
import { sanitize } from "./console-ui";
import { OmpProcess, type OmpProcessOptions, type OmpResponse } from "./omp-process";

export interface Subscriber {
	send(message: ServerMessage): void;
	connected?: boolean;
}

export interface ChatManagerOptions {
	ompPath?: string;
	/** Extra omp CLI args for every chat (e.g. `--no-session` in tests). */
	ompArgs?: string[];
	/** Stop a chat this long after its last subscriber leaves, unless the agent is busy. */
	idleReapMs?: number;
	createProcess?: (options: OmpProcessOptions) => OmpProcess;
	/** omp extensions loaded into every chat (`-e <path>`), e.g. Gyre's plan-mode extension. */
	extensions?: string[];
	/** Extra environment for a chat's omp process. */
	envFor?: (chatId: string) => Record<string, string | undefined>;
	/** Called when a chat's omp process exits, with its stderr tail. */
	onExit?: (code: number | null, stderrTail: string) => void;
	/** Lifecycle log lines. */
	log?: (line: string) => void;
}

/** omp's sub-agent subscription levels, lowest first. */
export const SUBAGENT_LEVELS = ["off", "progress", "events"] as const;
export type SubagentLevel = (typeof SUBAGENT_LEVELS)[number];
export function isSubagentLevel(value: unknown): value is SubagentLevel {
	return SUBAGENT_LEVELS.includes(value as SubagentLevel);
}

/** Frames whose latest value a late subscriber should receive. */
const STICKY_FRAME_TYPES = new Set(["available_commands_update", "session_info_update", "config_update"]);

export class Chat {
	readonly subscribers = new Set<Subscriber>();
	/** Unanswered dialog requests, replayed to new subscribers. */
	readonly pendingUi = new Map<string, OmpFrame>();
	/** Latest value of sticky frames and presentation state (status/widgets/title). */
	readonly sticky = new Map<string, OmpFrame>();
	/**
	 * The sub-agent level each UI asked for. omp has one level per process, so it
	 * gets the highest; `subagent_event` frames (every sub-agent token) go only to
	 * the UIs that asked for `events`.
	 */
	readonly subagentLevels = new Map<Subscriber, SubagentLevel>();
	busy = false;
	rewinding = false;
	rpcWrites = 0;
	reapTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(
		public info: ChatInfo,
		readonly process: OmpProcess,
	) {}

	broadcast(message: ServerMessage): void {
		const eventsOnly = message.t === "frame" && message.frame.type === "subagent_event";
		for (const subscriber of this.subscribers) {
			if (eventsOnly && this.subagentLevels.get(subscriber) !== "events") continue;
			try {
				subscriber.send(message);
			} catch {
				this.subscribers.delete(subscriber);
				this.subagentLevels.delete(subscriber);
			}
		}
	}

	/** The highest level any UI asked for, `off` when none did. */
	subagentLevel(): SubagentLevel {
		let index = 0;
		for (const level of this.subagentLevels.values()) index = Math.max(index, SUBAGENT_LEVELS.indexOf(level));
		return SUBAGENT_LEVELS[index] ?? "off";
	}

	setInfo(patch: Partial<ChatInfo>): void {
		this.info = { ...this.info, ...patch };
		this.broadcast({ t: "chat", chat: this.info });
	}

	trackFrame(frame: OmpFrame): void {
		switch (frame.type) {
			case "agent_start":
				if (!this.busy) {
					this.busy = true;
					this.setInfo({ busy: true });
				}
				break;
			case "session_settled":
				if (this.busy) {
					this.busy = false;
					this.setInfo({ busy: false });
				}
				break;
			case "extension_ui_request": {
				const method = String(frame.method);
				const kind = uiRequestKind(method);
				if (kind === "dialog") this.pendingUi.set(String(frame.id), frame);
				else if (kind === "cancel") this.pendingUi.delete(String(frame.targetId));
				// Presentation state a late subscriber needs; one-shot updates (notify, open_url, …) are not replayed.
				else if (method === "setStatus") this.sticky.set(`status:${String(frame.statusKey)}`, frame);
				else if (method === "setWidget") this.sticky.set(`widget:${String(frame.widgetKey)}`, frame);
				else if (method === "setTitle") this.sticky.set("title", frame);
				break;
			}
			default:
				if (STICKY_FRAME_TYPES.has(frame.type)) this.sticky.set(frame.type, frame);
		}
	}

	replayTo(subscriber: Subscriber): void {
		subscriber.send({ t: "chat_replay", chat: this.info });
		for (const frame of this.sticky.values()) subscriber.send({ t: "frame", chatId: this.info.chatId, frame });
		for (const frame of this.pendingUi.values()) subscriber.send({ t: "frame", chatId: this.info.chatId, frame });
	}
}

export class ChatManager {
	readonly chats = new Map<string, Chat>();
	stopping = false;

	constructor(private readonly options: ChatManagerOptions = {}) {}

	get(chatId: string): Chat | undefined {
		return this.chats.get(chatId);
	}

	/**
	 * Open (or reattach to) a chat. A new chat spawns omp in `cwd`; when
	 * `sessionPath` is given it switches to that persisted session.
	 */
	async open(params: { projectId: string; cwd: string; chatId?: string; sessionPath?: string; subscriber?: Subscriber }): Promise<Chat> {
		if (this.stopping) throw new Error("gateway is shutting down");
		const existing = params.chatId ? this.chats.get(params.chatId) : undefined;
		if (existing && existing.info.status !== "exited") {
			if (params.subscriber) this.subscribe(existing, params.subscriber);
			return existing;
		}

		const chatId = params.chatId ?? crypto.randomUUID();
		let chat!: Chat;
		const extensionArgs = (this.options.extensions ?? []).flatMap(path => ["-e", path]);
		const processOptions: OmpProcessOptions = {
			cwd: params.cwd,
			ompPath: this.options.ompPath,
			args: [...extensionArgs, ...(this.options.ompArgs ?? [])],
			env: this.options.envFor?.(chatId),
			onFrame: frame => {
				chat.trackFrame(frame);
				chat.broadcast({ t: "frame", chatId, frame });
			},
			onExit: (code, stderrTail) => {
				this.options.onExit?.(code, stderrTail);
				// close() removes the chat first and logs its own line.
				if (!this.stopping && chat.info.status === "ready" && this.chats.get(chatId) === chat) {
					// Plain mode prints this line as is: strip escape sequences and controls like the console does.
					const reason = code === 0 ? "" : `: ${sanitize(stderrTail).trim().split("\n").at(-1) ?? ""}`;
					this.options.log?.(`Chat ${chatId.slice(0, 8)} exited (code ${code ?? "?"})${reason}`);
				}
				chat.busy = false;
				chat.pendingUi.clear();
				chat.setInfo({
					status: "exited",
					busy: false,
					error: code === 0 ? undefined : `omp exited with code ${code}\n${stderrTail.slice(-4000)}`,
				});
			},
		};
		const process = this.options.createProcess?.(processOptions) ?? new OmpProcess(processOptions);
		chat = new Chat(
			{
				chatId,
				projectId: params.projectId,
				cwd: params.cwd,
				status: "starting",
				sessionPath: params.sessionPath,
				startedAt: Date.now(),
				generation: crypto.randomUUID(),
				busy: false,
			},
			process,
		);
		this.chats.set(chatId, chat);
		if (params.subscriber) this.subscribe(chat, params.subscriber);
		chat.broadcast({ t: "chat", chat: chat.info });

		try {
			await process.start();
			// Let the `ask` tool surface structured questions instead of degrading to plain selects.
			await process.send({ type: "set_ask_dialog", enabled: true }).catch(() => undefined);
			if (params.sessionPath) {
				await process.call({ type: "switch_session", sessionPath: params.sessionPath }, 120_000);
			}
			const state = await process.call<{ sessionFile?: string }>({ type: "get_state" }).catch(() => undefined);
			if (!process.running || this.stopping) throw new Error("omp exited during initialization");
			chat.setInfo({ status: "ready", sessionPath: state?.sessionFile ?? params.sessionPath, error: undefined });
			this.options.log?.(`Chat ${chatId.slice(0, 8)} started in ${params.cwd}`);
		} catch (error) {
			chat.setInfo({ status: "exited", error: error instanceof Error ? error.message : String(error) });
			if (!this.stopping) this.options.log?.(`Chat ${chatId.slice(0, 8)} failed to start: ${error instanceof Error ? error.message : String(error)}`);
			await process.stop().catch(() => undefined);
		}
		return chat;
	}

	subscribe(chat: Chat, subscriber: Subscriber): void {
		if (chat.reapTimer) {
			clearTimeout(chat.reapTimer);
			chat.reapTimer = null;
		}
		if (subscriber.connected === false) {
			// The socket left while this chat was opening: reap it like any unwatched chat,
			// so a reload can still reattach in time but the process cannot leak.
			if (chat.subscribers.size === 0) this.#scheduleReap(chat);
			return;
		}
		chat.subscribers.add(subscriber);
		chat.info = { ...chat.info, subscribers: chat.subscribers.size };
		chat.replayTo(subscriber);
	}

	unsubscribeAll(subscriber: Subscriber): void {
		subscriber.connected = false;
		for (const chat of this.chats.values()) {
			if (chat.subagentLevels.delete(subscriber) && chat.process.running) void this.#applySubagentLevel(chat).catch(() => undefined);
			if (!chat.subscribers.delete(subscriber)) continue;
			chat.info = { ...chat.info, subscribers: chat.subscribers.size };
			if (chat.subscribers.size === 0) this.#scheduleReap(chat);
		}
	}

	/**
	 * Restart a chat's omp process on the same session file (e.g. after MCP or
	 * extension config changes, which omp does not hot-reload). Subscribers stay attached.
	 */
	async restart(chatId: string): Promise<Chat | undefined> {
		const chat = this.chats.get(chatId);
		if (!chat) return undefined;
		if (chat.rewinding) throw new Error("Wait for Rewind to finish before restarting this chat.");
		const state = await chat.process.call<{ sessionFile?: string }>({ type: "get_state" }).catch(() => undefined);
		// Closed or replaced while reading state: never reopen or touch the replacement.
		if (this.chats.get(chatId) !== chat) return this.chats.get(chatId);
		if (chat.rewinding) throw new Error("Wait for Rewind to finish before restarting this chat.");
		if (state) chat.info.sessionPath = state.sessionFile;
		const { projectId, cwd, sessionPath } = chat.info;
		await this.close(chatId);
		const subscribers = [...chat.subscribers];
		chat.subscribers.clear();
		const next = await this.open({ projectId, cwd, chatId, sessionPath });
		for (const subscriber of subscribers) if (subscriber.connected !== false) this.subscribe(next, subscriber);
		if (next.subscribers.size === 0) this.#scheduleReap(next);
		return next;
	}

	async close(chatId: string): Promise<void> {
		const chat = this.chats.get(chatId);
		if (!chat) return;
		this.chats.delete(chatId);
		if (chat.reapTimer) clearTimeout(chat.reapTimer);
		if (!this.stopping && chat.info.status !== "exited") this.options.log?.(`Chat ${chatId.slice(0, 8)} stopped`);
		await chat.process.stop();
	}

	async closeAll(): Promise<void> {
		this.stopping = true;
		await Promise.allSettled([...this.chats.keys()].map(id => this.close(id)));
	}

	/** Record the sub-agent level one UI wants and give omp the highest any UI wants. */
	setSubagentLevel(chat: Chat, subscriber: Subscriber, level: SubagentLevel, timeoutMs?: number): Promise<OmpResponse> {
		if (subscriber.connected !== false) chat.subagentLevels.set(subscriber, level);
		return this.#applySubagentLevel(chat, timeoutMs);
	}

	#applySubagentLevel(chat: Chat, timeoutMs?: number): Promise<OmpResponse> {
		return chat.process.send({ type: "set_subagent_subscription", level: chat.subagentLevel() }, timeoutMs);
	}

	/** Called after a UI answers a dialog so it is not replayed again. */
	resolveUi(chat: Chat, requestId: string): void {
		chat.pendingUi.delete(requestId);
	}

	#scheduleReap(chat: Chat): void {
		const delay = this.options.idleReapMs ?? 10 * 60_000;
		if (delay <= 0) return;
		chat.reapTimer = setTimeout(() => {
			chat.reapTimer = null;
			if (this.chats.get(chat.info.chatId) !== chat || chat.subscribers.size > 0) return;
			if (chat.busy) {
				this.#scheduleReap(chat);
				return;
			}
			void this.close(chat.info.chatId);
		}, delay);
	}
}
