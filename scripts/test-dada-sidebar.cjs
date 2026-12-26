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
	await actions.getByRole("button").click();
	const menu = page.getByRole("dialog", { name: "会话操作" });
	await menu.getByRole("menuitem", { name: "重命名" }).click();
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
	await last.getByRole("button", { name: /更多操作/ }).click();
	await menu.getByRole("menuitem", { name: "删除" }).click();
	assert.equal(await rows.count(), 48);
	await menu.getByRole("button", { name: "确认删除" }).click();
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

async function checkMenu(browser) {
	const context = await browser.newContext({ viewport:{width:1440,height:900},serviceWorkers:"block" });
	await context.route("**/api/balance", r => r.fulfill({json:{mode:"free",free_limit:15,free_remaining:3}}));
	await context.route("**/api/chat", r => r.abort());
	const page=await context.newPage();
	page.setDefaultTimeout(5500);
	await page.addInitScript(()=>{
		Object.defineProperty(navigator,"clipboard",{value:{writeText: async text=>{window.testCopy=text;}}});
		if (localStorage.getItem("dada_sessions_v1")) return;
		localStorage.setItem("dada_sessions_v1", JSON.stringify(["方案","实验"].map((title,i)=>({
			id:"case"+i,title,createdAt:99-i,updatedAt:99-i,
			messages:[{id:"u",role:"user",content:"问题",attachments:[{name:"内部",text:"hidden-file"}]},
				{id:"a",role:"assistant",content:"回答",reasoning:"hidden-note"}]
		}))));
		localStorage.setItem("dada_active_session_v1","case0");
	});
	await page.goto(url,{waitUntil:"domcontentloaded"});
	const row = page.locator(".dada-history-main").filter({hasText:"实验"}).first();
	const menu=page.getByRole("dialog",{name:"会话操作"});
	const open=async label=>{
		await row.click({button:"right"});
		assert.equal(await menu.locator("kbd,[aria-keyshortcuts]").count(),0);
		await menu.getByRole("menuitem",{name:label,exact:true}).click();
	};
	await open("置顶");
	await page.getByRole("button",{name:"置顶",exact:true}).waitFor();
	await open("取消置顶");
	await open("标记为未读");
	await row.locator(".unread-dot").waitFor();
	await page.reload({waitUntil:"domcontentloaded"});
	await row.locator(".unread-dot").waitFor();
	await open("分享");
	const preview=await menu.getByLabel("分享预览").inputValue();
	assert.ok(preview.includes("问题")&&preview.includes("回答")&&!preview.includes("hidden-"));
	await page.keyboard.press("Escape");
	await menu.getByRole("menuitem",{name:"复制",exact:true}).click();
	await menu.getByText("最后一条回复").click();
	assert.equal(await page.evaluate(()=>window.testCopy),"回答");
	for (const [action,kind] of [["移至项目","项目"],["移至分区","分区"]]){
		await open(action);
		await menu.getByLabel(kind+"名称").fill("新"+kind);
		await page.keyboard.press("Enter");
		await page.getByRole("button",{name:"新"+kind,exact:true}).waitFor();
	}
	await open("归档");
	await page.getByRole("button",{name:"已归档",exact:true}).click();
	await open("取消归档");
	await row.waitFor();
	const popup=context.waitForEvent("page",{timeout:8500});
	await open("在新窗口中打开");
	const other=await popup;
	await other.locator(".dada-history-active").filter({hasText:"实验"}).waitFor({timeout:8500});
	assert.equal(await other.evaluate(()=>window.opener===null),true);
	await other.close();
	await row.locator(".unread-dot").waitFor({state:"detached"});
	await open("分叉");
	await page.locator(".dada-history-active").filter({hasText:"分叉"}).waitFor();
	const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem("dada_sessions_v1")));
	assert.equal(saved.length,3);
	assert.equal(saved[0].messages[0].attachments[0].text,"hidden-file");
	assert.notEqual(saved[0].messages[0].id,saved[1].messages[0].id);
	await context.close();
	console.log("PASS session menu, private share, copy, grouping, unread, archive, new window and branch");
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
		await checkMenu(browser);
	} finally {
		await browser.close();
	}
}
main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
