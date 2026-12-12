import type { HighlighterCore } from "shiki/core";
import { languages, type Language } from "./languages.ts";

let highlighterPromise: Promise<HighlighterCore> | undefined;
export type WasmLoader = () => Promise<Response | typeof import("shiki/wasm")>;

async function initialize(names: Language[], loadWasm: WasmLoader) {
	const [{ createHighlighter }, wasm, langs] = await Promise.all([
		import("./shiki.ts"),
		loadWasm(),
		Promise.all(names.map((name) => languages[name]()))
	]);
	return createHighlighter(wasm, langs);
}

export async function prepareHighlighter(names: Language[], loadWasm: WasmLoader) {
	// Cache the promise, not only the resolved instance, so initialization cannot race.
	highlighterPromise ??= initialize(names, loadWasm).catch((error) => {
		// A failed grammar/theme request must not permanently poison initialization.
		highlighterPromise = undefined;
		throw error;
	});
	const highlighter = await highlighterPromise;
	const loaded = highlighter.getLoadedLanguages();
	const missing = names.filter((name) => !loaded.includes(name));
	if (missing.length) await highlighter.loadLanguage(...missing.map((name) => languages[name]()));
	return highlighter;
}

export function highlight(highlighter: HighlighterCore, lang: Language, code: string, tokenizeTimeLimit = 20) {
	return highlighter.codeToHtml(code, {
		lang,
		defaultColor: false,
		themes: { dark: "vitesse-dark", light: "vitesse-light" },
		tokenizeMaxLineLength: 1_000,
		tokenizeTimeLimit
	});
}
