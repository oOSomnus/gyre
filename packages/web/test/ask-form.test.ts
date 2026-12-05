/** omp `ask` form protocol: sanitizing omp's HTML and collecting answers (incl. omp 19.4 `<booldeck>` cards). */
import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { CARD_PREFIX, collectFormData, sanitizeForm } from "../src/lib/ask-form";

const win = new Window();
const parser = new win.DOMParser() as unknown as DOMParser;
const form = (html: string) => sanitizeForm(html, parser);

const DECK = `<form>
  <p>Which findings should I fix?</p>
  <booldeck yes="Fix" no="Ignore">
    <card name="n_plus_one"><pre class="mermaid">flowchart LR
  orders --> q1</pre><p>N+1 queries in /orders</p></card>
    <card name="stale_badge"><img src="shots/badge.png" alt="Badge after logout"><p>Badge count lags</p></card>
    <card name="typo"><p>Typo in footer</p></card>
  </booldeck>
</form>`;

function pick(f: HTMLFormElement, card: string, value: "yes" | "no" | "skip") {
	const input = f.querySelector<HTMLInputElement>(`input[name="${CARD_PREFIX}${card}"][value="${value}"]`);
	if (!input) throw new Error(`no ${value} option for ${card}`);
	input.checked = true;
}

test("a booldeck becomes one fieldset per card with the deck's labels and Skip preselected", () => {
	const f = form(DECK);
	const cards = [...f.querySelectorAll<HTMLElement>("fieldset.gy-deck-card")];
	expect(cards.map(c => c.dataset.card)).toEqual(["n_plus_one", "stale_badge", "typo"]);
	const questionIds = cards.map(c => c.getAttribute("aria-labelledby"));
	expect(new Set(questionIds).size).toBe(cards.length);
	expect(questionIds.map(id => f.querySelector(`[id="${id}"]`)?.textContent?.trim())).toEqual([
		expect.stringContaining("N+1 queries"),
		expect.stringContaining("Badge count lags"),
		"Typo in footer",
	]);
	expect(cards[0]?.textContent).toContain("N+1 queries");
	expect(cards[0]?.textContent).toContain("Fix");
	expect(cards[0]?.textContent).toContain("Ignore");
	expect(f.querySelector<HTMLInputElement>(`input[name="${CARD_PREFIX}typo"][value="skip"]`)?.checked).toBe(true);
	expect(f.querySelector("pre.mermaid")?.textContent).toContain("flowchart LR");
});

test("deck answers are booleans per card name and skipped cards are omitted", () => {
	const f = form(DECK);
	pick(f, "n_plus_one", "yes");
	pick(f, "stale_badge", "no");
	expect(collectFormData(f)).toEqual({ n_plus_one: true, stale_badge: false });
});

test("a deck with nothing answered submits an empty object", () => {
	expect(collectFormData(form(DECK))).toEqual({});
});

test("images: only inline data images keep their src; others show their alt text", () => {
	const f = form(`<form><img src="https://example.com/x.png" alt="remote"><img src="data:image/png;base64,AAAA" alt="inline" onerror="alert(1)"><label><img src="data:image/png;base64,AAAA" alt="in label"><input type="checkbox" name="c" value="1"></label></form>`);
	const imgs = [...f.querySelectorAll("img")];
	expect(imgs).toHaveLength(1);
	expect(imgs[0]?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
	expect(imgs[0]?.getAttribute("onerror")).toBeNull();
	expect(f.textContent).toContain("[image: remote]");
	expect(f.textContent).toContain("[image: in label]");
});

test("scripts, handlers and raw SVG are stripped", () => {
	const f = form(`<form><script>alert(1)</script><p onclick="x()" style="color:red">Hi</p><svg><title>Arch</title><circle r="4"/></svg><a href="javascript:x">link</a></form>`);
	expect(f.querySelector("script")).toBeNull();
	expect(f.querySelector("svg")).toBeNull();
	expect(f.querySelector("a")).toBeNull();
	const p = f.querySelector("p");
	expect(p?.getAttribute("onclick")).toBeNull();
	expect(p?.getAttribute("style")).toBeNull();
	expect(f.textContent).toContain("(diagram omitted: Arch)");
});

test("regular controls keep omp's documented shapes", () => {
	const f = form(`<form>
		<label><input type="radio" name="store" value="sqlite" checked> SQLite</label>
		<label><input type="radio" name="store" value="redis"> Redis</label>
		<label><input type="checkbox" name="tags" value="a" checked> A</label>
		<label><input type="checkbox" name="tags" value="b"> B</label>
		<input type="number" name="ttl" value="30">
		<textarea name="notes">ok</textarea>
	</form>`);
	expect(collectFormData(f)).toEqual({ store: "sqlite", tags: ["a"], ttl: 30, notes: "ok" });
});
