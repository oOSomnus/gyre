import type { PromptImage } from "@gyre/protocol";
import { create } from "zustand";

interface ComposerDraft {
	text: string;
	images: PromptImage[];
	sending: boolean;
	imageRevision: number;
}

const EMPTY_DRAFT: ComposerDraft = { text: "", images: [], sending: false, imageRevision: 0 };
const useDrafts = create<Record<string, ComposerDraft>>(() => ({}));

export function useComposerDraft(chatId: string): ComposerDraft {
	return useDrafts(state => state[chatId] ?? EMPTY_DRAFT);
}

export function readComposerDraft(chatId: string): ComposerDraft {
	return useDrafts.getState()[chatId] ?? EMPTY_DRAFT;
}

export function updateComposerDraft(chatId: string, update: (current: ComposerDraft) => ComposerDraft): void {
	useDrafts.setState(state => {
		const current = state[chatId] ?? EMPTY_DRAFT;
		const next = update(current);
		return next === current ? state : { ...state, [chatId]: next };
	});
}

export function discardComposerDraft(chatId: string): void {
	useDrafts.setState(state => {
		if (!state[chatId]) return state;
		const remaining = { ...state };
		delete remaining[chatId];
		return remaining;
	}, true);
}
