import { copyFile, readdir, writeFile } from "node:fs/promises";
import brand from "../src/config/brand.json" with { type: "json" };

const root = new URL("../public/work-log/", import.meta.url);
const dates = (await readdir(root, { withFileTypes: true }))
	.filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(entry.name))
	.map((entry) => entry.name)
	.sort();
const mainLinks = [
	["主页", "/"], ["文章", "/archive/"], ["番剧", "/anime/"],
	["网址导航", "/booknav/"], ["相册", "/gallery/"],
];
const extra = [
	["分类", "/categories/"], ["时间线", "/timeline/"], ["实验室", "/projects/"], ["我的设备", "/devices/"],
	["技能", "/skills/"], ["关于我", "/about/"], ["RSS 订阅", "/rss/"],
];
const link = ([label, href], className = "") =>
	`<a${className ? ` class="${className}"` : ""} href="${href}">${label}</a>`;
const chevron = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg>`;
const lock = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>`;
const dateLinks = (date) => dates.map((day) =>
	`<a href="/work-log/${day}/" data-date="${day}" aria-label="${day} 工作日志"${day === date ? ' aria-current="date"' : ""}><time datetime="${day}">${day.slice(5).replace("-", " / ")}</time></a>`
).join("");
const html = (date) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'">
<title>${date} 工作日志 · ${brand.name}</title><link rel="icon" href="${brand.avatar}">
<script src="/work-log/journal.js?v=reader3" defer></script><script src="/work-log/unlock.js?v=reader4" defer></script>
<link rel="stylesheet" href="/work-log/article-reading.css?v=reader3"><link rel="stylesheet" href="/work-log/work-log.css?v=reader3"></head>
<body><header class="journal-nav">
<a class="brand" href="/" aria-label="${brand.name} 首页"><img src="${brand.avatar}" width="25" height="25" alt="">${brand.name}</a>
<nav aria-label="主导航">${mainLinks.map((item) => link(item, "direct")).join("")}
<a class="direct current" href="/work-log/" aria-current="page">工作日志</a>
<details id="journal-menu"><summary>更多 <span aria-hidden="true">⌄</span></summary>
<div class="menu-list">${mainLinks.map((item) => link(item,"mobile-link")).join("")}${extra.map((item) => link(item)).join("")}</div></details></nav>
<a class="search-pill" href="/search/" aria-label="搜索文章"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg></a>
</header>
<main class="journal-shell" data-date="${date}" data-dates="${dates.join(",")}">
	<aside class="date-rail" aria-label="按日期选择日志">
		<h2>日志归档</h2><p class="rail-year"><time datetime="${date.slice(0, 4)}">${date.slice(0, 4)}</time></p>
		<nav class="date-window" aria-label="工作日志日期">${dateLinks(date)}</nav>
	</aside>
	<div class="journal-body">
		<header class="journal-header">
			<div class="journal-breadcrumb"><a href="/">首页</a><span aria-hidden="true">/</span><a href="/work-log/">工作日志</a></div>
			<div class="entry-controls">
				<p id="journal-date" aria-live="polite"><time datetime="${date}">${date}</time></p>
				<button id="relock" type="button" hidden>${lock}<span>重新锁定</span></button>
			</div>
		</header>
		<div class="journal-page">
			<section id="gate" aria-labelledby="gate-title">
				<div class="lock-mark">${lock}</div>
				<p class="eyebrow">工作日志 · 密码保护</p>
				<h1 id="gate-title">这一天的工作手记</h1>
				<p class="gate-description">输入访问密码，查看当天的完整记录。</p>
				<label for="secret">访问密码</label>
				<div class="unlock"><input id="secret" type="password" inputmode="${date === "2026-12-22" ? "text" : "numeric"}" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="${date === "2026-12-22" ? 32 : 6}" placeholder="${date === "2026-12-22" ? "访问密码" : "六位数字"}" aria-describedby="status"><button id="open" type="button">解锁日志</button></div>
				<p id="status" class="status" role="status" aria-live="polite"></p>
				<noscript><p>请启用 JavaScript 后解锁日志。日期链接也可以独立打开。</p></noscript>
			</section>
			<article id="entry" hidden></article>
		</div>
		<footer class="journal-footer">
			<div class="step-buttons"><button id="previous-day" type="button" aria-label="上一篇日志">${chevron}<span>上一篇</span></button><button id="next-day" type="button" aria-label="下一篇日志"><span>下一篇</span>${chevron}</button></div>
			<span id="entry-count">${dates.indexOf(date) + 1} / ${dates.length} 篇记录</span>
		</footer>
	</div>
	<aside class="journal-outline" id="journal-outline" aria-label="文章目录" hidden>
		<h2>文章目录</h2><nav id="journal-toc" aria-label="章节"></nav>
	</aside>
</main>
<dialog id="image-viewer" aria-label="大图预览"><button type="button" aria-label="关闭大图">关闭</button><figure></figure></dialog>
</body></html>`;
await writeFile(new URL("index.html", root), html(dates.at(-1)));
for (const date of dates) await writeFile(new URL(`${date}/index.html`, root), html(date));
await copyFile(new URL("../src/styles/article-reading.css", import.meta.url), new URL("article-reading.css", root));
console.log(`Prepared article reader for ${dates.length} encrypted entries.`);
