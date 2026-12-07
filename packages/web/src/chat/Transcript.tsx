/** Transcript rendering shared by a chat and a sub-agent's live view. */
import { ArrowDown } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { AgentMessage } from "../lib/omp";
import { textOf } from "../lib/omp";
import type { ToolExecution, TranscriptItem } from "../store/session-events";
import { assistantBlocks, assistantFailure, AssistantMessage, type CardDisclosure, CommandOutputCard, EventRow, GenericMessage, NoticeCard, UserCard, visibleAssistantBlock } from "./Cards";
import { isPlanSubmitAbort } from "./planAbort";

/** Items to show: tool results render inside their tool card, not on their own. */
export function visibleTranscriptItems(items: TranscriptItem[], toolResults: Record<string, AgentMessage>): TranscriptItem[] {
	return items.filter(item => !(item.kind === "message" && item.message.role === "toolResult" && item.message.toolCallId && toolResults[item.message.toolCallId]));
}

function latestTranscriptCard(items: TranscriptItem[], toolResults: Record<string, AgentMessage>): string | undefined {
	for (let index = items.length - 1; index >= 0; index--) {
		const item = items[index];
		if (!item) continue;
		if (item.kind === "command_output") return `${item.key}:card`;
		if (item.kind !== "message") continue;
		const { message } = item;
		if (message.role === "user" && message.synthetic && !textOf(message.content)) continue;
		if (message.role !== "assistant") return `${item.key}:card`;
		if (assistantFailure(message, isPlanSubmitAbort(items, index, toolResults)) !== undefined) return `${item.key}:failure`;
		const blocks = assistantBlocks(message);
		for (let i = blocks.length - 1; i >= 0; i--) {
			if (visibleAssistantBlock(blocks[i], !!item.streaming && i === blocks.length - 1)) return `${item.key}:${i}`;
		}
	}
}

export function TranscriptItems({
	items,
	toolExec,
	toolResults,
	chatId,
	readOnly,
}: {
	/** Already filtered with {@link visibleTranscriptItems}. */
	items: TranscriptItem[];
	toolExec: Record<string, ToolExecution>;
	toolResults: Record<string, AgentMessage>;
	chatId?: string;
	/** A sub-agent's transcript: no message actions that would act on `chatId`'s own session. */
	readOnly?: boolean;
}) {
	const latestCard = latestTranscriptCard(items, toolResults);
	const [inspection, setInspection] = useState<{ latestCard: string | undefined; card: string } | null>(null);
	if (inspection && inspection.latestCard !== latestCard) setInspection(null);
	const disclosureFor = useCallback((id: string): CardDisclosure => {
		if (id === latestCard) return { open: true };
		const open = inspection?.latestCard === latestCard && inspection?.card === id;
		return { open, toggle: () => setInspection(open ? null : { latestCard, card: id }) };
	}, [latestCard, inspection]);

	// Only the newest reply's OpenUI blocks take actions: an older one's buttons would answer a stale question.
	let latestReply = -1;
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i];
		if (item?.kind !== "message") continue;
		if (item.message.role === "user") break;
		if (item.message.role === "assistant") {
			latestReply = i;
			break;
		}
	}
	return (
		<>
			{items.map((item, index) => {
				switch (item.kind) {
					case "message": {
						const m = item.message;
						if (m.role === "user") return <UserCard key={item.key} message={m} chatId={chatId} readOnly={readOnly} disclosure={disclosureFor(`${item.key}:card`)} />;
						if (m.role === "assistant")
							return (
								<AssistantMessage
									key={item.key}
									itemKey={item.key}
									message={m}
									streaming={!!item.streaming}
									toolExec={toolExec}
									toolResults={toolResults}
									chatId={chatId}
									readOnly={readOnly}
									interactive={!readOnly && index === latestReply}
									failure={assistantFailure(m, isPlanSubmitAbort(items, index, toolResults))}
									disclosureFor={disclosureFor}
								/>
							);
						return <GenericMessage key={item.key} message={m} disclosure={disclosureFor(`${item.key}:card`)} />;
					}
					case "command_output":
						return <CommandOutputCard key={item.key} text={item.text} ts={item.ts} disclosure={disclosureFor(`${item.key}:card`)} />;
					case "notice":
						return <NoticeCard key={item.key} item={item} />;
					case "event":
						return <EventRow key={item.key} label={item.label} detail={item.detail} />;
					default:
						return null;
				}
			})}
		</>
	);
}

/** Keep a scroller pinned to the bottom while the reader is near it. */
export function useStickToBottom() {
	const scroller = useRef<HTMLDivElement>(null);
	const [stick, setStick] = useState(true);
	const onScroll = useCallback(() => {
		const el = scroller.current;
		if (!el) return;
		setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
	}, []);
	useLayoutEffect(() => {
		const el = scroller.current;
		if (el && stick) el.scrollTop = el.scrollHeight;
	});
	const toLatest = useCallback(() => {
		setStick(true);
		scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
	}, []);
	return { scroller, onScroll, stick, toLatest };
}

/** The "Latest" button shown while scrolled up. */
export function LatestButton({ onClick }: { onClick: () => void }) {
	return (
		<button type="button" className="gy-btn sticky bottom-2 left-full mr-2 shadow" onClick={onClick}>
			<ArrowDown size={13} /> Latest
		</button>
	);
}
