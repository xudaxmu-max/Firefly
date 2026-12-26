// Run against a dev server with Playwright and Chromium available to Node:
// node scripts/test-dada-preview.cjs http://127.0.0.1:4321/dada/
// A disposable browser context replays synthetic chat messages. No model calls.
const assert = require("node:assert/strict");
const { chromium, devices } = require("playwright");

const url = process.argv[2] ?? "http://127.0.0.1:4321/dada/";
const animated = `import matplotlib.pyplot as plt
from matplotlib.animation import FuncAnimation
plt.rcParams["font.sans-serif"] = ["SimHei", "DejaVu Sans"]
fig, ax = plt.subplots(figsize=(4, 2))
ax.set_title("谐波叠加（幅度）")
dot, = ax.plot([], [], "ro")
ax.set(xlim=(0, 12), ylim=(-1, 1))
def draw(i):
    dot.set_data([i], [0.5])
    return dot,
ani = FuncAnimation(fig, draw, frames=12, interval=50)
plt.tight_layout()
plt.show()`;
const chart = `import matplotlib.pyplot as plt
plt.plot([-1, 0, 1], [1, 0, 1])
plt.title("二次函数")
plt.savefig("/mnt/data/chart.pdf")
plt.savefig("chart.png", dpi=300)
plt.show()`;
const slow = `import asyncio
await asyncio.sleep(16)
print("done <&>")`;
const content =
	[animated, chart, slow]
		.map((code) => ["```python", code, "```"].join("\n"))
		.join("\n\n") + "\n\n```html\n<h1>预览</h1>\n```";

async function checkCopy(page, button, text) {
	await button.tap();
	await page.waitForFunction((value) => window.copiedText === value, text, {
		timeout: 3000,
	});
}

async function main() {
	const browser = await chromium.launch({
		executablePath: process.env.DADA_TEST_CHROMIUM || undefined,
	});
	try {
		const page = await browser.newPage({
			...devices["Pixel 7"],
			locale: "zh-CN",
		});
		let requests = 0;
		await page.route("**/api/chat", (route) => {
			requests++;
			return route.abort();
		});
		await page.route("**/api/balance", (route) =>
			route.fulfill({
				headers: { "Access-Control-Allow-Origin": "*" },
				json: { mode: "free", free_limit: 15, free_remaining: 15 },
			}),
		);
		await page.addInitScript((content) => {
			if (window !== top) return;
			const now = Date.now();
			const session = {
				id: "preview",
				title: "Preview",
				createdAt: now,
				updatedAt: now,
				messages: [{ id: "m1", role: "assistant", content, createdAt: now }],
			};
			localStorage.setItem("dada_sessions_v1", JSON.stringify([session]));
			localStorage.setItem("dada_active_session_v1", session.id);
			Object.defineProperty(navigator, "clipboard", {
				value: {
					writeText: async (value) => {
						window.copiedText = value;
					},
				},
				configurable: true,
			});
		}, content);
		await page.goto(url, { waitUntil: "domcontentloaded" });
		const outputs = page.locator(".dada-output");
		await outputs
			.nth(2)
			.getByText("done <&>", { exact: true })
			.waitFor({ timeout: 180000 });
		assert.equal(await page.locator(".dada-output-error").count(), 0);
		assert.doesNotMatch(
			(await outputs.allTextContents()).join(""),
			/Glyph|findfont/,
		);
		for (const [index, expected] of [12, 1].entries()) {
			const image = outputs.nth(index).locator(".dada-output-image");
			const data = await image.evaluate(async (img) => {
				await img.decode();
				return img.src.split(",")[1];
			});
			const png = Buffer.from(data, "base64");
			if (index === 1) assert.ok(png.readUInt32BE(16) >= 1800);
			const chunk = png.indexOf("acTL");
			assert.equal(chunk < 0 ? 1 : png.readUInt32BE(chunk + 4), expected);
		}
		const card = page.locator('[data-preview="python"]').first();
		assert.ok(await card.locator(".dada-pre").isHidden());
		await card.getByTitle("查看代码").tap();
		assert.ok(await card.locator(".dada-pre").isVisible());
		assert.ok(await outputs.first().isHidden());
		await card.getByTitle("查看运行结果").tap();
		assert.ok(await outputs.first().isVisible());
		const files = page.locator(".dada-downloads a");
		assert.deepEqual(
			(await files.evaluateAll((nodes) => nodes.map((n) => n.download))).sort(),
			["chart.pdf", "chart.png", "绘图-1.png", "网页.html"].sort(),
		);
		const opened = page.waitForEvent("popup");
		await page.getByTitle("在新窗口打开网页").tap();
		const tab = await opened;
		await tab.frameLocator("iframe").getByText("预览").waitFor();
		assert.equal(
			await tab.locator("iframe").getAttribute("sandbox"),
			"allow-scripts",
		);
		assert.equal(await tab.evaluate(() => window.opener === null), true);
		await tab.close();
		await outputs.first().locator(".dada-plot-zoom").tap();
		await page.getByLabel("查看原始尺寸").tap();
		assert.ok(await page.locator(".dada-lightbox-save").isVisible());
		await page.locator(".dada-lightbox-close").tap();
		const code = page.locator(".dada-code-copy").first();
		const reply = page.locator(".dada-msg-action-btn").first();
		await checkCopy(page, code, animated);
		await checkCopy(page, reply, content);
		await page.evaluate(() => {
			Object.defineProperty(navigator, "clipboard", { value: undefined });
			document.execCommand = () => false;
		});
		for (const [button, expected] of [
			[code, animated],
			[reply, content],
		]) {
			await button.tap();
			const field = page.locator(".dada-copy-dialog textarea");
			await field.waitFor({ timeout: 4000 });
			assert.equal(await field.inputValue(), expected);
			assert.ok(
				await field.evaluate(
					(el) =>
						el.selectionStart === 0 && el.selectionEnd === el.value.length,
				),
			);
			assert.doesNotMatch(await button.innerText(), /已复制/);
			await page.locator(".dada-copy-dialog button").tap();
		}
		assert.equal(requests, 0);
		console.log(
			"Chinese charts, animation, downloads, sandboxed tab, toggle, timeout, zoom and clipboard checks passed.",
		);
	} finally {
		await browser.close();
	}
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
