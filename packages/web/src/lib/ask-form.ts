/**
 * omp's `ask` tool form protocol: sanitize the HTML omp sends and collect the
 * answer in the documented `data` shape (omp `modes/rpc/wire/frames.ts`):
 * values by control `name` — a string, a number, a string array, or a
 * `<booldeck>` card's boolean (skipped cards omitted).
 *
 * Kept free of React and of window globals so it can be tested with any DOM.
 */

const ALLOWED_TAGS = new Set([
	"FORM",
	"FIELDSET",
	"LEGEND",
	"LABEL",
	"INPUT",
	"SELECT",
	"OPTION",
	"OPTGROUP",
	"TEXTAREA",
	"DIV",
	"SPAN",
	"P",
	"BR",
	"STRONG",
	"EM",
	"B",
	"I",
	"CODE",
	"PRE",
	"UL",
	"OL",
	"LI",
	"H1",
	"H2",
	"H3",
	"H4",
	"SMALL",
	"DETAILS",
	"SUMMARY",
	"HR",
	"IMG",
	// omp 19.4: a deck of yes/no cards.
	"BOOLDECK",
	"CARD",
]);

/** Pictures omp may send but Gyre does not render (raw SVG could carry script or external loads). */
const PLACEHOLDER_TAGS = new Set(["SVG"]);

/** Prefix of the radio group Gyre adds to each deck card; never sent to omp. */
export const CARD_PREFIX = "__mc_card__";
/** Prefix of the free-text "Other" inputs Gyre adds to choice groups; never sent to omp. */
export const OTHER_PREFIX = "__mc_other__";

const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp|avif|bmp);base64,/i;

function placeholder(doc: Document, el: Element): HTMLElement {
	const span = doc.createElement("span");
	span.className = "gy-form-placeholder";
	const title = el.querySelector("title")?.textContent?.trim();
	span.textContent = title ? `(diagram omitted: ${title})` : "(diagram omitted)";
	return span;
}

/** Same policy as images in replies: inline data images render, anything else shows its alt text. */
function sanitizeImage(doc: Document, img: Element): Element {
	const src = img.getAttribute("src") ?? "";
	const alt = img.getAttribute("alt") ?? "";
	// "Inside a <label> an image shows only its alt."
	if (!DATA_IMAGE.test(src) || img.closest("label")) {
		const span = doc.createElement("span");
		span.className = "gy-form-alt";
		span.textContent = alt ? `[image: ${alt}]` : "[image]";
		return span;
	}
	const clean = doc.createElement("img");
	clean.setAttribute("src", src);
	clean.setAttribute("alt", alt);
	clean.className = "gy-form-img";
	return clean;
}

function radio(doc: Document, name: string, value: string, label: string, checked: boolean): HTMLLabelElement {
	const wrap = doc.createElement("label");
	wrap.className = `gy-deck-option ${value}`;
	const input = doc.createElement("input");
	input.type = "radio";
	input.name = name;
	input.value = value;
	if (checked) input.checked = true;
	wrap.append(input, doc.createTextNode(` ${label}`));
	return wrap;
}

let deckQuestionId = 0;

/** Turn each `<card name>` of a `<booldeck>` into a fieldset with Yes / No / Skip radios. */
function expandDecks(doc: Document, root: Element): void {
	for (const deck of [...root.querySelectorAll("booldeck")]) {
		const yes = deck.getAttribute("yes")?.trim() || "Yes";
		const no = deck.getAttribute("no")?.trim() || "No";
		const container = doc.createElement("div");
		container.className = "gy-deck";
		for (const card of [...deck.children]) {
			if (card.tagName !== "CARD") continue;
			const name = card.getAttribute("name")?.trim();
			const fieldset = doc.createElement("fieldset");
			fieldset.className = "gy-deck-card";
			const body = doc.createElement("div");
			body.className = "gy-deck-body";
			body.append(...card.childNodes);
			fieldset.append(body);
			if (name) {
				body.id = `gy-deck-question-${++deckQuestionId}`;
				fieldset.setAttribute("aria-labelledby", body.id);
				fieldset.dataset.card = name;
				const options = doc.createElement("div");
				options.className = "gy-deck-options";
				const group = `${CARD_PREFIX}${name}`;
				options.append(radio(doc, group, "yes", yes, false), radio(doc, group, "no", no, false), radio(doc, group, "skip", "Skip", true));
				fieldset.append(options);
			}
			container.append(fieldset);
		}
		deck.replaceWith(container);
	}
}

export function sanitizeForm(html: string, parser: { parseFromString(html: string, type: "text/html"): Document }): HTMLFormElement {
	const doc = parser.parseFromString(html, "text/html");
	const walk = (el: Element) => {
		for (const child of [...el.children]) {
			const tag = child.tagName.toUpperCase();
			if (PLACEHOLDER_TAGS.has(tag)) {
				child.replaceWith(placeholder(doc, child));
				continue;
			}
			if (!ALLOWED_TAGS.has(tag)) {
				child.remove();
				continue;
			}
			if (tag === "IMG") {
				child.replaceWith(sanitizeImage(doc, child));
				continue;
			}
			for (const attr of [...child.attributes]) {
				const name = attr.name.toLowerCase();
				if (name.startsWith("on") || name === "style" || name === "action" || name === "formaction" || name === "src" || name === "href" || name === "srcset") {
					child.removeAttribute(attr.name);
				}
			}
			walk(child);
		}
	};
	walk(doc.body);
	expandDecks(doc, doc.body);
	let form = doc.body.querySelector("form");
	if (!form) {
		form = doc.createElement("form");
		form.append(...doc.body.childNodes);
	}
	return form;
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** The form's controls, read through the prototype so a control named "elements" cannot shadow them. */
export function formControls(form: HTMLFormElement): Control[] {
	const proto = Object.getPrototypeOf(form) as object;
	let getter: (() => HTMLFormControlsCollection) | undefined;
	for (let p: object | null = proto; p && !getter; p = Object.getPrototypeOf(p)) getter = Object.getOwnPropertyDescriptor(p, "elements")?.get;
	const collection = getter ? getter.call(form) : form.querySelectorAll("input,select,textarea");
	return Array.from(collection as ArrayLike<Element>).filter(el => ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) as Control[];
}

const isInput = (el: Control): el is HTMLInputElement => el.tagName === "INPUT";
const isSelect = (el: Control): el is HTMLSelectElement => el.tagName === "SELECT";

/** Collect submitted values following omp's documented `data` shape. */
export function collectFormData(form: HTMLFormElement): Record<string, unknown> {
	const controls = formControls(form);
	const data: Record<string, unknown> = {};
	const names = new Set<string>();
	for (const el of controls) {
		if (el.name && !el.name.startsWith(OTHER_PREFIX) && !el.name.startsWith(CARD_PREFIX)) names.add(el.name);
	}
	for (const name of names) {
		const fields = controls.filter(el => el.name === name);
		const first = fields[0];
		if (!first) continue;
		const otherInput = controls.find(el => el.name === `${OTHER_PREFIX}${name}`);
		const other = otherInput?.value.trim();
		if (isInput(first) && (first.type === "checkbox" || first.type === "radio")) {
			const group = fields as HTMLInputElement[];
			const chosen = group.filter(f => f.checked && !f.disabled).map(f => f.value);
			if (first.type === "checkbox" && group.length >= 2) {
				data[name] = other ? [...chosen, other] : chosen;
			} else if (other && group.length >= 2) {
				data[name] = other;
			} else if (chosen.length > 0) {
				data[name] = chosen[0];
			}
		} else if (isSelect(first)) {
			if (first.multiple && first.options.length >= 2) data[name] = [...first.selectedOptions].map(o => o.value);
			else if (first.value !== "") data[name] = first.value;
		} else if (isInput(first) && first.type === "hidden") {
			data[name] = first.value;
		} else if (isInput(first) && (first.type === "number" || first.type === "range")) {
			if (first.value !== "") data[name] = Number(first.value);
		} else {
			data[name] = first.value;
		}
	}
	// Deck cards: true / false per answered card; skipped cards are left out.
	for (const el of controls) {
		if (!isInput(el) || !el.name.startsWith(CARD_PREFIX) || !el.checked || el.disabled) continue;
		const card = el.name.slice(CARD_PREFIX.length);
		if (el.value === "yes") data[card] = true;
		else if (el.value === "no") data[card] = false;
	}
	return data;
}
