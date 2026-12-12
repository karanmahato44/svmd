import { sveltekit } from "@sveltejs/kit/vite";
import adapter from "@sveltejs/adapter-cloudflare";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { DEFAULT_SOURCE, EXAMPLE_CODE } from "./src/lib/markdown/example.ts";
import { highlight, prepareHighlighter } from "./src/lib/markdown/highlighter.ts";
import { languages } from "./src/lib/markdown/languages.ts";
import { renderMarkdown, seedExample } from "./src/lib/markdown/render.ts";

// Build the fixed example with the same renderer, grammar and themes as user edits.
const loadWasm = () => import("shiki/wasm");
const highlighter = await prepareHighlighter(["python"], loadWasm);
// Only this trusted, fixed line can run without the interactive time limit.
const exampleHighlight = highlight(highlighter, "python", EXAMPLE_CODE, 0);
seedExample(exampleHighlight);
const examplePreview = await renderMarkdown(DEFAULT_SOURCE, loadWasm);

export default defineConfig({
	environments: { ssr: { build: { minify: true } } },
	define: {
		__EXAMPLE_PREVIEW__: JSON.stringify(examplePreview.html),
		__EXAMPLE_HIGHLIGHT__: JSON.stringify(exampleHighlight)
	},
	plugins: [
		tailwindcss(),
		sveltekit({
			adapter: adapter(),
			// There is one editor route. Keep the parser and syntax grammars split in the worker.
			output: { bundleStrategy: "single" },
			version: { pollInterval: 0 },
			csp: {
				mode: "auto",
				directives: {
					"default-src": ["self"],
					"script-src": ["self"],
					// Syntax highlighting and pane sizes use generated inline styles.
					"style-src": ["self", "unsafe-inline"],
					"img-src": ["self", "data:", "blob:", "https:"],
					"connect-src": ["self", ...(process.env.NODE_ENV === "production" ? [] : (["ws:", "wss:"] as const))],
					"worker-src": ["self"],
					"object-src": ["none"],
					"base-uri": ["none"],
					"frame-src": ["none"],
					"frame-ancestors": ["none"],
					"form-action": ["self"]
				}
			}
		})
	],
	// Discover worker-only imports before serving development pages to avoid reloads mid-render.
	optimizeDeps: {
		include: [
			"markdown-it",
			"shiki/core",
			"shiki/engine/oniguruma",
			"shiki/themes/vitesse-dark.mjs",
			"shiki/themes/vitesse-light.mjs",
			...Object.keys(languages).map((language) => `shiki/langs/${language}.mjs`)
		]
	},

	worker: {
		format: "es"
	}
});
