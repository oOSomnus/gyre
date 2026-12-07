import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildItems, newMotion, parseColor, stepMotion, targetColors, type GyroPalette, type GyroState } from "../src/lib/gyro";
import { isLayoutMode } from "../src/lib/layout-mode";
import { DEFAULT_THEME, isThemeId, THEME_FAMILIES, THEME_ORDER, THEMES, type ThemeId } from "../src/lib/themes";

const stylesheets = ["styles.css", "openbridge.css"].map(name => readFileSync(join(import.meta.dir, "../src", name), "utf8"));
const css = stylesheets.join("\n");
function cssBlock(selector: string): string {
	const start = css.indexOf(`${selector} {`);
	expect(start).toBeGreaterThanOrEqual(0);
	return css.slice(start, css.indexOf("\n}", start));
}
function blockOf(id: ThemeId): string {
	const palette = cssBlock(`[data-theme="${id}"]`);
	return THEMES[id].family === "openbridge" ? cssBlock('[data-theme^="openbridge-"]') + palette : palette;
}
function tokensOf(id: ThemeId): Set<string> {
	return new Set([...blockOf(id).matchAll(/(--[a-z0-9-]+):/g)].map(m => m[1]!));
}

describe("themes", () => {
	test("layout modes have independent identifiers from theme families", () => {
		expect(isLayoutMode("classic")).toBe(true);
		expect(isLayoutMode("openbridge")).toBe(true);
		for (const value of [...THEME_ORDER, null, "toString", ""]) expect(isLayoutMode(value)).toBe(false);
	});

	test("registry and ids", () => {
		expect(THEME_ORDER).toEqual([
			"graphite", "carbon", "riso", "blacklight", "greenbar", "phosphor", "dune", "dusk",
			"openbridge-bright", "openbridge-dusk", "openbridge-day", "openbridge-night",
		]);
		expect([...THEME_ORDER].sort()).toEqual(Object.keys(THEMES).sort());
		expect(DEFAULT_THEME).toBe("graphite");
		for (const id of THEME_ORDER) expect(isThemeId(id)).toBe(true);
		for (const bad of ["paper", "night", "", null, 42]) expect(isThemeId(bad)).toBe(false);
	});

	test("each family row puts its light and dark variants in their matching columns", () => {
		for (const family of THEME_FAMILIES) {
			for (const [light, dark] of family.rows) {
				expect(THEMES[light].scheme).toBe("light");
				expect(THEMES[dark].scheme).toBe("dark");
				expect(THEMES[light].family).toBe(family.id);
				expect(THEMES[dark].family).toBe(family.id);
			}
		}
		for (const id of THEME_ORDER) expect(THEMES[id].id).toBe(id);
	});

	test("each theme's CSS colour-scheme matches its registry scheme", () => {
		for (const id of THEME_ORDER) expect(blockOf(id)).toContain(`color-scheme: ${THEMES[id].scheme};`);
	});

	test("every theme defines the same CSS tokens", () => {
		const reference = tokensOf(DEFAULT_THEME);
		expect(reference.size).toBeGreaterThan(80);
		for (const id of THEME_ORDER) expect([...tokensOf(id)].sort()).toEqual([...reference].sort());
		for (const needed of ["--halftone", "--radius", "--gy-metal", "--gy-work", "--gy-alert", "--k-chat-a", "--st-waiting"]) expect(reference.has(needed)).toBe(true);
	});

	test("components use tokens, not literal colours", () => {
		const components = stylesheets.map(sheet => sheet.slice(sheet.indexOf("@layer components"))).join("\n");
		const literals = components.split("\n").filter(line => /#[0-9a-fA-F]{3,8}\b/.test(line) && !line.includes("#ffffff;"));
		expect(literals).toEqual([]);
	});

	test("OpenBridge swatches, terminal and graph palettes match their CSS tokens", () => {
		for (const id of THEME_ORDER.filter(id => THEMES[id].family === "openbridge")) {
			const block = blockOf(id);
			const valueOf = (name: string) => block.match(new RegExp(`--${name}: ([^;]+);`))?.[1];
			for (const token of ["gy-metal", "gy-hi", "gy-work", "gy-alert"]) {
				expect(valueOf(token)).toMatch(/^#[0-9a-f]{6}$/);
			}
			expect(valueOf("gy-steps")).toBe("0");
			expect(THEMES[id].swatches).toEqual(["chrome", "panel", "accent", "gy-alert"].map(valueOf));
			expect(THEMES[id].xterm.background).toBe(valueOf("terminal-bg"));
			expect(THEMES[id].xterm.foreground).toBe(valueOf("chrome-text"));
			expect(THEMES[id].xterm.cursor).toBe(valueOf("accent"));
			expect(THEMES[id].graph).toEqual({
				prompt: valueOf("tint-user"),
				assistant: valueOf("tint-assistant"),
				tool: valueOf("tint-tool"),
				result: valueOf("tint-command"),
				subagent: valueOf("tint-thinking"),
				objective: valueOf("tint-safety"),
			});
		}
	});
});

describe("gyroscope", () => {
	const palette: GyroPalette = { metal: parseColor("#aebdcf"), hi: [255, 255, 255], work: parseColor("#2ad0e0"), alert: parseColor("rgb(255, 122, 47)"), steps: 0 };

	test("parses token colours", () => {
		expect(parseColor("#fff")).toEqual([255, 255, 255]);
		expect(parseColor(" #2ad0e0 ")).toEqual([42, 208, 224]);
		expect(parseColor("rgb(1 2 3 / 0.5)")).toEqual([1, 2, 3]);
	});

	for (const state of ["idle", "working", "needs"] as GyroState[]) {
		test(`builds a depth-sorted frame (${state})`, () => {
			const motion = newMotion(1);
			for (let i = 0; i < 30; i++) stepMotion(motion, state, 1 / 60);
			const items = buildItems(motion, targetColors(palette, state), palette, 80, true);
			expect(items.length).toBeGreaterThan(100);
			for (let i = 1; i < items.length; i++) expect(items[i]!.z).toBeGreaterThanOrEqual(items[i - 1]!.z);
		});
	}

	test("needs-you stops the outer ring facing the viewer", () => {
		const motion = newMotion(2);
		for (let i = 0; i < 600; i++) stepMotion(motion, "needs", 1 / 60);
		const facing = ((motion.yaw + motion.a[0]) % 180 + 180) % 180;
		expect(Math.min(facing, 180 - facing)).toBeLessThan(1);
		expect(Math.abs(motion.v[0])).toBeLessThan(0.5);
	});

	test("working spins the rotor much faster than idle", () => {
		const idle = newMotion(0);
		const busy = newMotion(0);
		for (let i = 0; i < 240; i++) {
			stepMotion(idle, "idle", 1 / 60);
			stepMotion(busy, "working", 1 / 60);
		}
		expect(busy.v[4]).toBeGreaterThan(idle.v[4] * 5);
	});
});
