import wasmUrl from "shiki/onig.wasm?url";
import { renderMarkdown, seedExample } from "../markdown/render";
import type { MainMessage, WorkerMessage } from "../types/types";

declare const __EXAMPLE_HIGHLIGHT__: string;
async function loadWasm() {
	const response = await fetch(wasmUrl);
	// Keep failed downloads out of the engine's singleton initialization promise.
	if (!response.ok) throw new Error(`Unable to load Oniguruma (${response.status})`);
	return response;
}

// The editor sends the next revision only after this worker responds.
self.onmessage = async ({ data }: MessageEvent<WorkerMessage>) => {
	const { id, content, fromExample } = data;
	try {
		if (fromExample) seedExample(__EXAMPLE_HIGHLIGHT__);
		const result = await renderMarkdown(content, loadWasm);
		self.postMessage({ type: "RESULT", id, ...result } satisfies MainMessage);
	} catch (error) {
		self.postMessage({ type: "ERROR", id, message: String(error) } satisfies MainMessage);
	}
};
