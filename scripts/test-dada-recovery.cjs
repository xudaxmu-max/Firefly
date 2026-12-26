// node scripts/test-dada-recovery.cjs http://127.0.0.1:4321/dada/
// Uses a disposable browser and simulated SSE. No real credentials or model calls.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const XLSX = require("xlsx");

const url = process.argv[2] ?? "http://127.0.0.1:4321/dada/";
const model = "deepseek-v4.1-flash";
const broken = 'data: {"choices":[{"delta":{"reasoning_content":"测试"}}]}\n\n';
const complete = 'data: {"choices":[{"delta":{"content":"完成"},"finish_reason":"stop"}]}\n\n';

function workbook(n) {
	const book = XLSX.utils.book_new();
	const rows = [["序号", "测量值", "时间", "状态", "温度", "通道"]];
	for (let i = 1; i <= n; i++) {
		const pad = v => String(v).padStart(2, "0");
		rows.push([i, +(i * .1234).toFixed(3),
			"00:" + pad(Math.floor(i / 60)) + ":" + pad(i % 60),
			"正常", +(18 + Math.sin(i)).toFixed(2), i % 8]);
	}
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "实测");
	return {
		name: "实测.xlsx", mimeType: "application/octet-stream",
		buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx", compression: true }),
	};
}

async function check(browser, keyed) {
	const page = await browser.newPage({ serviceWorkers: "block" });
	const requests = [];
	const replies = [broken, complete];
	if (keyed) await page.addInitScript(() =>
		localStorage.setItem("dada_access_key_v1", "A".repeat(32)));
	await page.route("**/api/balance", r => r.fulfill({ json: {
		ok: true, valid: true, mode: keyed ? "key" : "free", unlimited_deepseek: keyed,
		models: [{ id: model, label: "DeepSeek" }], default_model: model,
		free_limit: 15, free_remaining: 5,
	} }));
	await page.route("**/api/chat", r => {
		requests.push(r.request().postDataJSON().messages.at(-1));
		return r.fulfill({ contentType: "text/event-stream", body: replies.shift() ?? complete });
	});
	await page.goto(url, { waitUntil: "domcontentloaded" });
	await page.locator(".dada-quota-trigger circle").first().waitFor();
	const pick = page.locator(".dada-composer-bar input[type=file]");
	const chip = page.locator(".dada-composer-card .attachment-chip");
	const send = page.locator(".dada-send-btn");
	async function ask(text) {
		const rows = page.locator(".dada-msg-assistant");
		const n = await rows.count();
		await page.locator(".dada-textarea").fill(text);
		await send.click();
		await rows.nth(n).locator(".dada-msg-actions").waitFor();
	}

	await pick.setInputFiles(workbook(391));
	await chip.waitFor();
	await ask("最后一个序号？");
	if (!keyed) {
		assert.equal(requests.length, 1);
		await ask("继续");
	}
	assert.equal(requests.length, 2);
	assert.deepEqual(requests[0], requests[1]);
	assert.match(requests[0].workbooks[0].text, /\n392\t391\t/);
	assert.equal(await page.locator(".dada-msg-assistant").last().locator(".dada-msg-error").count(), 0);
	await ask("新问题");
	assert.equal(requests.at(-1).workbooks, undefined);

	await pick.setInputFiles(workbook(4500));
	await chip.waitFor();
	assert.ok(await send.isDisabled());
	await chip.locator(".attachment-open").click();
	await page.locator(".sheet-actions select").selectOption({ index: 1 });
	await page.locator(".sheet-actions button").click();
	await ask("读取选段");
	const section = requests.at(-1).workbooks[0].text;
	assert.ok(section.length <= 96000 && section.includes("序号"));
	assert.match(section, /\n4501\t4500\t/);
	assert.doesNotMatch(section, /\n2\t1\t/);
	await page.close();
}

(async () => {
	const browser = await chromium.launch({ executablePath: process.env.DADA_TEST_CHROMIUM });
	try {
		await check(browser, false);
		await check(browser, true);
		console.log("PASS Excel, split selection, guest and keyed stream recovery");
	} finally {
		await browser.close();
	}
})().catch(error => { console.error(error); process.exitCode = 1; });