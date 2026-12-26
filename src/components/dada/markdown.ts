type KatexType = typeof import("katex")["default"];

let katexMod: KatexType | null = null;
let katexPromise: Promise<KatexType | null> | null = null;

export function preloadKatex(onReady?: () => void): void {
	if (typeof window === "undefined") return;
	if (katexMod) return;
	if (!katexPromise) {
		katexPromise = import("katex")
			.then((m) => {
				katexMod = (m.default ?? m) as KatexType;
				return katexMod;
			})
			.catch(() => null);
	}
	if (onReady) {
		void katexPromise.then((k) => {
			if (k) onReady();
		});
	}
}

const CODE_LANG_ALIASES: Record<string, string> = {
	js: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	ts: "typescript",
	mts: "typescript",
	py: "python",
	python3: "python",
	sh: "bash",
	shell: "bash",
	zsh: "bash",
	yml: "yaml",
	md: "markdown",
	"c++": "cpp",
	cc: "cpp",
	cxx: "cpp",
	rs: "rust",
	htm: "html",
	xml: "html",
};

const KEYWORDS = new Set([
	"as",
	"async",
	"await",
	"break",
	"case",
	"catch",
	"class",
	"const",
	"continue",
	"def",
	"default",
	"delete",
	"do",
	"elif",
	"else",
	"enum",
	"export",
	"extends",
	"false",
	"finally",
	"fn",
	"for",
	"from",
	"func",
	"function",
	"go",
	"if",
	"impl",
	"import",
	"in",
	"interface",
	"is",
	"lambda",
	"let",
	"match",
	"mod",
	"mut",
	"new",
	"nil",
	"none",
	"None",
	"not",
	"null",
	"or",
	"and",
	"package",
	"pass",
	"private",
	"pub",
	"public",
	"return",
	"select",
	"self",
	"static",
	"struct",
	"super",
	"switch",
	"this",
	"throw",
	"trait",
	"true",
	"True",
	"False",
	"try",
	"type",
	"typeof",
	"undefined",
	"use",
	"var",
	"void",
	"while",
	"with",
	"yield",
	"SELECT",
	"FROM",
	"WHERE",
	"INSERT",
	"INTO",
	"UPDATE",
	"DELETE",
	"CREATE",
	"TABLE",
	"JOIN",
	"ORDER",
	"GROUP",
	"BY",
	"LIMIT",
	"AS",
	"AND",
	"OR",
	"NOT",
	"NULL",
	"VALUES",
]);

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function escapeAttr(text: string): string {
	return escapeHtml(text).replace(/\r?\n/g, "&#10;");
}

function normalizeLang(raw: string): string {
	const cleaned = raw.trim().toLowerCase().split(/\s+/)[0] || "";
	return CODE_LANG_ALIASES[cleaned] || cleaned || "text";
}

function highlightCode(raw: string, lang: string): string {
	if (!raw) return "";
	if (lang === "text" || lang === "plain" || lang === "txt") {
		return escapeHtml(raw);
	}

	const isHashComment =
		lang === "python" ||
		lang === "bash" ||
		lang === "yaml" ||
		lang === "toml" ||
		lang === "ruby" ||
		lang === "r";
	const isDashComment = lang === "sql" || lang === "lua" || lang === "haskell";

	const tokenParts = [
		"(\\/\\*[\\s\\S]*?\\*\\/|<!--[\\s\\S]*?-->)", // block comment
		"(\\/\\/[^\\n]*)", // line comment //
		...(isHashComment ? ["(#[^\\n]*)"] : []),
		...(isDashComment ? ["(--[^\\n]*)"] : []),
		"(\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'|`(?:\\\\.|[^`\\\\])*`)", // string
		"(\\b0x[\\da-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b)", // number
		"(@[a-zA-Z_][a-zA-Z0-9_]*)", // decorator / attribute
		"([a-zA-Z_$][a-zA-Z0-9_$]*)(?=\\s*\\()", // function call
		"([a-zA-Z_$][a-zA-Z0-9_$]*)", // identifier / keyword / type
	];

	const regex = new RegExp(tokenParts.join("|"), "g");
	let out = "";
	let lastIndex = 0;

	for (const match of raw.matchAll(regex)) {
		const index = match.index ?? 0;
		if (index > lastIndex) {
			out += escapeHtml(raw.slice(lastIndex, index));
		}
		const token = match[0];
		const escaped = escapeHtml(token);

		if (
			token.startsWith("/*") ||
			token.startsWith("<!--") ||
			token.startsWith("//") ||
			(isHashComment && token.startsWith("#")) ||
			(isDashComment && token.startsWith("--"))
		) {
			out += `<span class="dada-hl-comment">${escaped}</span>`;
		} else if (
			token.startsWith('"') ||
			token.startsWith("'") ||
			token.startsWith("`")
		) {
			out += `<span class="dada-hl-string">${escaped}</span>`;
		} else if (/^\d/.test(token)) {
			out += `<span class="dada-hl-number">${escaped}</span>`;
		} else if (token.startsWith("@")) {
			out += `<span class="dada-hl-type">${escaped}</span>`;
		} else if (KEYWORDS.has(token)) {
			out += `<span class="dada-hl-keyword">${escaped}</span>`;
		} else {
			const nextChar = raw[index + token.length] || "";
			if (
				/^\s*\(/.test(raw.slice(index + token.length, index + token.length + 6))
			) {
				out += `<span class="dada-hl-fn">${escaped}</span>`;
			} else if (
				token.length > 1 &&
				/^[A-Z]/.test(token) &&
				!/^[A-Z0-9_]+$/.test(token) &&
				nextChar !== "("
			) {
				out += `<span class="dada-hl-type">${escaped}</span>`;
			} else {
				out += escaped;
			}
		}

		lastIndex = index + token.length;
	}

	if (lastIndex < raw.length) {
		out += escapeHtml(raw.slice(lastIndex));
	}
	return out;
}

export function renderCodeBlock(
	rawCode: string,
	rawLang: string,
	closed = true,
): string {
	const lang = normalizeLang(rawLang);
	const preview =
		closed && /^(python3?|py|html|htm)$/i.test(rawLang.trim().split(/\s+/)[0])
			? ` data-preview="${lang}"`
			: "";
	const cleanCode = rawCode.replace(/\n$/, "");
	const save =
		closed && /^(csv|tsv|json|svg|txt)$/.test(lang)
			? ` data-export="${lang}"`
			: "";
	const highlighted = highlightCode(cleanCode, lang);
	return (
		`<div class="dada-codeblock"${preview}${save}>` +
		`<div class="dada-codebar">` +
		`<span class="dada-codelang">${escapeHtml(lang)}</span>` +
		'<button type="button" class="dada-code-copy" aria-label="复制代码" aria-live="polite"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><g class="copy"><rect x="9" y="9" width="13" height="13" rx="3"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></g><path class="done" d="M5 12l5 5L20 7"/></svg></button>' +
		"</div>" +
		`<pre class="dada-pre"><code class="dada-code">${highlighted}</code></pre>` +
		"</div>"
	);
}

function renderKatex(tex: string, displayMode: boolean): string {
	if (!katexMod) {
		preloadKatex();
		const fallback = escapeHtml(
			displayMode ? `$$${tex.trim()}$$` : `$${tex.trim()}$`,
		);
		return displayMode
			? `<div class="dada-math-block dada-math-pending">${fallback}</div>`
			: `<span class="dada-math-inline dada-math-pending">${fallback}</span>`;
	}
	try {
		const html = katexMod.renderToString(tex.trim(), {
			displayMode,
			throwOnError: false,
			strict: false,
			trust: false,
		});
		return displayMode
			? `<div class="dada-math-block">${html}</div>`
			: `<span class="dada-math-inline">${html}</span>`;
	} catch {
		return escapeHtml(displayMode ? `$$${tex}$$` : `$${tex}$`);
	}
}

function isSafeUrl(rawUrl: string): boolean {
	const trimmed = rawUrl.trim();
	if (!trimmed) return false;
	if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
	return /^(https?:|mailto:)/i.test(trimmed);
}

function renderInline(
	escapedText: string,
	restoreInlineToken: (text: string) => string,
): string {
	let result = escapedText;

	// Links [label](url) — text is already HTML-escaped
	result = result.replace(
		/\[([^\]]+)\]\(([^)\s]+)\)/g,
		(_match, label: string, rawUrl: string) => {
			const unescapedUrl = rawUrl
				.replace(/&amp;/g, "&")
				.replace(/&quot;/g, '"')
				.replace(/&#39;/g, "'");
			if (!isSafeUrl(unescapedUrl)) return `${label} (${rawUrl})`;
			return `<a class="dada-link" href="${escapeAttr(unescapedUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
		},
	);

	// Bold / italic / strikethrough
	result = result.replace(
		/\*\*\*([^*\n]+?)\*\*\*/g,
		"<strong><em>$1</em></strong>",
	);
	result = result.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
	result = result.replace(/~~([^~\n]+?)~~/g, "<del>$1</del>");
	result = result.replace(
		/(^|[\s(（])\*([^*\n]+?)\*(?=$|[\s).,，。；：！？）])/g,
		"$1<em>$2</em>",
	);

	return restoreInlineToken(result);
}

function parseTableRow(line: string): string[] {
	let trimmed = line.trim();
	if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
	if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
	return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
	const trimmed = line.trim();
	if (!trimmed.includes("-")) return false;
	return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(trimmed);
}

export function renderMarkdown(source: string): string {
	if (!source) return "";

	const placeholders: string[] = [];
	const pushPlaceholder = (html: string): string => {
		const idx = placeholders.length;
		placeholders.push(html);
		return `@@DADA_TOK_${idx}@@`;
	};

	const restoreTokens = (text: string): string => {
		// Never expand placeholder-looking text inside already escaped code.
		return text.replace(
			/@@DADA_TOK_(\d+)@@/g,
			(_m, i: string) => placeholders[Number(i)] ?? "",
		);
	};

	let text = source.replace(/\r\n/g, "\n");

	// 1. Extract fenced code blocks (including unclosed trailing fence while streaming)
	text = text.replace(
		/```([^\n`]*)\n([\s\S]*?)```/g,
		(_m, lang: string, code: string) =>
			`\n${pushPlaceholder(renderCodeBlock(code, lang))}\n`,
	);
	text = text.replace(
		/```([^\n`]*)\n([\s\S]*)$/,
		(_m, lang: string, code: string) =>
			`\n${pushPlaceholder(renderCodeBlock(code, lang, false))}\n`,
	);

	// 2. Extract inline code spans
	text = text.replace(/`([^`\n]+?)`/g, (_m, code: string) =>
		pushPlaceholder(
			`<code class="dada-inline-code">${escapeHtml(code)}</code>`,
		),
	);

	// 3. Extract block LaTeX math ($$ ... $$ and \[ ... \])
	text = text.replace(
		/\$\$([\s\S]+?)\$\$/g,
		(_m, tex: string) => `\n${pushPlaceholder(renderKatex(tex, true))}\n`,
	);
	text = text.replace(
		/\\\[([\s\S]+?)\\\]/g,
		(_m, tex: string) => `\n${pushPlaceholder(renderKatex(tex, true))}\n`,
	);

	// 4. Extract inline LaTeX math (\( ... \) and $ ... $)
	text = text.replace(/\\\(([^\n]+?)\\\)/g, (_m, tex: string) =>
		pushPlaceholder(renderKatex(tex, false)),
	);
	text = text.replace(
		/(^|[^\\$])\$([^\s$](?:[^$\n]*[^\s$])?)\$(?!\d)/g,
		(match, prefix: string, tex: string) => {
			// Skip bare currency pairs like "$100 ... $200"
			if (/^\d+(?:[.,]\d+)?\s+/.test(tex) && !/[\\^_{}=+\-*/]/.test(tex)) {
				return match;
			}
			return `${prefix}${pushPlaceholder(renderKatex(tex, false))}`;
		},
	);

	// 5. HTML-escape all remaining prose to guarantee zero XSS
	const escaped = escapeHtml(text);

	// 6. Block-level Markdown parsing
	const lines = escaped.split("\n");
	const htmlBlocks: string[] = [];
	let i = 0;

	const inline = (line: string) => renderInline(line, (s) => s);

	while (i < lines.length) {
		const rawLine = lines[i];
		const trimmed = rawLine.trim();

		if (!trimmed) {
			i++;
			continue;
		}

		// Standalone block token (code block / block math)
		if (/^@@DADA_TOK_\d+@@$/.test(trimmed)) {
			htmlBlocks.push(trimmed);
			i++;
			continue;
		}

		// Horizontal rule
		if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
			htmlBlocks.push('<hr class="dada-hr" />');
			i++;
			continue;
		}

		// Heading
		const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
		if (headingMatch) {
			const level = headingMatch[1].length;
			htmlBlocks.push(
				`<h${level} class="dada-h dada-h${level}">${inline(headingMatch[2])}</h${level}>`,
			);
			i++;
			continue;
		}

		// Blockquote
		if (trimmed.startsWith("&gt;")) {
			const quoteLines: string[] = [];
			while (i < lines.length && lines[i].trim().startsWith("&gt;")) {
				quoteLines.push(lines[i].trim().replace(/^&gt;\s?/, ""));
				i++;
			}
			htmlBlocks.push(
				`<blockquote class="dada-quote">${quoteLines
					.map((l) => inline(l))
					.join("<br />")}</blockquote>`,
			);
			continue;
		}

		// GFM Table
		if (
			trimmed.includes("|") &&
			i + 1 < lines.length &&
			isTableSeparator(lines[i + 1])
		) {
			const headers = parseTableRow(lines[i]);
			i += 2;
			const rows: string[][] = [];
			while (
				i < lines.length &&
				lines[i].trim() &&
				lines[i].trim().includes("|")
			) {
				rows.push(parseTableRow(lines[i]));
				i++;
			}
			const thead = `<thead><tr>${headers
				.map((h) => `<th>${inline(h)}</th>`)
				.join("")}</tr></thead>`;
			const tbody = rows.length
				? `<tbody>${rows
						.map(
							(r) =>
								`<tr>${headers
									.map((_, ci) => `<td>${inline(r[ci] ?? "")}</td>`)
									.join("")}</tr>`,
						)
						.join("")}</tbody>`
				: "";
			htmlBlocks.push(
				`<div class="dada-table-wrap"><table class="dada-table">${thead}${tbody}</table></div>`,
			);
			continue;
		}

		// Unordered list
		if (/^[-*+]\s+/.test(trimmed)) {
			const items: string[] = [];
			while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
				items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
				i++;
			}
			htmlBlocks.push(
				`<ul class="dada-list dada-ul">${items
					.map((item) => `<li>${inline(item)}</li>`)
					.join("")}</ul>`,
			);
			continue;
		}

		// Ordered list
		if (/^\d+\.\s+/.test(trimmed)) {
			const items: string[] = [];
			while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
				items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
				i++;
			}
			htmlBlocks.push(
				`<ol class="dada-list dada-ol">${items
					.map((item) => `<li>${inline(item)}</li>`)
					.join("")}</ol>`,
			);
			continue;
		}

		// Paragraph (stop at blank line or next block start)
		const paraLines: string[] = [];
		while (i < lines.length) {
			const cur = lines[i].trim();
			if (
				!cur ||
				/^@@DADA_TOK_\d+@@$/.test(cur) ||
				/^(#{1,6})\s+/.test(cur) ||
				cur.startsWith("&gt;") ||
				/^[-*+]\s+/.test(cur) ||
				/^\d+\.\s+/.test(cur) ||
				/^(?:-{3,}|\*{3,}|_{3,})$/.test(cur) ||
				(cur.includes("|") &&
					i + 1 < lines.length &&
					isTableSeparator(lines[i + 1]))
			) {
				break;
			}
			paraLines.push(cur);
			i++;
		}
		if (paraLines.length > 0) {
			htmlBlocks.push(
				`<p class="dada-p">${paraLines.map((l) => inline(l)).join("<br />")}</p>`,
			);
		}
	}

	return restoreTokens(htmlBlocks.join("\n"));
}
