import { expect, test } from "bun:test";
import { DEFAULT_SOURCE, EXAMPLE_CODE } from "../src/lib/markdown/example.ts";
import { highlight, prepareHighlighter } from "../src/lib/markdown/highlighter.ts";
import { renderMarkdown, seedExample } from "../src/lib/markdown/render.ts";

const loadWasm = () => import("shiki/wasm");
const render = (source: string) => renderMarkdown(source, loadWasm);

test("unchanged inline text keeps typography, links and escaping in new blocks", async () => {
	const line = '"Hello" -- https://www.example.com & <b>';
	const { html } = await render(line + "\n\nSecond paragraph");
	const changed = await render("# " + line + "\n\nSecond paragraph");
	expect(changed.html).toBe(html.replace("<p>", "<h1>").replace("</p>", "</h1>"));
	expect(changed.html).toContain("“Hello” –");
	expect(changed.html).toContain("&amp; &lt;b&gt;");
	expect(changed.html).toContain('href="https://www.example.com"');
});

test("reference edits invalidate links and image destinations outside the edited block", async () => {
	const text = "[docs][target]\n\n![alt][target]";
	const original = await render(text);
	for (const path of ["/old", "/new"]) {
		const { html } = await render(text + "\n\n[target]: " + path);
		expect(html).toContain(`href="${path}"`);
		expect(html).toContain(`src="${path}"`);
		expect(html).toContain('loading="lazy" decoding="async" referrerpolicy="no-referrer"');
	}
	expect(await render(text)).toEqual(original);
});

test("the token budget includes cached children and excludes reference definitions", async () => {
	const atLimit = "a\n\n".repeat(1_000);
	expect((await render(atLimit)).simplified).toBe(false);
	expect((await render(atLimit + "a")).simplified).toBe(true);
	const list = "- <b> **test**\n".repeat(1_500);
	const result = await render(list);
	expect(result.simplified).toBe(true);
	expect(result.html).toContain("- &lt;b&gt; **test**");
	const refs = "[x]: /\n".repeat(4_001);
	expect((await render(refs + "\n[x]")).html).toBe('<p><a href="/">x</a></p>\n');
});

test("the example keeps both highlight themes across prose edits", async () => {
	const highlighter = await prepareHighlighter(["python"], loadWasm);
	const code = highlight(highlighter, "python", EXAMPLE_CODE, 0);
	seedExample(code);
	const { html } = await render(DEFAULT_SOURCE);
	expect(html).toContain(code);
	expect(html).toContain("--shiki-dark:");
	expect(html).toContain("--shiki-light:");
	expect((await render(DEFAULT_SOURCE + "\n\nNext")).html).toBe(html + "<p>Next</p>\n");
});

test("unsupported fences consume the block budget and oversized output falls back to escaped text", async () => {
	const unknown = "```unknown\n<a>\n```\n";
	const python = "```py\nprint(1)\n```\n";
	expect((await render(unknown.repeat(8) + python)).html).not.toContain("--shiki-");
	expect((await render(unknown.repeat(7) + python)).html).toContain("--shiki-");
	const result = await render(unknown.repeat(300));
	expect(result.simplified).toBe(true);
	expect(result.html).toContain("&lt;a&gt;");
});
