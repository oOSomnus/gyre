import { activeBranch, type RewindEntry, type RewindHistory, type RewindTarget } from "@gyre/protocol";
import { gateway } from "../lib/gateway";
import { type AgentMessage, textOf } from "../lib/omp";
import { useApp } from "./app";
import { type ChatState, useChats } from "./chats";

type MessageEntry = RewindEntry<AgentMessage> & { message: AgentMessage };

export function rewindUnavailable(chat: ChatState | undefined): string | undefined {
	if (chat?.rewindPending) return "A rewind is already in progress.";
	if (chat?.busy) return "Wait for the agent to finish, or stop it before rewinding.";
	if (chat?.info.status !== "ready" || !chat.info.sessionPath) return "This chat has no saved session to rewind.";
	if (!chat.historyLoaded) return "Wait for the conversation to finish loading.";
}

function notice(chatId: string, message: string, level: "info" | "error"): void {
	useChats.getState().apply(chatId, { type: "notice", message, level });
}

export function openRewindPicker(chatId: string): void {
	useApp.getState().revealPane(chatId);
	const reason = rewindUnavailable(useChats.getState().chats[chatId]);
	if (reason) notice(chatId, reason, "error");
	else useChats.getState().patch(chatId, { rewindPickerOpen: true });
}

export async function readRewindChoices(chatId: string) {
	const chat = useChats.getState().chats[chatId];
	const sessionPath = chat?.info.sessionPath;
	if (!sessionPath) throw new Error("This chat has no saved session to rewind.");
	const history = await gateway.rpc<RewindHistory<AgentMessage>>(chatId, { type: "get_entries" }, 60_000);
	const current = useChats.getState().chats[chatId]?.info;
	if (current?.generation !== chat.info.generation || current?.sessionPath !== sessionPath) {
		throw new Error("The conversation changed. Select a message again.");
	}
	const entries = activeBranch(history).filter(
		(entry): entry is MessageEntry =>
			entry.type === "message" && !entry.message?.synthetic && (entry.message?.role === "user" || entry.message?.role === "assistant"),
	);
	return { sessionPath, leafId: history.leafId, entries };
}

async function performRewind(chatId: string, select: () => RewindTarget | Promise<RewindTarget>): Promise<void> {
	const store = useChats.getState();
	const reason = rewindUnavailable(store.chats[chatId]);
	if (reason) {
		notice(chatId, reason, "error");
		return;
	}
	const generation = store.chats[chatId]?.info.generation;
	const isCurrent = () => {
		const current = useChats.getState().chats[chatId];
		return current && current.info.generation === generation;
	};
	store.patch(chatId, { rewindPending: true, rewindPickerOpen: false });
	try {
		const target = await select();
		if (!isCurrent()) throw new Error("The conversation changed. Select a message again.");
		const result = await gateway.rewindChat(chatId, target);
		if (!isCurrent()) return;
		if (result.outcome === "rewound") {
			if (result.draft) store.patch(chatId, { editorInject: { ...result.draft, nonce: Date.now() } });
			notice(chatId, "Rewound. The original conversation is in Sessions.", "info");
		} else {
			notice(chatId, result.outcome === "cancelled" ? "Rewind was cancelled by an extension." : "You’re already at this message.", "info");
		}
	} catch (error) {
		if (isCurrent()) notice(chatId, (error as Error).message, "error");
	} finally {
		if (isCurrent()) store.patch(chatId, { rewindPending: false });
	}
}

export function rewindToEntry(chatId: string, target: RewindTarget): Promise<void> {
	return performRewind(chatId, () => target);
}

export function rewindAtMessage(chatId: string, message: AgentMessage): Promise<void> {
	return performRewind(chatId, async () => {
		const { entries, leafId, sessionPath } = await readRewindChoices(chatId);
		const matches = entries.filter(entry => entry.message.role === message.role && entry.message.timestamp === message.timestamp);
		const exact = matches.length === 1 ? matches : matches.filter(entry => textOf(entry.message.content) === textOf(message.content));
		const entry = exact.length === 1 ? exact[0] : undefined;
		if (!entry || !leafId) throw new Error("Could not identify this message in the saved conversation. Choose it with /rewind.");
		return { sessionPath, leafId, entryId: entry.id };
	});
}
