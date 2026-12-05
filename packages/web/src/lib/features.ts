/**
 * Gyre-wide feature switches (`/api/features`). The gateway mirrors them to a
 * file the omp extension reads every turn, so a change applies from the next
 * message of every chat.
 */
import { DEFAULT_FEATURES, type GyreFeatures } from "@gyre/protocol";
import { create } from "zustand";
import { api } from "./gateway";

interface FeaturesStore {
	features: GyreFeatures;
	loaded: boolean;
	error: string | null;
	load(): Promise<void>;
	set(patch: Partial<GyreFeatures>): Promise<void>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const useFeatures = create<FeaturesStore>((set, get) => ({
	features: DEFAULT_FEATURES,
	loaded: false,
	error: null,
	async load() {
		try {
			set({ features: await api<GyreFeatures>("/api/features"), loaded: true, error: null });
		} catch (error) {
			set({ error: `Could not load settings: ${message(error)}` });
		}
	},
	async set(patch) {
		const previous = get().features;
		set({ features: { ...previous, ...patch }, error: null });
		try {
			set({ features: await api<GyreFeatures>("/api/features", { method: "PUT", body: JSON.stringify(patch) }), loaded: true });
		} catch (error) {
			set({ features: previous, error: `Could not save: ${message(error)}` });
		}
	},
}));
