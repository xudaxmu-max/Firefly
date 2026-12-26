// Offline tests. Run with Node 24. SQLite, KV and model responses stay in memory.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as money from "../cloudflare-worker/usd-wallet.js";
import { resolveImageSize } from "../src/components/dada/imageSize.ts";
import vm from "node:vm";
let source = readFileSync(
	new URL("../cloudflare-worker/dada-proxy.js", import.meta.url),
	"utf8",
)
	.replace(/^import .*$/gm, "")
	.replaceAll("export class", "class")
	.replace("export default {", "globalThis.worker={");
const sql = new DatabaseSync(":memory:");
const db = {
	exec: (q, ...args) => {
		let rows = sql.prepare(q).all(...args);
		return {
			toArray() {
				return rows;
			},
		};
	},
};
money.setupWallet(db);
const run = (act, data) => money.wallet(db, act, data);
const kv = new Map([
	["key:OLD", JSON.stringify({ budget_cny: 5, used_cny: 1.27 })],
]);
let body;
let fail = false;
function respond(url, init) {
	body = JSON.parse(init.body);
	if (fail)
		return Response.json({ error: { message: "test" } }, { status: 403 });
	if (body.model.includes("image"))
		return Response.json({
			data: [{ b64_json: "UklGRm8=" }],
			usage: { input_tokens: 40, output_tokens: 1000 },
		});
	return new Response(
		"data: " +
			JSON.stringify({
				choices: [{ delta: { content: "ok" } }],
				usage: {
					prompt_tokens: 1000,
					prompt_tokens_details: { cached_tokens: 200 },
					completion_tokens: 100,
				},
			}) +
			"\n\ndata: [DONE]\n\n",
	);
}
const scope = {
	resolveImageSize,
	...money,
	DurableObject: class {},
	fetch: respond,
	Request,
	Response,
	URL,
	Headers,
	ReadableStream,
	TextEncoder,
	TextDecoder,
	AbortController,
	setTimeout,
	clearTimeout,
	setInterval,
	clearInterval,
	crypto,
};
vm.runInNewContext(source, scope);
const env = {
	LOCAL_USD_SECRET: "placeholder",
	ADMIN_SECRET: "unrelated",
	UPSTREAM_BASE_URL: "https://api.openai.com/v1",
	XMU_BASE_URL: "https://dada-xmu.87651818.xyz/v1",
	UPSTREAM_API_KEY: "fake",
	XMU_API_KEY: "fake2",
	DADA_KV: {
		get: async (k, t) =>
			t === "json" ? JSON.parse(kv.get(k) || "null") : kv.get(k),
		put: async (k, v) => kv.set(k, v),
	},
	OPENAI_RELAY: { idFromName: (x) => x, get: () => ({ fetch: respond }) },
	DOLLARS: {
		idFromName: (x) => x,
		get: () => ({ run: async (...args) => run(...args) }),
	},
	RATE_LIMIT_PER_MIN: 200,
	FREE_DAILY_LIMIT: 1,
};
async function call(path, data, key = "", auth = "", extra = {}) {
	const res = await scope.worker.fetch(
		new Request("https://test.net/api/" + path, {
			method: data ? "POST" : "GET",
			headers: { "X-Dada-Key": key, Authorization: "Bearer " + auth, ...extra },
			body: JSON.stringify(data),
		}),
		env,
		{ waitUntil() {} },
	);
	const txt = await res.text();
	return {
		code: res.status,
		result: txt.startsWith("{") ? JSON.parse(txt) : txt,
	};
}
const admin = (action, args = {}) =>
	call("admin/usd", { action, ...args }, "", "placeholder");
assert.equal((await call("admin/usd", { action: "list" })).code, 401);
assert.equal(
	(
		await call("admin/usd", { action: "list" }, "", "placeholder", {
			Origin: "https://test.net",
		})
	).code,
	403,
);
assert.equal(
	(await call("admin/keys", undefined, "", "placeholder")).code,
	401,
);
let create = { face: 5, count: 5, op: crypto.randomUUID() };
for (let i = 0; i < 2; i++)
	assert.equal((await admin("create", create)).result.ids.length, 5);
let summary = (await admin("list")).result;
assert.equal(summary.cards.length, 5);
assert.equal(summary.cards[0].token, undefined);
const args = { id: 1, revision: 0, op: crypto.randomUUID(), note: "student01" };
const key = (await admin("issue", args)).result.key;
assert.equal(key.length, 32);
assert.equal(
	(await admin("issue", { ...args, op: crypto.randomUUID() })).code,
	409,
);
const bal = async (k = key) => (await call("balance", undefined, k)).result;
assert.equal((await bal()).remaining_usd, 5);
assert.equal((await bal()).note, undefined);
const chat = (model, k = key, reasoning_effort) =>
	call(
		"chat",
		{ model, reasoning_effort, messages: [{ role: "user", content: "hello" }] },
		k,
	);
const img = "data:image/jpeg;base64,/9j/AA==";
const vision = (model, pictures, role = "user") =>
	call(
		"chat",
		{ model, messages: [{ role, content: "photo", pictures }] },
		key,
	);
for (const blocked of [
	vision("local", [img]),
	vision("gpt-5.4", ["https://example.com"]),
	vision("gpt-5.4", Array(5).fill(img)),
	vision("gpt-5.4", [img], "assistant"),
	vision("gpt-image-2.6-sunburst", ["https://example.com/remote.png"]),
	vision("gpt-image-2.6-sunburst", [img], "assistant"),
	vision("gpt-image-2.6-sunburst", Array(5).fill(img)),
	vision("gpt-image-2.6-sunburst", ["data:image/webp;base64,UklGRm8="]),
	vision("gpt-image-2.6-sunburst", [img.slice(0,-2) + "a".repeat(1500000)]),
]) {
	assert.equal((await blocked).code, 400);
}
let r = await chat("gpt-6.3-astra", key, "xhigh");
assert.equal(r.code, 200);
assert.ok(r.result.includes("[DONE]"));
assert.equal(body.reasoning_effort, "xhigh");
assert.equal((await bal()).used_usd, 0.01048);
await chat("gpt-image-2.6-sunburst");
assert.equal((await bal()).used_usd, 0.04068);

// Simulate a paid image stream with no external calls. The stalled relay
// intentionally ignores abort so late results cannot make a second settlement.
{
	const model = "gpt-image-2.6-sunburst";
	const relay = env.OPENAI_RELAY.get;
	const pending = [];
	const request = () => scope.worker.fetch(
		new Request("https://test.net/api/chat", {
			method: "POST", headers: { "X-Dada-Key": key },
			body: JSON.stringify({ model, messages: [{ role: "user", content: "test image" }] }),
		}), env, { waitUntil: p => pending.push(p) },
	);
	let calls = 0, signal, expire, complete;
	const mock = fn => {
		env.OPENAI_RELAY.get = () => ({ fetch: (url, init) => {
			calls++;
			signal = init.signal;
			return fn();
		} });
	};
	const checkReleased = async () => {
		await Promise.all(pending);
		assert.equal((await bal()).used_usd, 0.04068);
		assert.ok(run("open", { key, ticket: "retry" }).remaining);
		run("finish", { key, ticket: "retry", cost: 0 });
	};
	try {
		scope.setTimeout = (fn, ms) => {
			assert.equal(ms, money.IMAGE_TIMEOUT_MS);
			expire = fn;
		};
		mock(() => new Promise(resolve => { complete = resolve; }));
		const stalled = await request();
		const conflict = await chat(model);
		assert.equal(conflict.code, 409);
		assert.match(conflict.result.error, /未提交/);
		assert.equal(calls, 1);
		const expires = db.exec("SELECT expires FROM cards WHERE id=1").toArray()[0].expires;
		assert.ok(expires - Date.now() <= money.IMAGE_TIMEOUT_MS + 15000);
		expire();
		assert.match(await stalled.text(), /image_timeout/);
		assert.ok(signal.aborted);
		complete(Response.json({ data: [{ b64_json: "UklGRm8=" }] }));
		await checkReleased();

		mock(() => new Response(new ReadableStream({ start() {} })));
		const partial = await request();
		await new Promise(resolve => setImmediate(resolve));
		expire();
		assert.match(await partial.text(), /image_timeout/);
		await checkReleased();

		mock(() => new Promise(() => {}));
		const reader = (await request()).body.getReader();
		await reader.read();
		await reader.cancel();
		assert.ok(signal.aborted);
		await checkReleased();

		mock(() => Response.json({ error: {} }, { status: 503 }));
		assert.match(await (await request()).text(), /upstream_error/);
		await checkReleased();
		mock(() => Response.json({ data: [] }));
		assert.match(await (await request()).text(), /未返回有效图片/);
		await checkReleased();
		assert.equal(calls, 5);
		// Exercise the actual /api/chat -> images/generations request, including
		// mixed punctuation and prompts restored by the editor after a retry.
		const cases = [
			["海边的日落，16：9", "1536x864"],
			["图片比例：16：9", "1536x864"],
			["闹钟显示 12:16:09", "1024x1024"],
			["蓝色的海 16 : 9", "1536x864"],
			["横图，改为 9:16", "864x1536"],
			["竖屏，十六比九", "1536x864"],
			["16:9 改成 3比4", "960x1280"],
			["４∶３", "1280x960"],
			["1920×1080", "1536x864"],
			["9x16", "864x1536"],
			["手机壁纸", "864x1536"],
			["宽屏，1:1", "1024x1024"],
			["卡通猫", "1024x1024"],
			["下午 9:16，时钟", "1024x1024"],
			["16:9\n\n【附件 \"test.txt\"】\n9:16", "1536x864"],
		];
		const sizes = [];
		env.OPENAI_RELAY.get = () => ({ fetch: (_, init) => {
			const payload = JSON.parse(init.body);
			sizes.push(payload.size);
			assert.equal(payload.n, 1);
			assert.equal(payload.prompt, cases[sizes.length-1][0]);
			return Response.json({ data: [] });
		} });
		for (const [content, size] of cases) {
			const reply = await call("chat", { model, messages: [
				{role:"user",content:"之前的 21:9"}, {role:"user",content},
			] }, key);
			assert.equal(reply.code, 200);
			assert.equal(sizes.at(-1), size, content);
			assert.ok(reply.result.includes(`"size":"${size}"`));
		}
		assert.equal(sizes.length, cases.length);
		await checkReleased();
		console.log("PASS", cases.length, "image sizes, original prompts, single request and SSE");
		console.log("PASS image timeout, body stall, cancel, invalid data, conflict, late result and zero-cost unlock");
	} finally {
		env.OPENAI_RELAY.get = relay;
		scope.setTimeout = setTimeout;
	}
}
const deepseek = "deepseek-v4.1-flash";
// A real SSE body must travel untouched on the unlimited route only.
const nativeBody = 'data: {"choices":[{"delta":{"content":"长回复"}}]}\n\ndata: [DONE]\n\n';
scope.fetch = () => new Response(nativeBody, {
	headers: { "Content-Type":"text/event-stream; charset=utf-8", "X-Private": "private" }
});
try {
	const response = await scope.worker.fetch(
		new Request("https://test.net/api/chat", {
			method: "POST", headers: { "X-Dada-Key": key },
			body: JSON.stringify({ model: deepseek, messages: [{ role:"user", content:"绘制" }] }),
		}), env, { waitUntil() {} },
	);
	assert.equal(response.headers.get("X-Dada-Stream"), "native");
	assert.equal(response.headers.get("X-Private"), null);
	assert.equal(await response.text(), nativeBody);
} finally {
	scope.fetch = respond;
}
const sheetChat = (model, text, workbooks) =>
	call("chat", { model, messages: [{ role: "user", content: text, workbooks }] }, key);
const fullTable = "【工作表 数据】\n行号\tA\tB\n1\t测量\t1\n".padEnd(95990, "1")+"\n2392\t2";
const workbook = { name: "测量.xlsx", text: fullTable };
assert.equal((await sheetChat(deepseek,"分析表格",[workbook])).code,200);
assert.ok(body.messages.at(-1).content.includes(fullTable));
assert.equal((await sheetChat(deepseek,"分析表格",[workbook,workbook])).code,400);
assert.equal((await sheetChat(deepseek,"a".repeat(16001),[workbook])).code,400);
assert.equal((await sheetChat("gpt-5.4","test",[workbook])).code,400);
assert.equal((await sheetChat(deepseek,"test",[{ name:"test.xls",text:"无效内容"}])).code,400);
const sseTest = async (chunks) => {
	scope.fetch = () => new Response(chunks.map(chunk =>
		"data: " + JSON.stringify({ choices:[chunk] }) + "\n\n").join(""));
	try { return (await chat(deepseek)).result; }
	finally { scope.fetch = respond; }
};
const finalEvent = {delta:{},finish_reason:"stop"};
const burst = await sseTest([
	{delta:{reasoning_content:"思"}}, {delta:{reasoning_content:"考"}},
	...Array.from("图形与数据✅", content => ({delta:{content}})), finalEvent,
]);
const events = burst.split("\n").filter(line => line.startsWith("data: {"))
	.map(line => JSON.parse(line.slice(6)).choices[0]);
assert.equal(events.map(e => e.delta.content).join(""), "图形与数据✅");
assert.equal(events.map(e => e.delta.reasoning_content).join(""), "思考");
assert.equal(events.at(-1).finish_reason, "stop");
assert.match(await sseTest([{delta:{content:"完整答案"}}, finalEvent]),/\[DONE\]/);
assert.match(await sseTest([{delta:{reasoning_content:"中途断开"}}, finalEvent]),/回复中断/);
assert.match(await sseTest([{delta:{content:"不完整"}}]),/回复中断/);
assert.equal((await vision(deepseek, [img])).code, 200);
assert.equal(body.model, deepseek);
assert.equal(body.messages.at(-1).content[1].image_url.url, img);
assert.equal(body.messages.at(-1).content[0].text, "photo");
assert.equal((await vision(deepseek, [img], "assistant")).code, 400);
assert.equal((await vision(deepseek, ["https://example.com"])).code, 400);
assert.equal((await vision(deepseek, Array(5).fill(img))).code, 400);
assert.equal((await bal()).used_usd, 0.04068);
assert.equal((await bal()).unlimited_deepseek, true);
assert.equal((await bal("OLD")).unlimited_deepseek, true);
assert.ok(!(await bal("")).unlimited_deepseek);
assert.equal((await chat(deepseek)).code, 200);
assert.equal((await bal("")).free_remaining, 1);
assert.equal((await chat("local")).code, 200);
assert.equal((await chat("local")).code, 429);
assert.equal((await chat(deepseek, "")).code, 429);
assert.equal((await chat(deepseek, "UNKNOWN")).code, 401);
assert.equal((await chat(deepseek, "0".repeat(32))).code, 404);
const before = [...kv.entries()];
for (let i = 0; i < 20; i++) {
	const reply = await chat(deepseek);
	assert.equal(reply.code, 200);
	assert.ok(reply.result.includes("[DONE]"));
}
assert.equal((await chat(deepseek, "OLD")).code, 200);
assert.deepEqual([...kv.entries()], before);
assert.equal((await bal()).used_usd, 0.04068);
assert.equal((await bal("OLD")).remaining_cny, 3.73);
kv.set("key:EMPTY", JSON.stringify({ budget_cny: 5, used_cny: 5 }));
assert.equal((await chat(deepseek, "EMPTY")).code, 200);
assert.equal((await chat("gpt-5.4", "EMPTY")).code, 402);
kv.set("key:EMPTY", JSON.stringify({ enabled: false, budget_cny: 5 }));
assert.equal((await chat(deepseek, "EMPTY")).code, 403);
const spent = (
	await admin("issue", { ...args, id: 2, op: crypto.randomUUID() })
).result.key;
const { remaining } = run("open", { key: spent, ticket: "zero" });
run("finish", { key: spent, ticket: "zero", cost: remaining });
assert.equal((await bal(spent)).remaining_usd, 0);
assert.equal((await chat("gpt-5.4", spent)).code, 402);
assert.equal((await chat(deepseek, spent)).code, 200);
assert.equal((await bal(spent)).used_usd, 5);
const resend = { id: 2, revision: 1, op: crypto.randomUUID(), again: true };
assert.equal((await admin("issue", resend)).result.key, spent);
assert.equal((await bal(spent)).remaining_usd, 0);
await admin("toggle", {
	id: 2,
	revision: 2,
	op: crypto.randomUUID(),
	enabled: false,
});
assert.equal((await admin("issue", resend)).result.key, undefined);
assert.equal((await chat(deepseek, spent)).code, 403);
env.XMU_MODELS = "local";
assert.equal((await bal()).unlimited_deepseek, false);
assert.equal((await chat(deepseek)).code, 400);
delete env.XMU_MODELS;
assert.equal((await chat("local", key, "low")).code, 400);
fail = true;
assert.equal((await chat("gpt-5.4")).code, 403);
fail = false;
assert.equal((await bal()).used_usd, 0.04068);
assert.ok(run("open", { key, ticket: "A" }).remaining);
assert.equal((await chat("gpt-5.4")).code, 409);
run("finish", { key, ticket: "A", cost: 0 });
let plus = { id: 1, revision: 1, op: crypto.randomUUID(), cents: 200 };
for (let i = 0; i < 2; i++)
	assert.equal((await admin("topup", plus)).code, 200);
assert.equal((await bal()).budget_usd, 7);
await admin("toggle", {
	id: 1,
	revision: 2,
	op: crypto.randomUUID(),
	enabled: false,
});
assert.equal((await chat("gpt-5.4")).code, 403);
assert.equal((await chat("local")).code, 403);
assert.equal((await chat(deepseek)).code, 403);
assert.equal((await bal()).unlimited_deepseek, false);
assert.equal((await bal("OLD")).remaining_cny, 3.73);
assert.equal((await chat("local", "OLD")).code, 200);
assert.ok((await bal("OLD")).remaining_cny < 3.73);
assert.equal(money.costNano("gpt-5.4", 300000, 1000, 0), 1522500000);
console.log(
	"PASS auth, batch, stock, replay, issue collision, cached input, images, effort, GLM cap, unlimited keyed DeepSeek, zero balances, failures, concurrent calls, topup, disable, CNY and long context",
);

const testPic = await call(
	"chat",
	{
		model: "gpt-5.4",
		messages: [{ role: "user", content: "example", pictures: [img] }],
	},
	"OLD",
);
assert.equal(testPic.code, 200);
assert.equal(body.messages.at(-1).content[1].image_url.url, img);
assert.equal(body.messages.at(-1).content[0].text, "example");
assert.equal(body.messages.at(-1).pictures, undefined);
console.log("vision OK");

// Run the actual relay with an in-memory fetch, never a live image request.
{
	const model = "gpt-image-2.6-sunburst";
	const webp = "data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA";
	const relay = env.OPENAI_RELAY.get;
	const Relay = vm.runInNewContext("OpenAIRelayDO", scope);
	const instance = new Relay();
	instance.env = env;
	const calls = [];
	const edit = (last, previous = []) => call("chat", {
		model, messages: [...previous, { role:"user", content:"走进森林", ...last }],
	}, "OLD");
	try {
		env.OPENAI_RELAY.get = () => ({fetch:(url, init) => instance.fetch(new Request(url, init))});
		scope.fetch = (url, init) => {
			calls.push({url, payload: JSON.parse(init.body)});
			return respond(url, init);
		};
		const before = (await bal("OLD")).used_cny;
		assert.equal((await edit({pictures:[img], content:"  "})).code, 400);
		assert.equal((await edit({}, [{role:"user",content:"旧图",pictures:[img]}])).code, 400);
		assert.equal(calls.length, 0);
		const first = await edit({pictures:[webp,img],referenceAspect:16/9});
		assert.match(first.result, /\[DONE\]/);
		assert.equal(calls[0].url, env.UPSTREAM_BASE_URL + "/images/edits");
		const {payload} = calls[0];
		assert.deepEqual(payload.images, [{image_url:webp},{image_url:img}]);
		assert.equal(payload.size, "1536x864");
		assert.equal(payload.store, false);
		assert.equal(payload.model, model);
		assert.match(payload.prompt, /走进森林$/);
		assert.ok((await bal("OLD")).used_cny > before);
		await edit({pictures:[img],referenceAspect:16/9,content:"改成竖屏 9:16"});
		assert.equal(calls[1].payload.size,"864x1536");
		await edit({referenceAspect:16/9});
		assert.equal(calls[2].url, env.UPSTREAM_BASE_URL + "/images/generations");
		assert.equal(calls[2].payload.size, "1024x1024");
		assert.equal(calls[2].payload.images,undefined);
		const spent = (await bal("OLD")).used_cny;
		fail = true;
		const failed = await edit({pictures:[img]});
		assert.ok(!failed.result.includes("[DONE]"));
		assert.equal(calls.length,4);
		assert.equal((await bal("OLD")).used_cny,spent);
		console.log("PASS edit relay, reference order, aspect, validation, billing and no fallback");
	} finally {
		fail = false;
		scope.fetch = respond;
		env.OPENAI_RELAY.get = relay;
	}
}
