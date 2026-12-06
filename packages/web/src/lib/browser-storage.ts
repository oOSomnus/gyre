type StorageArea = "localStorage" | "sessionStorage";

export function readBrowserStorage(key: string, area: StorageArea = "localStorage"): string | null {
	try {
		return globalThis[area].getItem(key);
	} catch {
		return null;
	}
}

export function writeBrowserStorage(key: string, value: string, area: StorageArea = "localStorage"): void {
	try {
		globalThis[area].setItem(key, value);
	} catch {
		// The browser can block storage or run out of quota.
	}
}
