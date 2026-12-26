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

async function checkImageRecovery(browser) {
	const page = await browser.newPage({ serviceWorkers: "block" });
	const image = "gpt-image-2.6-sunburst";
	const prompt = "画一只小猫，16：9";
	const sent = [];
	await page.addInitScript(({ image, prompt }) => {
		const messages = [prompt, "还没好吗", "重试"].flatMap((content, i) => [
			{ id: "u"+i, role:"user", content, createdAt:Date.now() },
			{ id: "a"+i, role:"assistant", content:"", model:image, createdAt:Date.now(),
				...(i ? { error:"这把密钥还有请求正在处理" } : { reasoning:"正在绘制 1024×1024 图像，预计需要 6~15 秒…" }) },
		]);
		localStorage.setItem("dada_selected_model_v1", image);
		localStorage.setItem("dada_active_session_v1", "image-test");
		localStorage.setItem("dada_sessions_v1", JSON.stringify([
			{ id:"image-test", model:image, title:prompt, messages },
		]));
	}, { image, prompt });
	await page.route("**/api/balance", r => r.fulfill({ json: {
		ok:true, valid:true, mode:"free", default_model:image,
		models:[{id:image,label:"GPT-Image"}], free_remaining:5, free_limit:15,
	} }));
	let release;
	const waiting = new Promise(resolve => { release = resolve; });
	await page.route("**/api/chat", async r => {
		sent.push(r.request().postDataJSON().messages.at(-1).content);
		if (sent.length === 1) {
			await waiting;
			return r.abort().catch(() => {});
		}
		const frame = sent.length === 2
			? {error:{code:"image_timeout",message:"生图等待超时"}}
			: {images:["data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="]};
		return r.fulfill({contentType:"text/event-stream", body:"data: "+JSON.stringify(frame)+"\n\ndata: [DONE]\n\n"});
	});
	try {
		await page.goto(url, { waitUntil:"domcontentloaded" });
		const rows = page.locator(".dada-msg-assistant");
		const retry = rows.last().locator(".dada-msg-error button");
		await retry.waitFor();
		assert.match(await rows.first().innerText(), /已中断/);
		assert.equal(await page.locator(".dada-reasoning").count(), 0);
		for (const input of [prompt, "海边 9:16", "小猫", "重试"]) {
			await page.locator(".dada-textarea").fill(input);
			assert.equal(await page.locator(".dada-image-size").count(), 0);
			assert.doesNotMatch(await page.locator(".dada-composer-bar").innerText(), /16:9|9:16|×/);
		}
		await page.locator(".dada-textarea").fill("还没好吗？");
		await page.locator(".dada-send-btn").click();
		await page.getByText(/点「重新生成」可使用原来的描述/).first().waitFor();
		assert.equal(sent.length, 0);
		await retry.click();
		await page.getByText(/正在绘制 1536 × 864 图像/).waitFor();
		await page.locator(".dada-stop-btn").click();
		release();
		await rows.last().getByText(/已停止等待/).waitFor();
		await retry.click();
		await rows.last().getByText(/生图等待超时/).waitFor();
		await retry.click();
		await rows.last().locator("img").first().waitFor();
		assert.deepEqual(sent,[prompt,prompt,prompt]);
		console.log("PASS old image state, status inquiry, stop, timeout and manual retry with original prompt");
	} finally {
		release();
		await page.close();
	}
}

// The test controls when each SSE response ends. No request leaves this browser.
async function checkSessionSwitch(browser, width) {
	const mobile = width < 860;
	const page = await browser.newPage({
		serviceWorkers: "block", viewport: { width, height: 850 }, hasTouch: mobile,
	});
	page.setDefaultTimeout(7500);
	const image = "gpt-image-2.6-sunburst";
	await page.route("**/api/chat", r => r.abort());
	await page.route("**/api/balance", r => r.fulfill({json:{
		mode:"free", free_limit:15, free_remaining:10, default_model:model,
		models:[{id:model,label:"DeepSeek"},{id:image,label:"GPT-Image 2.6"}],
	}}));
	await page.addInitScript(defaultModel => {
		localStorage.setItem("dada_selected_model_v1", defaultModel);
		const fetch = window.fetch.bind(window);
		window.turns = [];
		window.fetch = (resource, init) => {
			if (!String(resource).endsWith("/api/chat")) return fetch(resource,init);
			const turn = { aborted: false };
			window.turns.push(turn);
			const stream = new ReadableStream({
				start(controller) {
					const write = text => controller.enqueue(new TextEncoder().encode("data: " + text + "\n\n"));
					turn.finish = (content, picture) => {
						write(JSON.stringify({
							choices:[{delta:{content}}],
							images:picture ? ["data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="] : undefined,
						}));
						write("[DONE]");
						controller.close();
					};
					if (window.turns.length === 1)
						write(JSON.stringify({choices:[{delta:{content:"第一段回复"}}]}));
					init.signal.addEventListener("abort", () => {
						turn.aborted = true;
						controller.error(new DOMException("stopped", "AbortError"));
					});
				},
			});
			return Promise.resolve(new Response(stream, {headers:{"Content-Type":"text/event-stream"}}));
		};
	},model);
	const openSidebar = async () => {
		if (mobile) await page.locator(".dada-topbar-toggle").click();
	};
	const row = text => page.locator(".dada-history-main").filter({hasText:text});
	const select = async text => {
		await openSidebar();
		await row(text).click();
	};
	const stop = page.locator(".dada-stop-btn");
	const send = async text => {
		await page.locator(".dada-textarea").fill(text);
		await page.locator(".dada-send-btn:not(.dada-stop-btn)").click();
		await stop.waitFor();
	};
	try {
		await page.goto(url, {waitUntil:"domcontentloaded"});
		await page.locator(".dada-quota-trigger circle").first().waitFor();
		await send("文字请求");
		await page.getByText("第一段回复",{exact:true}).waitFor();
		await openSidebar();
		await page.getByRole("button",{name:"创作图片", exact:true}).click();
		await send("海边，16:9");
		await page.getByText(/正在绘制 1536 × 864/).waitFor();
		await openSidebar();
		await page.locator(".dada-new-chat-btn").click();
		await send("高山，9:16");
		await page.getByText(/正在绘制 864 × 1536/).waitFor();
		await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", {
			key:"dada_sessions_v1", storageArea:localStorage,
		})));
		await select("海边");
		await page.getByText(/正在绘制 1536 × 864/).waitFor();
		await select("高山");
		await stop.click();
		await page.getByText(/已停止等待/).waitFor();
		assert.deepEqual(await page.evaluate(()=>window.turns.map(t=>t.aborted)),[false,false,true]);
		await page.evaluate(()=>window.turns[0].finish("，第二段回复"));
		await openSidebar();
		await row("文字请求").locator(".unread-dot").waitFor();
		await row("文字请求").click();
		await page.locator(".dada-markdown").filter({hasText:"第一段回复，第二段回复"}).waitFor();
		await page.evaluate(()=>window.turns[1].finish("图片完成",true));
		await openSidebar();
		await row("海边").locator(".unread-dot").waitFor();
		assert.equal(await page.locator(".dada-generated-img").count(),0);
		await row("海边").click();
		await page.locator(".dada-generated-img").waitFor();
		assert.equal(await page.locator(".dada-msg-error").count(),0);
		assert.equal(await page.locator(".dada-stop-btn").count(),0);
		const saved = await page.evaluate(()=>JSON.parse(localStorage.getItem("dada_sessions_v1")));
		assert.equal(saved.find(s=>s.title.includes("海边")).messages.at(-1).images.length,1);
		assert.match(saved.find(s=>s.title.includes("文字请求")).messages.at(-1).content,/第二段回复/);
		console.log("PASS",width,"switch, new chat, concurrent text and images, independent stop, unread and saved results");
	} finally {
		await page.close();
	}
}

(async () => {
	const browser = await chromium.launch({ executablePath: process.env.DADA_TEST_CHROMIUM });
	try {
		await checkSessionSwitch(browser, 1440);
		await checkSessionSwitch(browser, 390);
		await checkImageRecovery(browser);
		if (process.argv.includes("--image-only")) return;
		await check(browser, false);
		await check(browser, true);
		console.log("PASS Excel, split selection, guest and keyed stream recovery");
	} finally {
		await browser.close();
	}
})().catch(error => { console.error(error); process.exitCode = 1; });
