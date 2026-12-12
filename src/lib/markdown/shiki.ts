import { createHighlighterCore, type LanguageInput } from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";
import dark from "shiki/themes/vitesse-dark.mjs";
import light from "shiki/themes/vitesse-light.mjs";

// Keep the engine and both themes in one lazy chunk. Both themes are always rendered.
export function createHighlighter(wasm: Parameters<typeof createOnigurumaEngine>[0], langs: LanguageInput[]) {
	return createHighlighterCore({ themes: [dark, light], langs, engine: createOnigurumaEngine(wasm) });
}
