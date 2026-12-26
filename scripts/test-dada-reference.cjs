// node scripts/test-dada-reference.cjs http://127.0.0.1:4321/dada/
// Disposable profile. Both HTTP endpoints are intercepted, including on reload.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const model = "gpt-image-2.6-sunburst";
const url = process.argv[2] ?? "http://127.0.0.1:4321/dada/";

async function check(browser, width) {
	const mobile = width < 860;
	const page = await browser.newPage({
		viewport: { width, height: mobile ? 812 : 920 },
		isMobile: mobile, hasTouch: mobile, serviceWorkers: "block",
	});
	page.setDefaultTimeout(9500);
	const sent = [];
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.addInitScript(id => localStorage.setItem("dada_selected_model_v1", id), model);
	await page.route("**/api/balance", route => route.fulfill({ json: {
		mode:"free", free_remaining:10, free_limit:15, default_model:model,
		models:[{id:model,label:"GPT-Image 2.6 (生图)"}],
	}}));
	let fail = false;
	const source = await page.evaluate(() => {
		const canvas = document.createElement("canvas");
		canvas.width = 640;
		canvas.height = 360;
		const ctx = canvas.getContext("2d");
		ctx.fillStyle = "#89bcd8";
		ctx.fillRect(0, 0, 640, 360);
		ctx.fillStyle = "#ffebbb";
		ctx.beginPath(); ctx.arc(440, 175, 77, 0, 2 * Math.PI); ctx.fill();
		ctx.fillStyle = "#397ea0";
		ctx.fillRect(0, 212, 640, 148);
		return { webp:canvas.toDataURL("image/webp"), png:canvas.toDataURL() };
	});
	await page.route("**/api/chat", route => {
		sent.push(route.request().postDataJSON());
		const frame = fail ? {error:{message:"模拟中断"}} : {images:[source.webp]};
		return route.fulfill({
			contentType:"text/event-stream",
			body:"data: " + JSON.stringify(frame) + "\n\ndata: [DONE]\n\n",
		});
	});
	const input = page.locator(".dada-textarea");
	const composer = page.locator(".dada-composer-card");
	const pin = composer.locator(".reference-pin");
	const send = async text => {
		const n = sent.length;
		await input.fill(text);
		await page.locator(".dada-send-btn:not(.dada-stop-btn)").click();
		await page.locator(".dada-msg-assistant").last().locator(fail ? ".dada-msg-error" : ".dada-use-reference:enabled").waitFor();
		assert.equal(sent.length,n+1);
		assert.equal(sent[n].model,model);
		assert.equal(sent[n].messages.length,1);
		return sent[n].messages[0];
	};
	const sidebar = async () => {
		if (mobile) await page.locator(".dada-topbar-toggle").tap();
	};
	try {
		await page.goto(url, { waitUntil:"domcontentloaded" });
		await page.locator(".dada-quota-trigger circle").first().waitFor();
		const upload = page.locator("input[type=file]").first();
		const file = { name:"风景.png",mimeType:"image/png",buffer:Buffer.from(source.png.split(",")[1],"base64") };
		await upload.setInputFiles(file);
		await pin.waitFor();
		assert.ok(await page.locator(".dada-send-btn").isDisabled());
		const initial = await send("日落的海边");
		assert.match(initial.pictures[0], /^data:image\/jpeg;base64,/);
		assert.equal(initial.referenceAspect,16/9);
		assert.equal(await pin.count(),0);
		const reuse = page.getByRole("button",{name:"用作参考"}).first();
		await page.locator(".dada-generated-img").first().evaluate(img => img.decode());
		await reuse.click();
		await pin.waitFor();
		await reuse.click();
		assert.equal(await pin.count(),1);
		await pin.click();
		assert.equal(await pin.getAttribute("aria-pressed"),"true");
		assert.equal(await composer.locator(".attachment-open img").getAttribute("src"),source.webp);
		await input.fill("保留画风，改成月夜");
		await page.evaluate(() => document.fonts.ready);
		await page.waitForTimeout(200);
		assert.ok(await composer.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
		if (process.env.DADA_TEST_SCREENSHOTS) {
			await composer.screenshot({path:"ref-composer-"+width+".png"});
			await page.locator(".dada-image-card").first().screenshot({path:"ref-card-"+width+".png"});
		}
		const scene = await send("保留画风，改成月夜");
		assert.deepEqual(scene.pictures,[source.webp]);
		assert.equal(scene.referenceAspect,16/9);
		await sidebar();
		await page.locator(".dada-new-chat-btn").click();
		assert.equal(await pin.count(),0);
		assert.equal((await send("独立场景")).pictures,undefined);
		await sidebar();
		await page.locator(".dada-history-main").filter({hasText:"日落的海边"}).click();
		await pin.waitFor();
		await page.reload({waitUntil:"domcontentloaded"});
		await pin.waitFor();
		assert.equal(await composer.locator(".attachment-open img").getAttribute("src"),source.webp);
		await upload.setInputFiles(file);
		await pin.nth(1).waitFor();
		fail = true;
		const mixed = await send("参考图二的颜色，换个角度 9:16");
		assert.deepEqual(mixed.pictures,[source.webp,initial.pictures[0]]);
		fail = false;
		await page.reload({waitUntil:"domcontentloaded"});
		await page.locator(".dada-msg-error button").last().click();
		await page.locator(".dada-msg-assistant").last().locator(".dada-use-reference:enabled").waitFor();
		assert.deepEqual(sent.at(-1).messages[0],mixed);
		await pin.click();
		assert.equal(await pin.getAttribute("aria-pressed"),"false");
		await composer.locator(".attachment-remove").click();
		assert.equal((await send("不用参考图")).pictures,undefined);
		assert.equal(sent.length,6);
		assert.deepEqual(errors,[]);
		console.log("PASS",width,"upload, reuse, pin, switch, reload, ordered edits, manual retry, remove, text only");
	} finally {
		await page.close();
	}
}

(async () => {
	const browser = await chromium.launch({ executablePath: process.env.DADA_TEST_CHROMIUM });
	try {
		for (const width of [1440,390,320]) await check(browser,width);
	} finally {
		await browser.close();
	}
})().catch(error => { console.error(error); process.exitCode = 1; });
