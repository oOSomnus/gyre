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
	saving: boolean;
	error: string | null;
	load(): Promise<void>;
	set(patch: Partial<GyreFeatures>): Promise<void>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const useFeatures = create<FeaturesStore>((set, get) => {
	let requestVersion = 0;

	return {
		features: DEFAULT_FEATURES,
		loaded: false,
		saving: false,
		error: null,
		async load() {
			if (get().saving) return;
			const version = ++requestVersion;
			try {
				const features = await api<GyreFeatures>("/api/features");
				if (version === requestVersion) set({ features, loaded: true, error: null });
			} catch (error) {
				if (version === requestVersion) set({ error: `Could not load settings: ${message(error)}` });
			}
		},
		async set(patch) {
			const { features: confirmed, saving } = get();
			if (saving) return;
			// Discard in-flight loads before exposing the optimistic value.
			requestVersion++;
			set({ features: { ...confirmed, ...patch }, saving: true, error: null });
			try {
				const features = await api<GyreFeatures>("/api/features", { method: "PUT", body: JSON.stringify(patch) });
				set({ features, loaded: true, saving: false });
			} catch (error) {
				set({ features: confirmed, saving: false, error: `Could not save: ${message(error)}` });
			}
		},
	};
});
