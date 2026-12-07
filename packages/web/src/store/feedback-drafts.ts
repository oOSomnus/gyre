import { create } from "zustand";
import type { ReviewComment } from "../lib/review";
import { useChats } from "./chats";

interface FeedbackDraft {
	chatId: string;
	revision: number | undefined;
	sectionComments: Record<number, string>;
	overall: string;
	lineComments: ReviewComment[];
}

export const useFeedbackDrafts = create<Record<string, FeedbackDraft>>(() => ({}));
export const emptyFeedback: Pick<FeedbackDraft, "sectionComments" | "overall" | "lineComments"> = { sectionComments: {}, overall: "", lineComments: [] };
let watchingRevisions = false;

export function feedbackFor(draft: FeedbackDraft | undefined, chatId: string, revision: number | undefined): FeedbackDraft | undefined {
	return draft?.chatId === chatId && draft.revision === revision ? draft : undefined;
}

export function updateFeedback(
	paneId: string,
	chatId: string,
	revision: number | undefined,
	update: (draft: FeedbackDraft) => Partial<FeedbackDraft>,
): void {
	const chat = useChats.getState().chats[chatId];
	if (!chat || chat.plan?.revision !== revision) return;
	if (!watchingRevisions) {
		watchingRevisions = true;
		// Revisions can change while their views are unmounted.
		useChats.subscribe(state => {
			for (const [id, draft] of Object.entries(useFeedbackDrafts.getState())) {
				const current = state.chats[draft.chatId];
				if (!current || current.plan?.revision !== draft.revision) discardFeedback(id);
			}
		});
	}
	useFeedbackDrafts.setState(drafts => {
		const current = feedbackFor(drafts[paneId], chatId, revision) ?? { chatId, revision, ...emptyFeedback };
		return { [paneId]: { ...current, ...update(current) } };
	});
}

export function discardFeedback(paneId: string, expected?: FeedbackDraft): void {
	const drafts = useFeedbackDrafts.getState();
	if (!drafts[paneId] || (expected && drafts[paneId] !== expected)) return;
	const next = { ...drafts };
	delete next[paneId];
	useFeedbackDrafts.setState(next, true);
}
