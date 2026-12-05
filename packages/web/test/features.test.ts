import { expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";

const g = globalThis as Record<string, unknown>;
g.location ??= new URL("http://localhost/");
g.sessionStorage ??= new Window().sessionStorage;
g.window ??= globalThis;

const { useFeatures } = await import("../src/lib/features");

test("feature saves block overlapping writes and discard older loads", async () => {
	const staleLoad = Promise.withResolvers<Response>();
	const confirmedSave = Promise.withResolvers<Response>();
	const failedSave = Promise.withResolvers<Response>();
	const fetchMock = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json({ openui: false }))
		.mockReturnValueOnce(staleLoad.promise)
		.mockReturnValueOnce(confirmedSave.promise)
		.mockReturnValueOnce(failedSave.promise);
	try {
		const { load, set } = useFeatures.getState();
		await load();
		const loading = load();
		const saving = set({ openui: true });
		const overlapping = set({ openui: false });
		expect(fetchMock).toHaveBeenCalledTimes(3);
		await overlapping;
		expect(useFeatures.getState()).toMatchObject({ features: { openui: true }, saving: true });

		confirmedSave.resolve(Response.json({ openui: true }));
		await saving;
		staleLoad.resolve(Response.json({ openui: false }));
		await loading;
		expect(useFeatures.getState()).toMatchObject({ features: { openui: true }, saving: false, error: null });

		const failing = set({ openui: false });
		const retryWhilePending = set({ openui: true });
		expect(fetchMock).toHaveBeenCalledTimes(4);
		await retryWhilePending;
		failedSave.resolve(Response.json({ error: "storage unavailable" }, { status: 500 }));
		await failing;
		expect(useFeatures.getState()).toMatchObject({
			features: { openui: true },
			saving: false,
			error: "Could not save: storage unavailable",
		});
	} finally {
		fetchMock.mockRestore();
	}
});
