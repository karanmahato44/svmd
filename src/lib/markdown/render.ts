import MarkdownIt from "markdown-it";
import type { Env, Token } from "markdown-it";
import { EXAMPLE_CODE } from "./example.ts";
import { highlight, prepareHighlighter, type WasmLoader } from "./highlighter.ts";
import { normalizeLanguage, supportsLanguage, type Language } from "./languages.ts";

const MAX_TOKENS = 4_000;
const MAX_HTML_LENGTH = 300_000;
const MAX_HIGHLIGHT_LENGTH = 8_000;
const MAX_HIGHLIGHT_TOTAL = 16_000;
const MAX_HIGHLIGHT_BLOCKS = 8;
// Keep repeat edits cheap without retaining an unbounded history of pasted code.
const MAX_HIGHLIGHT_CACHE_LENGTH = 1_000_000;
const MAX_HIGHLIGHT_CACHE_ENTRIES = 128;
const highlightCache = new Map<string, string>();
let highlightCacheLength = 0;
let includePython = false;
let cachedLanguages: string[] | undefined;
const parser = new MarkdownIt({ html: false, linkify: true, typographer: true, maxNesting: 20 });
const escape = parser.utils.escapeHtml;
const plainCode = (code: string) => `<pre class="shiki"><code>${escape(code)}</code></pre>`;
const fenceName = (token: Token) => parser.utils.unescapeAll(token.info).trim().split(/\s+/, 1)[0] || "text";

parser.renderer.rules.fence = (tokens, index) => {
	const token = tokens[index];
	const name = fenceName(token);
	const html = token.meta?.html ?? plainCode(token.content);
	return `<div class="svmd-code-block my-2 w-full rounded">
<details class="group w-full" open><summary class="svmd-code-summary flex h-7 cursor-pointer items-center justify-between px-2.5 text-xs font-medium select-none">
<div class="flex items-center gap-2"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="svmd-code-chevron h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90"><path d="m9 18 6-6-6-6"/></svg><span class="uppercase text-[10px] font-bold tracking-widest">${escape(name.slice(0, 100))}</span></div>
<button type="button" class="copy-btn ml-2 inline-flex h-5 w-5 items-center justify-center rounded" aria-label="Copy code" title="Copy code"><svg class="icon-copy h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/></svg><svg class="icon-check h-3.5 w-3.5 hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m20 6-11 11-5-5"/></svg></button>
</summary><div class="overflow-hidden"><div class="code-wrapper p-0 text-xs">${html}</div></div></details></div>\n`;
};
const defaultImage = parser.renderer.rules.image!;
parser.renderer.rules.image = (tokens, index, options, env, self) => {
	tokens[index].attrSet("loading", "lazy");
	tokens[index].attrSet("decoding", "async");
	tokens[index].attrSet("referrerpolicy", "no-referrer");
	return defaultImage(tokens, index, options, env, self);
};

function tokenCount(tokens: Token[]): number {
	let count = tokens.length;
	for (const token of tokens) {
		if (token.children) count += tokenCount(token.children);
		if (count > MAX_TOKENS) break;
	}
	return count;
}

// Keep children from a single parsed section. Always reparse block structure first.
const inlineCache = new Map<string, Token[]>();
parser.core.ruler.before("inline", "svmd_budget", ({ tokens, env }) => {
	// Reference definitions have been removed. Later rules only add children.
	if (tokens.length > MAX_TOKENS) {
		env.overBudget = true;
		tokens.length = 0;
		return;
	}
	// References can change the meaning of links anywhere in the document.
	if (!inlineCache.size || env.references) return;
	for (const token of tokens) {
		if (token.type !== "inline") continue;
		const children = inlineCache.get(token.content);
		if (children) {
			// Skip parsing, linkification and typography for finished children.
			token.type = "cached_inline";
			token.children = children;
		}
	}
});

function updateInlineCache(tokens: Token[], env: Env) {
	let hits = 0;
	let misses = 0;
	for (const token of tokens) {
		if (token.type === "cached_inline") {
			token.type = "inline";
			hits++;
		} else if (token.type === "inline") misses++;
	}
	// Never mix snapshots. A substring can retain the whole source string.
	if (hits && hits >= misses) return;
	inlineCache.clear();
	if (hits || env.references || misses < 2) return;
	for (const token of tokens) {
		if (token.type === "inline" && token.children) inlineCache.set(token.content, token.children);
	}
}

function cacheHighlight(key: string, html: string) {
	highlightCache.set(key, html);
	highlightCacheLength += key.length + html.length;
	while (highlightCacheLength > MAX_HIGHLIGHT_CACHE_LENGTH || highlightCache.size > MAX_HIGHLIGHT_CACHE_ENTRIES) {
		const oldest = highlightCache.keys().next().value!;
		highlightCacheLength -= oldest.length + highlightCache.get(oldest)!.length;
		highlightCache.delete(oldest);
	}
}

// Preserve the example's Python grammar for subsequent embedded languages.
export function seedExample(html: string) {
	includePython = true;
	cacheHighlight(`python\0${EXAMPLE_CODE}`, html);
}

type Fence = { token: Token; language: Language; key: string };

async function highlightFences(fences: Fence[], loadWasm: WasmLoader) {
	let highlighter;
	if (fences.some(({ key }) => !highlightCache.has(key))) {
		const names = new Set<Language>();
		if (includePython) names.add("python");
		for (const { language } of fences) names.add(language);
		highlighter = await prepareHighlighter([...names], loadWasm);
		includePython = false;
		const loaded = highlighter.getLoadedLanguages();
		if (loaded !== cachedLanguages) {
			// New grammars can improve highlighting of embedded languages.
			highlightCache.clear();
			highlightCacheLength = 0;
			cachedLanguages = loaded;
		}
	}
	for (const { token, language, key } of fences) {
		const cached = highlightCache.get(key);
		if (cached !== undefined) {
			highlightCache.delete(key);
			highlightCache.set(key, cached);
			token.meta = { html: cached };
		} else if (highlighter) {
			const started = performance.now();
			const html = highlight(highlighter, language, token.content);
			if (html.length >= MAX_HTML_LENGTH / 2) continue;
			token.meta = { html };
			// Slow tokenization can produce partial highlighting. Leave it retryable.
			if (performance.now() - started < 10) cacheHighlight(key, html);
		}
	}
}

export async function renderMarkdown(content: string, loadWasm: WasmLoader) {
	const env: Env = {};
	const tokens = parser.parse(content, env);
	if (env.overBudget || tokenCount(tokens) > MAX_TOKENS) {
		inlineCache.clear();
		return { html: plainCode(content), simplified: true };
	}
	updateInlineCache(tokens, env);
	let remaining = MAX_HIGHLIGHT_TOTAL;
	let count = 0;
	const fences: Fence[] = [];
	for (const token of tokens) {
		if (token.type !== "fence" || token.content.length > MAX_HIGHLIGHT_LENGTH || token.content.length > remaining)
			continue;
		remaining -= token.content.length;
		const language = normalizeLanguage(fenceName(token));
		if (supportsLanguage(language)) fences.push({ token, language, key: `${language}\0${token.content}` });
		// Unsupported fences consume the same budget as supported ones.
		if (++count === MAX_HIGHLIGHT_BLOCKS) break;
	}
	if (fences.length) {
		try {
			await highlightFences(fences, loadWasm);
		} catch {
			// Failed grammar downloads or tokenization must not hide the document.
		}
	}
	const html = parser.renderer.render(tokens, parser.options, env);
	if (html.length > MAX_HTML_LENGTH) return { html: plainCode(content), simplified: true };
	return { html, simplified: false };
}
