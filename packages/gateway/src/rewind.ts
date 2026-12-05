import { activeBranch, type PromptImage, type RewindHistory, type RewindResult, type RewindTarget } from "@gyre/protocol";
import type { Chat } from "./chats";
import { OmpCommandError } from "./omp-process";

interface RewindState {
	sessionFile?: string;
	isSettled?: boolean;
	isStreaming?: boolean;
	isCompacting?: boolean;
}

function rewindError(message: string, code: string): OmpCommandError {
	return new OmpCommandError(message, "rewind_chat", code);
}

function draftImages(content: unknown): PromptImage[] {
	return Array.isArray(content)
		? content.filter(
				(block): block is PromptImage =>
					block?.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string",
			)
		: [];
}

async function syncRewoundSession(chat: Chat, originalPath: string): Promise<boolean> {
	const state = await chat.process.call<RewindState>({ type: "get_state" });
	if (!state.sessionFile || state.sessionFile === originalPath) return false;
	chat.setInfo({ sessionPath: state.sessionFile, rewindRevision: (chat.info.rewindRevision ?? 0) + 1 });
	return true;
}

/** Run omp's session transition in the existing pane's process. */
export async function rewindChat(chat: Chat, target: RewindTarget): Promise<RewindResult> {
	if (chat.rewinding) throw rewindError("A rewind is already in progress.", "rewind_pending");
	const busy = () => rewindError("Wait for the agent to finish, or stop it before rewinding.", "session_busy");
	if (chat.busy || chat.rpcWrites > 0) throw busy();
	const stale = () => rewindError("The conversation changed. Select a message again.", "stale_rewind");
	if (chat.info.sessionPath !== target.sessionPath) throw stale();

	chat.rewinding = true;
	try {
		const history = await chat.process.call<RewindHistory<{ role: string; content?: unknown; synthetic?: boolean }>>({ type: "get_entries" }, 60_000);
		if (history.leafId !== target.leafId) throw stale();
		const entry = activeBranch(history).find(item => item.id === target.entryId);
		const message = entry?.type === "message" ? entry.message : undefined;
		if (!message || message.synthetic || (message.role !== "user" && message.role !== "assistant")) throw stale();
		if (!(await Bun.file(target.sessionPath).exists())) {
			throw rewindError("This conversation has not been saved yet.", "unsaved_session");
		}
		const state = await chat.process.call<RewindState>({ type: "get_state" });
		if (state.sessionFile !== target.sessionPath) throw stale();
		if (state.isSettled !== true || state.isStreaming || state.isCompacting || chat.busy) throw busy();
		if (message.role === "assistant" && target.entryId === history.leafId) return { outcome: "already_there" };

		const command = { type: message.role === "user" ? "branch" : "fork", entryId: target.entryId };
		let result: { cancelled?: boolean; text?: string };
		try {
			result = await chat.process.call<typeof result>(command, 120_000);
		} catch (error) {
			// A hook or transport failure can be reported after omp changes sessions.
			await syncRewoundSession(chat, target.sessionPath).catch(() => undefined);
			throw error;
		}
		if (result.cancelled) return { outcome: "cancelled" };
		if (!(await syncRewoundSession(chat, target.sessionPath).catch(() => syncRewoundSession(chat, target.sessionPath)))) {
			throw rewindError("omp did not open a new session.", "rewind_failed");
		}
		return {
			outcome: "rewound",
			draft: message.role === "user" ? { text: result.text ?? "", images: draftImages(message.content) } : undefined,
		};
	} finally {
		chat.rewinding = false;
	}
}
