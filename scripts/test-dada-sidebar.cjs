// node scripts/test-dada-sidebar.cjs http://127.0.0.1:4321/dada/
// Isolated histories only. No chat or balance requests reach the Worker.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const url = process.argv[2] ?? "http://127.0.0.1:4321/dada/";

async function check(browser, width, height) {
	const mobile = width < 860;
	const page = await browser.newPage({
		viewport: { width, height },
		hasTouch: mobile,
		locale: "zh-CN",
		serviceWorkers: "block",
	});
	await page.route("**/api/chat", (route) => route.abort());
	await page.route("**/api/balance", (route) =>
		route.fulfill({
			headers: { "Access-Control-Allow-Origin": "*" },
			json: { mode: "free", free_limit: 15, free_remaining: 12 },
		}),
	);
	await page.addInitScript(() => {
		if (window !== top || localStorage.getItem("dada_sessions_v1")) return;
		const now = Date.now();
		const titles = ["用简单例子解释一下傅里叶变换", "长标题".repeat(12)];
		const sessions = Array.from({ length: 48 }, (_, i) => ({
			id: String(i),
			title: titles[i] ?? `示例会话 ${i}`,
			createdAt: now - i,
			updatedAt: now - i,
			messages: [
				{ id: "msg", role: "user", content: "测试消息", createdAt: now - i },
			],
		}));
		localStorage.setItem("dada_sessions_v1", JSON.stringify(sessions));
		localStorage.setItem("dada_active_session_v1", "0");
	});

	await page.goto(url, { waitUntil: "domcontentloaded" });
	const sidebar = page.locator(".dada-sidebar");
	const open = page.locator(".dada-topbar-toggle");
	const rows = sidebar.locator(".dada-history-item");
	await rows.first().waitFor({ state: "attached" });
	if (mobile) await open.tap();
	await sidebar.waitFor();
	const nav = page.locator(".home-nav nav");
	assert.equal(await nav.isVisible(), !mobile);
	const tools = sidebar.locator(".dada-nav-btn");
	assert.deepEqual(await tools.allInnerTexts(), [
		"新聊天",
		"搜索聊天",
		"创作图片",
	]);
	for (const tool of await tools.all()) assert.ok(await tool.isVisible());
	const list = sidebar.getByRole("navigation");
	assert.ok(await list.evaluate((n) => n.scrollHeight > n.clientHeight));
	const row = rows.nth(1);
	const actions = row.locator(".dada-history-actions");
	const title = row.locator(".dada-history-title");
	if (!mobile) {
		assert.ok(await actions.isHidden());
		await row.hover();
	}
	await actions.waitFor();
	assert.ok(await title.evaluate((n) => n.scrollWidth > n.clientWidth));
	const text = await title.boundingBox();
	const icons = await actions.boundingBox();
	assert.ok(text.x >= 14 && text.x + text.width <= icons.x + 1);
	assert.ok(
		Math.abs(text.y + text.height / 2 - icons.y - icons.height / 2) < 2,
	);
	for (const icon of await actions.locator("svg").all()) {
		const box = await icon.boundingBox();
		assert.ok(box.width >= 15 && box.width <= 21 && box.height <= 21);
	}
	if (process.env.DADA_TEST_SCREENSHOTS) {
		await sidebar.screenshot({ path: `sidebar-${width}.png` });
	}
	await actions.getByLabel("重命名会话").click();
	await row.getByRole("textbox").fill("侧栏检查");
	await page.keyboard.press("Enter");
	await tools.nth(1).click();
	const search = sidebar.getByRole("textbox");
	await search.fill("不存在的历史");
	await sidebar.getByText("没有匹配的聊天").waitFor();
	await search.fill("侧栏检查");
	assert.equal(await rows.count(), 1);
	await rows.first().getByText("侧栏检查").click();
	if (mobile) {
		await sidebar.waitFor({ state: "hidden" });
		await open.tap();
	}
	assert.equal(
		await sidebar.locator('[aria-current="true"]').innerText(),
		"侧栏检查",
	);
	const last = rows.last();
	await last.scrollIntoViewIfNeeded();
	if (!mobile) await last.hover();
	await last.getByLabel("删除会话", { exact: true }).click();
	assert.equal(await rows.count(), 48);
	await last.getByLabel("确认删除会话").click();
	assert.equal(await rows.count(), 47);
	await sidebar.getByLabel("收起侧栏").click();
	await sidebar.waitFor({ state: "hidden" });
	await nav.waitFor();
	await open.click();
	await tools.first().click();
	await page.locator(".dada-empty-stage").waitFor();
	await page.locator(".dada-quota-trigger").waitFor();
	await page.close();
	console.log("Sidebar passed", width, height);
}

async function main() {
	const browser = await chromium.launch({
		executablePath: process.env.DADA_TEST_CHROMIUM || undefined,
	});
	try {
		await check(browser, 2560, 1270);
		await check(browser, 1024, 720);
		await check(browser, 390, 844);
		await check(browser, 320, 568);
	} finally {
		await browser.close();
	}
}
main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
