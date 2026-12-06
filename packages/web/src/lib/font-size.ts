import { readBrowserStorage } from "./browser-storage";

export const DEFAULT_FONT_SIZE = 13.5;
export const MIN_FONT_SIZE = 10;
export const MAX_FONT_SIZE = 24;
export const FONT_SIZE_STEP = 0.5;
export const FONT_SIZE_KEY = "gyre.fontSize";

export function isFontSize(value: number): boolean {
	return value >= MIN_FONT_SIZE && value <= MAX_FONT_SIZE && Number.isInteger(value / FONT_SIZE_STEP);
}

export function readFontSize(): number {
	const size = Number(readBrowserStorage(FONT_SIZE_KEY));
	return isFontSize(size) ? size : DEFAULT_FONT_SIZE;
}

export function applyFontSize(size: number): void {
	const style = document.documentElement.style;
	style.setProperty("--gyre-font-size", `${size}px`);
	style.setProperty("--gyre-font-scale", String(size / DEFAULT_FONT_SIZE));
}
