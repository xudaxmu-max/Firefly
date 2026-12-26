/**
 * 哒哒（/dada/）零服务器 Cloudflare Workers 后端代理
 *
 * 功能：
 * 1. 隐藏真实上游 API Key（UPSTREAM_API_KEY）与管理员密钥（ADMIN_SECRET）
 * 2. CORS & Origin 白名单校验
 * 3. 内存级单分钟防连刷限流（零 KV 写入消耗，保护免费版每日 1000 次写入额度）
 * 4. 额度与计费：
 *    - 公益免费模式：按 IP + 北京时间日期（UTC+8）限制每日对话次数
 *    - 有效密钥使用校内 DeepSeek 不计每日次数、不扣余额；其他模型沿用各币种规则
 * 5. 管理接口 /api/admin/keys：支持批量生成、查询、充值、启用/禁用密钥
 */

import { DurableObject } from "cloudflare:workers";
import { resolveImageSize } from "../src/components/dada/imageSize.ts";
import { wallet, setupWallet, prices, costNano, IMAGE_TIMEOUT_MS } from "./usd-wallet.js";

export class DollarWallet extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		setupWallet(ctx.storage.sql);
	}
	run(action, data) {
		return this.ctx.storage.transactionSync(() =>
			wallet(this.ctx.storage.sql, action, data),
		);
	}
}
function ledger(env) {
	return env.DOLLARS.get(env.DOLLARS.idFromName("dada-usd-v1"));
}

function isDollar(key) {
	return /^[0-9A-F]{32}$/.test(key);
}

async function handleDollars(request, env) {
	// Local client only. Never accept browser requests or the public key header.
	if (request.method !== "POST" || request.headers.has("Origin"))
		return jsonResponse({ error: "请求不受支持。" }, 403);
	if (!checkRateLimit("usd:" + getClientIp(request), 80).ok)
		return jsonResponse({ error: "请稍后再试。" }, 429);
	const auth = request.headers.get("Authorization") || "";
	if (
		!env.LOCAL_USD_SECRET ||
		!auth.startsWith("Bearer ") ||
		!constantTimeEqual(auth.slice(7), env.LOCAL_USD_SECRET)
	) {
		return jsonResponse({ error: "管理凭据无效。" }, 401);
	}
	try {
		const { action, ...data } = await request.json();
		if (
			!["list", "create", "issue", "toggle", "topup", "note"].includes(action)
		)
			return jsonResponse({ error: "操作无效。" }, 400);
		const result = await ledger(env).run(action, data);
		return jsonResponse(result, result.status || 200);
	} catch {
		return jsonResponse({ error: "管理操作失败，请先刷新核对。" }, 500);
	}
}

const DEFAULT_ALLOWED_ORIGINS = new Set([
	"https://blog.87651818.xyz",
	"https://nailong.top",
	"https://xudaxmu-max.github.io",
]);

const DEFAULT_SYSTEM_PROMPT =
	"你是「哒哒」，一个简洁、友好、聪明的 AI 助手，运行在个人博客中。请用清晰的中文回答用户问题，必要时使用 Markdown、代码块或 LaTeX 公式。";

// 内置各开放模型每百万 token 单价（单位：人民币元），可通过 env.MODEL_PRICES_JSON 覆盖
const DEFAULT_MODEL_PRICES_CNY = {
	"gpt-5.4-nano": { input: 0.75, output: 3.0 },
	"gpt-5.4-mini": { input: 2.2, output: 8.8 },
	"gpt-5.4": { input: 14.5, output: 58.0 },
	"gpt-5.5": { input: 18.0, output: 72.0 },
	"gpt-6.2-sol": { input: 22.0, output: 88.0 },
	"gpt-6.3-astra": { input: 22.0, output: 88.0 },
	"gpt-image-2.6-sunburst": { input: 36.0, output: 290.0 },
	"gpt-image-2.6-flare": { input: 18.0, output: 145.0 },
	"gpt-image-2": { input: 36.0, output: 290.0 },
	"deepseek-v4.1-flash": { input: 2.0, output: 8.0 },
	local: { input: 1.0, output: 4.0 },
	"deepseek-chat": { input: 2.0, output: 8.0 },
	"deepseek-reasoner": { input: 4.0, output: 16.0 },
	"gpt-4o-mini": { input: 1.1, output: 4.4 },
	"gpt-4o": { input: 18.0, output: 72.0 },
	"gpt-4.1-mini": { input: 2.9, output: 11.6 },
	"gpt-4.1": { input: 14.5, output: 58.0 },
	"qwen-turbo": { input: 0.3, output: 0.6 },
	"qwen-plus": { input: 0.8, output: 2.0 },
	"qwen-max": { input: 2.4, output: 9.6 },
	"glm-4-flash": { input: 0.1, output: 0.1 },
	"claude-3-5-haiku-latest": { input: 5.8, output: 29.0 },
	"claude-3-7-sonnet-latest": { input: 21.8, output: 109.0 },
	"gemini-2.5-flash": { input: 1.1, output: 4.4 },
	"gemini-2.5-pro": { input: 9.1, output: 72.5 },
	default: { input: 4.0, output: 12.0 },
};

const KEY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const FREE_KEY_TTL_SECONDS = 172800; // 48 小时自动过期
const RATE_WINDOW_MS = 60_000;
const MAX_RATE_BUCKETS = 4096;

// Isolate 级内存滑动窗口（严禁把分钟级限流写入 KV）
const rateBuckets = new Map();

// 两个上游独立持有密钥。拒绝动态目标、跨服务转发和 HTTP 重定向。
const OPENAI_BASE = "https://api.openai.com/v1";
const XMU_BASE = "https://dada-xmu.87651818.xyz/v1";
const CAMPUS_DEEPSEEK = "deepseek-v4.1-flash";
function isCampusModel(env, model) {
	return String(env.XMU_MODELS || `${CAMPUS_DEEPSEEK},local`)
		.split(",")
		.some((id) => id.trim() === model);
}

const CHAT_PATH = "/chat/completions";
const IMAGE_PATH = "/images/generations";
const EDIT_PATH = "/images/edits";
const upstreamPaths = new Set([CHAT_PATH, IMAGE_PATH, EDIT_PATH]);

async function postJson(url, key, body, signal) {
	const response = await fetch(url, {
		method: "POST",
		signal,
		redirect: "manual",
		headers: {
			"Content-Type": "application/json",
			Authorization: `Bearer ${key}`,
		},
		body,
	});
	if (response.status >= 300 && response.status < 400) {
		await response.body?.cancel();
		return new Response(null, { status: 502 });
	}
	return response;
}

async function fetchUpstreamJson(path, payload, env, isXmuRoute = false, signal) {
	const body = JSON.stringify(payload);
	if (isXmuRoute) {
		if (
			env.XMU_BASE_URL !== XMU_BASE ||
			path !== CHAT_PATH ||
			!env.XMU_API_KEY
		) {
			throw new Error("Invalid campus configuration");
		}
		return postJson(XMU_BASE + CHAT_PATH, env.XMU_API_KEY, body);
	}
	if (
		env.UPSTREAM_BASE_URL !== OPENAI_BASE ||
		!env.OPENAI_RELAY ||
		!upstreamPaths.has(path)
	) {
		throw new Error("Invalid OpenAI configuration");
	}
	const shard = Math.floor(Math.random() * 8);
	// 新协议不再接收密钥或目标地址。与仍在处理旧请求的 V1 实例隔离。
	const id = env.OPENAI_RELAY.idFromName(`openai-v2-${shard}`);
	const stub = env.OPENAI_RELAY.get(id);
	// 内部调用只传业务数据。中继异常时不重复提交可能已经计费的请求。
	return stub.fetch("https://openai-relay.internal" + path, {
		method: "POST",
		signal,
		headers: { "Content-Type": "application/json" },
		body,
	});
}

export class OpenAIRelayDO extends DurableObject {
	async fetch(request) {
		const { pathname, origin, search } = new URL(request.url);
		if (
			request.method !== "POST" ||
			origin !== "https://openai-relay.internal" ||
			search ||
			!upstreamPaths.has(pathname)
		) {
			return new Response(null, { status: 400 });
		}
		if (
			!this.env.UPSTREAM_API_KEY ||
			this.env.UPSTREAM_BASE_URL !== OPENAI_BASE
		) {
			return new Response(null, { status: 503 });
		}
		const upstream = await postJson(
			OPENAI_BASE + pathname,
			this.env.UPSTREAM_API_KEY,
			await request.text(),
			pathname !== CHAT_PATH ? request.signal : undefined,
		);
		const headers = new Headers();
		const ct = upstream.headers.get("Content-Type");
		if (ct) headers.set("Content-Type", ct);
		const ray = upstream.headers.get("cf-ray");
		if (ray) headers.set("X-Upstream-Cf-Ray", ray);
		return new Response(upstream.body, { status: upstream.status, headers });
	}
}

// 只向客户端提供可识别的错误类型，不回显上游原文、URL、口令或异常栈。
function safeFailure(status, raw) {
	const code = raw?.code ?? raw?.type;
	const message = typeof raw === "string" ? raw : raw?.message;
	if (
		code === "unsupported_country_region_territory" ||
		/country,\s*region,?\s*or territory not supported/i.test(message ?? "")
	) {
		return {
			code: "unsupported_region",
			message: "模型服务暂不支持当前地区，无法完成请求。",
		};
	}
	if (code === "content_policy_violation") {
		return { code, message: "模型未接受这次请求，请调整描述。" };
	}
	if (status === 401)
		return { code: "upstream_auth", message: "上游服务鉴权失败，请联系站长。" };
	if (status === 429)
		return {
			code: "upstream_limit",
			message: "上游额度不足或请求过多，请稍后再试。",
		};
	return {
		code: "upstream_error",
		message: `上游服务返回异常（HTTP ${status}）。`,
	};
}

async function readFailure(response) {
	let error;
	try {
		error = (await response.json())?.error;
	} catch {
		// 非 JSON 错误页不对外透传。
	}
	return safeFailure(response.status, error);
}

function roundCny(val) {
	return Math.round(val * 1_000_000) / 1_000_000;
}

function getClientIp(request) {
	const cfIp = request.headers.get("CF-Connecting-IP");
	if (cfIp && cfIp.trim()) return cfIp.trim();
	const xff = request.headers.get("X-Forwarded-For");
	if (xff && xff.trim()) return xff.split(",")[0].trim();
	return "unknown";
}

function getBeijingDateString(date = new Date()) {
	const utcMs = date.getTime() + date.getTimezoneOffset() * 60_000;
	const beijing = new Date(utcMs + 8 * 3_600_000);
	const y = beijing.getUTCFullYear();
	const m = String(beijing.getUTCMonth() + 1).padStart(2, "0");
	const d = String(beijing.getUTCDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

function checkRateLimit(bucketKey, maxPerMin) {
	const now = Date.now();
	const cutoff = now - RATE_WINDOW_MS;
	const limit = Math.max(1, Number(maxPerMin) || 10);

	if (rateBuckets.size > MAX_RATE_BUCKETS) {
		for (const [k, list] of rateBuckets) {
			const recent = list.filter((ts) => ts > cutoff);
			if (recent.length === 0) rateBuckets.delete(k);
			else rateBuckets.set(k, recent);
		}
	}

	const existing = rateBuckets.get(bucketKey) || [];
	const recent = existing.filter((ts) => ts > cutoff);
	if (recent.length >= limit) {
		rateBuckets.set(bucketKey, recent);
		const retryAfter = Math.max(
			1,
			Math.ceil((recent[0] + RATE_WINDOW_MS - now) / 1000),
		);
		return { ok: false, retryAfter };
	}
	recent.push(now);
	rateBuckets.set(bucketKey, recent);
	return { ok: true, retryAfter: 0 };
}

function parseIntEnv(val, fallback, min = 1, max = 1_000_000) {
	const n = Number.parseInt(String(val ?? ""), 10);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(min, Math.min(max, n));
}

function isOriginAllowed(origin, env) {
	if (!origin) return false;
	let parsed;
	try {
		parsed = new URL(origin);
	} catch {
		return false;
	}
	const normalized = parsed.origin;
	if (DEFAULT_ALLOWED_ORIGINS.has(normalized)) return true;

	// 放行本地调试地址
	if (
		(parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") &&
		(parsed.protocol === "http:" || parsed.protocol === "https:")
	) {
		return true;
	}

	// 支持通过环境变量追加允许的域名（逗号分隔）
	const extras = String(env.EXTRA_ALLOWED_ORIGINS || "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	for (const item of extras) {
		try {
			if (new URL(item).origin === normalized) return true;
		} catch {
			// ignore invalid entry
		}
	}
	return false;
}

function buildCorsHeaders(origin, allowed) {
	const headers = {
		Vary: "Origin",
		"Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type, Authorization, X-Dada-Key",
		"Access-Control-Max-Age": "86400",
	};
	if (origin && allowed) {
		headers["Access-Control-Allow-Origin"] = origin;
	}
	return headers;
}

function jsonResponse(body, status, corsHeaders) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
			...corsHeaders,
		},
	});
}

// Advertise and validate against the same per-model Chat Completions options.
function reasoningEfforts(id) {
	if (id === "gpt-6.3-astra") return ["low", "medium", "high", "xhigh", "max"];
	if (id === "gpt-6.2-sol") return ["low", "medium", "high", "xhigh"];
	if (["gpt-5.4", "gpt-5.4-mini", "gpt-5.4-nano", "gpt-5.5"].includes(id)) {
		return ["none", "low", "medium", "high", "xhigh"];
	}
	return [];
}

function parseAllowedModels(env) {
	const raw = String(
		env.ALLOWED_MODELS ||
			"deepseek-v4.1-flash:DeepSeek V4.1 Flash (厦大),local:GLM (厦大),gpt-5.4-mini:GPT-5.4 mini,gpt-5.4-nano:GPT-5.4 nano,gpt-5.4:GPT-5.4,gpt-5.5:GPT-5.5,gpt-6.2-sol:GPT-6.2 Sol,gpt-6.3-astra:GPT-6.3 Astra,gpt-image-2.6-sunburst:GPT-Image 2.6 (生图),gpt-4.1-mini:GPT-4.1 mini",
	);
	const models = [];
	const seen = new Set();
	for (const part of raw.split(",")) {
		const trimmed = part.trim();
		if (!trimmed) continue;
		const colonIdx = trimmed.indexOf(":");
		const id = (colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed).trim();
		const label = (
			colonIdx >= 0 ? trimmed.slice(colonIdx + 1) : trimmed
		).trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		models.push({
			id,
			label: label || id,
			reasoning_efforts: reasoningEfforts(id),
		});
	}
	if (models.length === 0) {
		models.push({ id: "deepseek-chat", label: "DeepSeek V3" });
	}
	const defaultCandidate = String(env.DEFAULT_MODEL || "").trim();
	const defaultModel = seen.has(defaultCandidate)
		? defaultCandidate
		: models[0].id;
	return { models, defaultModel, modelSet: new Set(models.map((m) => m.id)) };
}

function getModelPrice(model, env) {
	let overrides = {};
	if (env.MODEL_PRICES_JSON) {
		try {
			const parsed = JSON.parse(env.MODEL_PRICES_JSON);
			if (parsed && typeof parsed === "object") overrides = parsed;
		} catch {
			// ignore malformed override JSON
		}
	}
	const merged = { ...DEFAULT_MODEL_PRICES_CNY, ...overrides };
	const hit =
		merged[model] || merged.default || DEFAULT_MODEL_PRICES_CNY.default;
	const input =
		typeof hit.input === "number" && Number.isFinite(hit.input)
			? hit.input
			: typeof hit.input_per_1m_cny === "number"
				? hit.input_per_1m_cny
				: 4.0;
	const output =
		typeof hit.output === "number" && Number.isFinite(hit.output)
			? hit.output
			: typeof hit.output_per_1m_cny === "number"
				? hit.output_per_1m_cny
				: 12.0;
	return { input: Math.max(0, input), output: Math.max(0, output) };
}

function estimateTokensFromText(text) {
	if (!text) return 0;
	let cjkCount = 0;
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) > 0x2e80) cjkCount++;
	}
	const otherCount = text.length - cjkCount;
	return Math.max(1, Math.ceil(cjkCount * 0.75 + otherCount * 0.32));
}

function calculateCostCny(promptTokens, completionTokens, model, env) {
	const price = getModelPrice(model, env);
	const cost =
		(Math.max(0, promptTokens) / 1_000_000) * price.input +
		(Math.max(0, completionTokens) / 1_000_000) * price.output;
	return roundCny(cost);
}

function normalizeAccessKey(raw) {
	return String(raw || "")
		.trim()
		.toUpperCase();
}

function generateAccessKey() {
	const bytes = new Uint8Array(8);
	crypto.getRandomValues(bytes);
	let part1 = "";
	let part2 = "";
	for (let i = 0; i < 4; i++) {
		part1 += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
		part2 += KEY_ALPHABET[bytes[i + 4] % KEY_ALPHABET.length];
	}
	return `DADA-${part1}-${part2}`;
}

function constantTimeEqual(a, b) {
	const enc = new TextEncoder();
	const ba = enc.encode(String(a || ""));
	const bb = enc.encode(String(b || ""));
	if (ba.length !== bb.length || ba.length === 0) return false;
	let diff = 0;
	for (let i = 0; i < ba.length; i++) {
		diff |= ba[i] ^ bb[i];
	}
	return diff === 0;
}

function sanitizeKeyRecord(raw) {
	if (!raw || typeof raw !== "object") return null;
	const budget = Number(raw.budget_cny);
	const used = Number(raw.used_cny);
	return {
		budget_cny: Number.isFinite(budget) ? roundCny(budget) : 0,
		used_cny: Number.isFinite(used) ? roundCny(used) : 0,
		enabled: raw.enabled !== false,
		note: typeof raw.note === "string" ? raw.note : "",
		created_at:
			typeof raw.created_at === "string"
				? raw.created_at
				: new Date().toISOString(),
		updated_at:
			typeof raw.updated_at === "string"
				? raw.updated_at
				: new Date().toISOString(),
	};
}

async function readKeyRecord(kv, key) {
	if (!kv || !key) return null;
	const raw = await kv.get(`key:${key}`, "json");
	return sanitizeKeyRecord(raw);
}

async function handleBalance(request, env, corsHeaders) {
	const ip = getClientIp(request);
	const rate = checkRateLimit(`bal:${ip}`, 40);
	if (!rate.ok) {
		return jsonResponse(
			{ ok: false, error: `查询过于频繁，请 ${rate.retryAfter} 秒后再试。` },
			429,
			corsHeaders,
		);
	}

	const { models, defaultModel, modelSet } = parseAllowedModels(env);
	const hasCampusDeepSeek =
		modelSet.has(CAMPUS_DEEPSEEK) && isCampusModel(env, CAMPUS_DEEPSEEK);
	const rawKey = request.headers.get("X-Dada-Key");
	const accessKey = normalizeAccessKey(rawKey);

	if (!env.DADA_KV) {
		return jsonResponse(
			{
				ok: false,
				error: "后端尚未绑定 KV 命名空间 DADA_KV，请检查 Cloudflare 配置。",
				models,
				default_model: defaultModel,
			},
			500,
			corsHeaders,
		);
	}

	if (isDollar(accessKey)) {
		const r = await ledger(env).run("balance", { key: accessKey });
		const valid = !r.error && r.enabled;
		return jsonResponse(
			{
				...r,
				ok: valid,
				valid,
				mode: "key",
				unlimited_deepseek: valid && hasCampusDeepSeek,
				models,
				default_model: defaultModel,
				error: valid ? undefined : r.error || "该密钥已停用。",
			},
			valid ? 200 : r.status || 403,
			corsHeaders,
		);
	}
	if (accessKey) {
		const record = await readKeyRecord(env.DADA_KV, accessKey);
		if (!record) {
			return jsonResponse(
				{
					ok: false,
					mode: "key",
					valid: false,
					error: "密钥不存在或输入有误，请核对后重试。",
					models,
					default_model: defaultModel,
				},
				404,
				corsHeaders,
			);
		}
		const remaining = roundCny(
			Math.max(0, record.budget_cny - record.used_cny),
		);
		if (!record.enabled) {
			return jsonResponse(
				{
					ok: false,
					mode: "key",
					valid: false,
					enabled: false,
					budget_cny: record.budget_cny,
					used_cny: record.used_cny,
					remaining_cny: remaining,
					error: "该密钥已被禁用，请联系站长。",
					models,
					default_model: defaultModel,
				},
				403,
				corsHeaders,
			);
		}
		return jsonResponse(
			{
				ok: true,
				mode: "key",
				valid: true,
				enabled: true,
				unlimited_deepseek: hasCampusDeepSeek,
				budget_cny: record.budget_cny,
				used_cny: record.used_cny,
				remaining_cny: remaining,
				note: record.note,
				models,
				default_model: defaultModel,
			},
			200,
			corsHeaders,
		);
	}

	// 公益免费模式
	const freeLimit = parseIntEnv(env.FREE_DAILY_LIMIT, 15, 0, 10_000);
	const today = getBeijingDateString();
	const freeKey = `free:${today}:${ip}`;
	const usedRaw = await env.DADA_KV.get(freeKey);
	const freeUsed = Math.max(0, Number.parseInt(usedRaw || "0", 10) || 0);
	const freeRemaining = Math.max(0, freeLimit - freeUsed);

	return jsonResponse(
		{
			ok: true,
			mode: "free",
			valid: true,
			date: today,
			free_limit: freeLimit,
			free_used: freeUsed,
			free_remaining: freeRemaining,
			models,
			default_model: defaultModel,
		},
		200,
		corsHeaders,
	);
}

async function settleFreeUsage(kv, freeKey, currentUsedHint) {
	try {
		const latestRaw = await kv.get(freeKey);
		const latest = Math.max(
			currentUsedHint,
			Number.parseInt(latestRaw || "0", 10) || 0,
		);
		await kv.put(freeKey, String(latest + 1), {
			expirationTtl: FREE_KEY_TTL_SECONDS,
		});
	} catch {
		// 忽略异步记账异常，避免影响已返回响应
	}
}

async function settleKeyUsage(kv, accessKey, costCny) {
	if (!costCny || costCny <= 0) return;
	try {
		const latest = await readKeyRecord(kv, accessKey);
		if (!latest) return;
		const nextRecord = {
			...latest,
			used_cny: roundCny(latest.used_cny + costCny),
			updated_at: new Date().toISOString(),
		};
		await kv.put(`key:${accessKey}`, JSON.stringify(nextRecord));
	} catch {
		// ignore async settle failure
	}
}

async function handleChat(request, env, ctx, corsHeaders) {
	if (!env.DADA_KV) {
		return jsonResponse(
			{ error: "后端尚未绑定 KV 命名空间 DADA_KV。" },
			500,
			corsHeaders,
		);
	}

	const ip = getClientIp(request);
	const rateLimitPerMin = parseIntEnv(env.RATE_LIMIT_PER_MIN, 10, 1, 300);
	const rate = checkRateLimit(`chat:${ip}`, rateLimitPerMin);
	if (!rate.ok) {
		return jsonResponse(
			{ error: `请求过于频繁，请 ${rate.retryAfter} 秒后再试。` },
			429,
			corsHeaders,
		);
	}

	let body;
	try {
		body = await request.json();
	} catch {
		return jsonResponse({ error: "请求体不是有效的 JSON。" }, 400, corsHeaders);
	}

	const { defaultModel, modelSet } = parseAllowedModels(env);
	const requestedModel = String(body?.model || defaultModel).trim();
	if (!modelSet.has(requestedModel)) {
		return jsonResponse(
			{ error: `不支持的模型：${requestedModel}` },
			400,
			corsHeaders,
		);
	}

	const isXmuRoute = isCampusModel(env, requestedModel);
	const isCampusDeepSeek = isXmuRoute && requestedModel === CAMPUS_DEEPSEEK;
	const isImage = /^gpt-image-/i.test(requestedModel);
	const effort = body?.reasoning_effort;
	if (
		effort !== undefined &&
		(isXmuRoute || !reasoningEfforts(requestedModel).includes(effort))
	) {
		return jsonResponse(
			{ error: "当前模型不支持该思考强度，请恢复默认设置。" },
			400,
			corsHeaders,
		);
	}
	const configured = isXmuRoute
		? env.XMU_API_KEY &&
			env.XMU_BASE_URL === XMU_BASE &&
			!/^gpt-/i.test(requestedModel)
		: env.UPSTREAM_API_KEY &&
			env.UPSTREAM_BASE_URL === OPENAI_BASE &&
			env.OPENAI_RELAY;
	if (!configured) {
		return jsonResponse(
			{ error: "模型服务配置异常，请联系站长。" },
			503,
			corsHeaders,
		);
	}

	const maxMessages = parseIntEnv(env.MAX_MESSAGES, 20, 1, 100);
	const maxInputChars = parseIntEnv(env.MAX_INPUT_CHARS, 16000, 100, 200_000);

	if (!Array.isArray(body?.messages) || body.messages.length === 0) {
		return jsonResponse({ error: "对话消息不能为空。" }, 400, corsHeaders);
	}

	// 只接受 user / assistant 角色，防止伪造 system 覆盖站长提示词
	const cleanedMessages = [];
	let pictureCount = 0;
	for (const msg of body.messages) {
		if (!msg || typeof msg !== "object") continue;
		const role =
			msg.role === "assistant"
				? "assistant"
				: msg.role === "user"
					? "user"
					: null;
		if (!role) continue;
		const content = typeof msg.content === "string" ? msg.content : "";
		if (isImage && msg.pictures !== undefined &&
			(msg !== body.messages.at(-1) || !content.trim())) {
			return jsonResponse({ error: "请在最后一条消息中同时发送参考图和修改要求。" }, 400, corsHeaders);
		}
		if (!content.trim()) continue;
		const pictures = msg.pictures;
		if (pictures !== undefined) {
			if (
				role !== "user" ||
				(!isCampusDeepSeek && (isXmuRoute || !/^gpt-/.test(requestedModel))) ||
				!Array.isArray(pictures) ||
				pictures.length + pictureCount > 4 ||
				pictures.some(
					(url) =>
						typeof url !== "string" ||
						url.length > 1500000 ||
						(!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(url) &&
							!(isImage && /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]{6}XRUJQVlA4[A-Za-z0-9+/]+={0,2}$/.test(url))),
				)
			) {
				return jsonResponse(
					{ error: isImage ? "请重新选择参考图，每次最多 4 张。" : "请选择 DeepSeek 或 GPT 模型，每次最多附 4 张有效图片。" },
					400,
					corsHeaders,
				);
			}
			pictureCount += pictures.length;
		}
		cleanedMessages.push({ role, content, pictures });
	}
	if (cleanedMessages.length === 0) {
		return jsonResponse(
			{ error: "未检测到有效的对话内容。" },
			400,
			corsHeaders,
		);
	}

	// 裁剪为最近 maxMessages 条，并校验总输入字符上限
	const trimmedMessages = cleanedMessages.slice(-maxMessages);
	const totalInputChars = trimmedMessages.reduce(
		(sum, m) => sum + m.content.length,
		0,
	);
	if (totalInputChars > maxInputChars) {
		return jsonResponse(
			{
				error: `当前上下文过长（${totalInputChars} 字），已超出单次上限 ${maxInputChars} 字，请新建对话或精简内容后重试。`,
			},
			400,
			corsHeaders,
		);
	}

	// Only the latest campus DeepSeek turn can carry an additional workbook.
	// Ordinary prompts, history, paid routes and image limits stay unchanged.
	const sheets = body.messages.at(-1)?.workbooks;
	if (sheets !== undefined) {
		const last = trimmedMessages.at(-1);
		if (!isCampusDeepSeek || last.role !== "user" || body.messages.at(-1).role !== "user" ||
			last.content !== body.messages.at(-1).content ||
			!Array.isArray(sheets) || !sheets.length || sheets.length + pictureCount > 4 ||
			sheets.some((item) => typeof item?.name !== "string" || item.name.length > 120 ||
				!/[.]xlsx?$/i.test(item.name) || typeof item.text !== "string" ||
				!item.text.startsWith("【工作表 "))) {
			return jsonResponse({ error: "工作簿格式不正确，请重新添加附件。" }, 400, corsHeaders);
		}
		if (sheets.reduce((n, item) => n + item.text.length, 0) > 96000) {
			return jsonResponse({ error: "Excel 内容合计超过 96000 字符，请选择部分行发送。" }, 400, corsHeaders);
		}
		for (const { name, text } of sheets) {
			last.content += `\n\n【附件 ${JSON.stringify(name)}】\n${text}\n【附件结束】`;
		}
	}

	let systemPrompt = String(
		env.SYSTEM_PROMPT || DEFAULT_SYSTEM_PROMPT,
	).trim();
	const requestText = trimmedMessages.at(-1).content.split("【附件 ", 1)[0];
	if (/绘制|画|作图|图表|生成|导出|下载|文件|网页|表格|excel|xlsx|csv|ppt|pdf|docx|html|plot|download/i.test(requestText)) {
		systemPrompt += "\n若用户要求制作可下载文件或绘图，请用一个完整的 python 代码块在浏览器 Pyodide 中生成，保存到当前目录或 /mnt/data，使用标准库、matplotlib 或 openpyxl 等可用包，绘图时调用 plt.show()。制作网页用一个自包含的 html 代码块，内联样式和脚本，不能联网。页面会自动展示实际产出的文件，请勿编造下载链接。";
	}
	const upstreamMessages = systemPrompt
		? [{ role: "system", content: systemPrompt }, ...trimmedMessages]
		: trimmedMessages;

	const inputCharsWithSystem = upstreamMessages.reduce(
		(sum, m) => sum + m.content.length,
		0,
	);

	// === 双轨鉴权与额度预检 ===
	const accessKey = normalizeAccessKey(request.headers.get("X-Dada-Key"));
	let billingMode = "free";
	let freeKvKey = "";
	let freeUsedHint = 0;

	let ticket;
	let allowance;
	if (isDollar(accessKey)) {
		if (!isXmuRoute && !Object.hasOwn(prices, requestedModel))
			return jsonResponse(
				{ error: "此模型尚未设置美元费率。" },
				400,
				corsHeaders,
			);
		const nonce = crypto.randomUUID();
		const check = await ledger(env).run(isXmuRoute ? "balance" : "open", {
			key: accessKey,
			ticket: nonce,
			image: isImage,
		});
		if (
			check.error ||
			check.enabled === false ||
			(isXmuRoute && !check.enabled)
		)
			return jsonResponse(
				{ error: check.error || "密钥已停用。" },
				check.status || 403,
				corsHeaders,
			);
		if (isCampusDeepSeek) {
			billingMode = "unlimited";
		} else if (!isXmuRoute) {
			ticket = nonce;
			allowance = check.remaining;
			billingMode = "usd";
		}
	} else if (accessKey) {
		const record = await readKeyRecord(env.DADA_KV, accessKey);
		if (!record) {
			return jsonResponse(
				{ error: "专属密钥不存在或已失效，请检查输入是否正确。" },
				401,
				corsHeaders,
			);
		}
		if (!record.enabled) {
			return jsonResponse(
				{ error: "该密钥已被停用，请联系站长处理。" },
				403,
				corsHeaders,
			);
		}
		billingMode = isCampusDeepSeek ? "unlimited" : "key";
		if (billingMode === "key" && record.budget_cny <= record.used_cny) {
			return jsonResponse(
				{
					error:
						"当前密钥余额已用完（¥0.00），请联系站长充值或清除密钥切回免费模式。",
				},
				402,
				corsHeaders,
			);
		}
	}
	if (billingMode === "free") {
		const freeLimit = parseIntEnv(env.FREE_DAILY_LIMIT, 15, 0, 10_000);
		const today = getBeijingDateString();
		freeKvKey = `free:${today}:${ip}`;
		const usedRaw = await env.DADA_KV.get(freeKvKey);
		freeUsedHint = Math.max(0, Number.parseInt(usedRaw || "0", 10) || 0);
		if (freeUsedHint >= freeLimit) {
			return jsonResponse(
				{
					error: `今日免费次数（${freeLimit} 次）已用完，将在北京时间 00:00 重置。${isCampusDeepSeek ? "启用有效密钥后，校内 DeepSeek 不限次。" : ""}`,
				},
				429,
				corsHeaders,
			);
		}
	}

	let settlement;
	const finish = (cost = 0, estimate = false) => {
		if (!ticket) return Promise.resolve();
		settlement ??= ledger(env)
			.run("finish", { key: accessKey, ticket, cost, estimate })
			.then((result) => {
				if (result.error) throw new Error("Wallet unavailable");
			});
		return settlement;
	};
	if (!ticket) return generate();
	try {
		const res = await generate();
		if (!res.ok) await finish();
		return res;
	} catch {
		await finish();
		return jsonResponse(
			{ error: "请求未完成，请稍后重试。" },
			503,
			corsHeaders,
		);
	}

	async function generate() {
		// Only the current turn opts into editing. Never replay historical images.
		if (isImage) {
			const lastUserMsg = [...trimmedMessages]
				.reverse()
				.find((m) => m.role === "user");
			const imagePrompt = (lastUserMsg?.content || "").trim().slice(0, 4000);
			const refs = lastUserMsg?.pictures ?? [];
			const { size } = resolveImageSize(imagePrompt, refs.length ? body.messages.at(-1).referenceAspect : undefined);
			const prompt = refs.length
				? "以所附参考图为准，除非用户另有要求，保留主体身份、面部特征、发型和画风，仅按以下要求调整。\n" + imagePrompt
				: imagePrompt;
			const referenceTokens = refs.length * 3500;
			if (!imagePrompt) {
				return jsonResponse(
					{ error: "请输入图片描述提示词。" },
					400,
					corsHeaders,
				);
			}
			if (
				ticket &&
				allowance <
					costNano(
						requestedModel,
						new TextEncoder().encode(prompt).length + referenceTokens,
						1500,
					)
			) {
				return jsonResponse(
					{ error: "余额不足以生成图片，请充值后再试。" },
					402,
					corsHeaders,
				);
			}
			const encoder = new TextEncoder();
			const sseHeaders = {
				"Content-Type": "text/event-stream; charset=utf-8",
				"Cache-Control": "no-cache, no-transform",
				Connection: "keep-alive",
				"X-Accel-Buffering": "no",
				...corsHeaders,
			};

			const upstream = new AbortController();
			let disconnected = false;
			const disconnect = () => {
				disconnected = true;
				upstream.abort();
				// A dropped browser may end the Worker before the stream finally runs.
				if (ticket) ctx.waitUntil(finish());
			};
			const requestImage = async () => {
				const res = await fetchUpstreamJson(
					refs.length ? EDIT_PATH : IMAGE_PATH,
					{
						model: requestedModel,
						prompt,
						...(refs.length ? { images: refs.map((image_url) => ({ image_url })), store: false } : {}),
						n: 1,
						size,
						quality: "medium",
						output_format: "webp",
						output_compression: 85,
					},
					env,
					false,
					upstream.signal,
				);
				if (!res.ok)
					return { error: { ...(await readFailure(res)), status: res.status } };
				return { image: await res.json() };
			};

			const imgStream = new ReadableStream({
				cancel: disconnect,
				async start(controller) {
					const send = (obj) => {
						if (!disconnected)
							controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
					};
					request.signal?.addEventListener("abort", disconnect, { once: true });
					const timer = setTimeout(() => upstream.abort(), IMAGE_TIMEOUT_MS);
					const heartbeat = setInterval(() => {
						if (!disconnected && controller.desiredSize > 0)
							controller.enqueue(encoder.encode(": keepalive\n\n"));
					}, 5000);
					let failure;
					try {
						if (request.signal?.aborted) return disconnect();
						send({ status: "generating_image", size });
						// Bound both response headers and body. Relay cancellation alone
						// cannot guarantee a stuck upstream actually rejects the read.
						const interrupted = new Promise((_, reject) => {
							upstream.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
						});
						const result = await Promise.race([requestImage(), interrupted]);
						if (disconnected) return;
						if (result.error) {
							failure = result.error;
							return;
						}
						const imgJson = result.image;
						const b64 = imgJson?.data?.[0]?.b64_json;
						if (
							typeof b64 !== "string" ||
							!b64.startsWith("UklGR") ||
							(imgJson.output_format && imgJson.output_format !== "webp")
						) {
							failure = { message: "生图失败，上游未返回有效图片。" };
							return;
						}

						if (billingMode === "free") {
							const p = settleFreeUsage(env.DADA_KV, freeKvKey, freeUsedHint);
							ctx.waitUntil(p);
							await p;
						} else {
							const inTok =
								typeof imgJson?.usage?.input_tokens === "number"
									? imgJson.usage.input_tokens
									: estimateTokensFromText(prompt) + referenceTokens;
							const outTok =
								typeof imgJson?.usage?.output_tokens === "number"
									? imgJson.usage.output_tokens
									: 1500;
							const costCny = calculateCostCny(
								inTok,
								outTok,
								requestedModel,
								env,
							);
							const details = imgJson?.usage?.input_tokens_details;
							const p = ticket
								? finish(
										costNano(
											requestedModel,
											inTok,
											outTok,
											details?.cached_tokens,
										),
										imgJson?.usage?.input_tokens == null ||
											imgJson?.usage?.output_tokens == null,
									)
								: settleKeyUsage(env.DADA_KV, accessKey, costCny);
							ctx.waitUntil(p);
							await p;
						}

						if (disconnected) return;
						send({
							images: [`data:image/webp;base64,${b64}`],
							choices: [
								{
									delta: {
										content: "已为你生成图像（点击图片可放大预览或下载原图）：",
									},
								},
							],
						});
						controller.enqueue(encoder.encode("data: [DONE]\n\n"));
					} catch {
						failure = upstream.signal.aborted
							? { code: "image_timeout", message: "生图等待超时，本次未收到图片。可以用原描述重新生成。" }
							: { code: "image_unavailable", message: "生图请求失败，请稍后重试。" };
					} finally {
						clearInterval(heartbeat);
						clearTimeout(timer);
						try {
							// Reuse the success settlement, or release at zero cost on error
							// before the client can send a manual retry.
							if (ticket) {
								const release = finish();
								ctx.waitUntil(release);
								await release;
							}
						} catch {
							failure = { code: "settlement_unavailable", message: "暂时无法确认结算状态，请稍后查看额度。" };
						}
						request.signal?.removeEventListener("abort", disconnect);
						if (!disconnected) {
							if (failure) send({ error: failure });
							controller.close();
						}
					}
				},
			});

			return new Response(imgStream, { status: 200, headers: sseHeaders });
		}

		const basePayload = {
			model: requestedModel,
			messages: upstreamMessages.map(({ role, content, pictures }) =>
				pictures?.length
					? {
							role,
							content: [
								{ type: "text", text: content },
								...pictures.map((url) => ({
									type: "image_url",
									image_url: { url },
								})),
							],
						}
					: { role, content },
			),
			stream: true,
		};
		if (effort !== undefined) basePayload.reasoning_effort = effort;
		// 网页不指定输出长度，让上游自行分配思考和正文的预算。
		// 仅在 API 调用方明确要求时传入单次生成上限。
		const requestedTokens = body.max_completion_tokens ?? body.max_tokens;
		if (Number.isSafeInteger(requestedTokens) && requestedTokens > 0) {
			basePayload[isXmuRoute ? "max_tokens" : "max_completion_tokens"] =
				requestedTokens;
		}
		if (
			typeof body.temperature === "number" &&
			Number.isFinite(body.temperature) &&
			body.temperature >= 0 &&
			body.temperature <= 2
		) {
			basePayload.temperature = body.temperature;
		}

		if (ticket) {
			// Reserve enough for the UTF-8 upper estimate, then cap generation only when the card requires it.
			// Do not count JPEG data URLs as text. Actual upstream token usage wins at settlement.
			const upperBound =
				new TextEncoder().encode(
					JSON.stringify(
						upstreamMessages.map(({ role, content }) => ({ role, content })),
					),
				).length +
				64 +
				pictureCount * 3500;
			const headroom = allowance - costNano(requestedModel, upperBound, 0);
			const tokenCost =
				costNano(requestedModel, upperBound, 1) -
				costNano(requestedModel, upperBound, 0);
			const affordable = Math.floor(headroom / tokenCost);
			if (affordable < 16)
				return jsonResponse(
					{ error: "余额不足以处理本次输入，请缩短对话或充值。" },
					402,
					corsHeaders,
				);
			if (affordable < (requestedModel === "gpt-4.1-mini" ? 16384 : 128000))
				basePayload.max_completion_tokens = Math.min(
					basePayload.max_completion_tokens ?? Infinity,
					affordable,
				);
		}
		const doUpstreamFetch = (includeUsage, payloadOverride = basePayload) => {
			const payload = includeUsage
				? { ...payloadOverride, stream_options: { include_usage: true } }
				: payloadOverride;
			return fetchUpstreamJson(CHAT_PATH, payload, env, isXmuRoute);
		};

		let upstreamRes;
		try {
			upstreamRes = await doUpstreamFetch(true);
			// 部分 OpenAI 兼容中转不支持 stream_options，或新模型要求 max_completion_tokens，自动降级重试一次
			if (upstreamRes.status === 400) {
				const cloneText = await upstreamRes.clone().text();
				let nextPayload = basePayload;
				let includeUsage = true;
				let shouldRetry = false;
				if (/stream_options|include_usage/i.test(cloneText)) {
					includeUsage = false;
					shouldRetry = true;
				}
				if (
					/max_completion_tokens/i.test(cloneText) &&
					"max_tokens" in nextPayload
				) {
					const { max_tokens, ...rest } = nextPayload;
					nextPayload = { ...rest, max_completion_tokens: max_tokens };
					shouldRetry = true;
				}
				if (shouldRetry) {
					upstreamRes = await doUpstreamFetch(includeUsage, nextPayload);
				}
			}
		} catch {
			return jsonResponse(
				{
					error: isXmuRoute
						? "厦大校内节点当前离线（站长校内电脑未开机或未连校园网），请在输入框下方切换为 GPT-5.4 mini 等云端模型继续对话。"
						: "无法连接上游 AI 服务，请稍后重试。",
				},
				502,
				corsHeaders,
			);
		}

		if (!upstreamRes.ok || !upstreamRes.body) {
			if (
				isXmuRoute &&
				(upstreamRes.status === 502 ||
					upstreamRes.status === 503 ||
					upstreamRes.status === 504 ||
					(upstreamRes.status >= 521 && upstreamRes.status <= 530))
			) {
				return jsonResponse(
					{
						error:
							"厦大校内节点当前离线（站长校内电脑未开机或未连校园网），请在输入框下方切换为 GPT-5.4 mini 等云端模型继续对话。",
					},
					503,
					corsHeaders,
				);
			}
			if (isCampusDeepSeek && pictureCount && [400, 415, 422].includes(upstreamRes.status)) {
				return jsonResponse(
					{ error: "校内 DeepSeek 未接受这次图片请求。请尝试单张小图，或手动切换到支持识图的 GPT 对话模型。" },
					400,
					corsHeaders,
				);
			}
			const { code, message } = await readFailure(upstreamRes);
			return jsonResponse(
				{ error: message, code },
				upstreamRes.status >= 400 ? upstreamRes.status : 502,
				corsHeaders,
			);
		}

		const streamHeaders = {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-cache, no-transform",
			Connection: "keep-alive",
			"X-Accel-Buffering": "no",
			"X-Dada-Edge-Colo": String(request.cf?.colo || "unknown"),
			"X-Dada-Upstream-Ray": String(
				upstreamRes.headers.get("X-Upstream-Cf-Ray") ||
					upstreamRes.headers.get("cf-ray") ||
					"",
			),
			"Access-Control-Expose-Headers":
				"X-Dada-Edge-Colo, X-Dada-Upstream-Ray",
			...corsHeaders,
		};
		// Only authenticated, unmetered campus DeepSeek can skip accounting.
		// Hand the native body directly to the runtime. Reading, teeing or
		// transforming it in JS on each token exhausts CPU on long prompts.
		if (
			isCampusDeepSeek &&
			billingMode === "unlimited" &&
			/^text\/event-stream(?:;|$)/i.test(upstreamRes.headers.get("Content-Type") || "")
		) {
			return new Response(upstreamRes.body, {
				status: 200,
				headers: { ...streamHeaders, "X-Dada-Stream": "native" },
			});
		}

		// === SSE 透传 + 精准 usage 统计 + 断流防逃单 ===
		const decoder = new TextDecoder("utf-8");
		let sseBuffer = "";
		let outputChars = 0;
		let usagePromptTokens = null;
		let cached = 0;
		let usageCompletionTokens = null;
		let settlePromise = null;

		const encoder = new TextEncoder();
		let streamFailed = false;
		let seenDone = false;
		let finishedChoice = false;
		let hasAnswer = false;
		// Campus sends thousands of tiny deltas with repeated metadata. Account
		// for every upstream event below, but batch only what the UI needs.
		let answer = "";
		let reasoning = "";
		let lastFrame = 0;
		const flushCampus = (controller, finish_reason) => {
			if (!answer && !reasoning && !finish_reason) return false;
			const delta = {};
			if (answer) delta.content = answer;
			if (reasoning) delta.reasoning_content = reasoning;
			const event = { choices: [{ delta, finish_reason }] };
			controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
			answer = reasoning = "";
			lastFrame = Date.now();
			return true;
		};
		const parseSseLine = (rawLine, controller) => {
			if (streamFailed || seenDone) return;
			const line = rawLine.trim();
			// 长时间推理时保留上游的 SSE 保活信号，不回传注释原文。
			if (line.startsWith(":")) {
				controller.enqueue(encoder.encode(": keepalive\n\n"));
				return true;
			}
			if (!line.startsWith("data:")) return;
			const dataStr = line.slice(5).trim();
			if (!dataStr) return;
			if (dataStr === "[DONE]") {
				flushCampus(controller);
				seenDone = true;
				return;
			}
			try {
				const parsed = JSON.parse(dataStr);
				if (parsed.error) {
					flushCampus(controller);
					const error = safeFailure(
						Number(parsed.error?.status) || 502,
						parsed.error,
					);
					controller.enqueue(
						encoder.encode(`data: ${JSON.stringify({ error })}\n\n`),
					);
					streamFailed = true;
					return;
				}
				if (!Array.isArray(parsed.choices) && !parsed.usage) return;
				if (parsed?.usage && typeof parsed.usage === "object") {
					if (typeof parsed.usage.prompt_tokens === "number") {
						usagePromptTokens = parsed.usage.prompt_tokens;
						cached = parsed.usage.prompt_tokens_details?.cached_tokens ?? 0;
					}
					if (typeof parsed.usage.completion_tokens === "number") {
						usageCompletionTokens = parsed.usage.completion_tokens;
					}
				}
				const choice = parsed?.choices?.[0];
				const delta = choice?.delta;
				if (choice?.finish_reason === "stop" || choice?.finish_reason === "length")
					finishedChoice = true;
				if (typeof delta?.content === "string" && delta.content.trim()) hasAnswer = true;
				if (delta) {
					if (typeof delta.content === "string")
						outputChars += delta.content.length;
					if (typeof delta.reasoning_content === "string") {
						outputChars += delta.reasoning_content.length;
					}
				}
				if (isCampusDeepSeek) {
					if (typeof delta?.content === "string") answer += delta.content;
					if (typeof delta?.reasoning_content === "string") reasoning += delta.reasoning_content;
					if (choice?.finish_reason || Date.now() - lastFrame >= 40 || answer.length + reasoning.length >= 2048)
						return flushCampus(controller, choice?.finish_reason);
					return false;
				}
				controller.enqueue(encoder.encode(`data: ${dataStr}\n\n`));
				return true;
			} catch {
				// 非 JSON 数据不直接发送给访客。
			}
		};

		const settleBilling = () => {
			// Also covers interrupted streams. No daily KV writes or wallet charges.
			if (billingMode === "unlimited") return Promise.resolve();
			if (settlePromise) return settlePromise;
			if (streamFailed && !outputChars && !usageCompletionTokens)
				return finish();

			if (billingMode === "free") {
				if (outputChars > 0 || (usageCompletionTokens ?? 0) > 0) {
					settlePromise = settleFreeUsage(env.DADA_KV, freeKvKey, freeUsedHint);
					ctx.waitUntil(settlePromise);
				} else {
					settlePromise = Promise.resolve();
				}
				return settlePromise;
			}

			// 专属密钥模式：优先采用上游真实 usage，否则按字符保守折算
			const promptTokens =
				usagePromptTokens !== null
					? usagePromptTokens
					: estimateTokensFromText("a".repeat(inputCharsWithSystem)) +
						pictureCount * 3500;
			const completionTokens =
				usageCompletionTokens !== null
					? usageCompletionTokens
					: outputChars > 0
						? estimateTokensFromText("字".repeat(outputChars))
						: 0;

			const costCny = calculateCostCny(
				promptTokens,
				completionTokens,
				requestedModel,
				env,
			);
			settlePromise = ticket
				? finish(
						costNano(requestedModel, promptTokens, completionTokens, cached),
						usagePromptTokens === null || usageCompletionTokens === null,
					)
				: settleKeyUsage(env.DADA_KV, accessKey, costCny);
			ctx.waitUntil(settlePromise);
			return settlePromise;
		};

		const reader = upstreamRes.body.getReader();
		let heartbeat;
		let lastWrite = Date.now();
		const stream = new ReadableStream({
			start(controller) {
				// Keep the browser connection active even if the campus relay goes quiet.
				heartbeat = setInterval(() => {
					if (Date.now() - lastWrite >= 10000 && controller.desiredSize > 0) {
						controller.enqueue(encoder.encode(": keepalive\n\n"));
						lastWrite = Date.now();
					}
				}, 10000);
			},
			async pull(controller) {
				try {
					// HTTP 分块可能截断一行甚至单个汉字，读到完整事件再结束本轮 pull。
					while (!seenDone && !streamFailed) {
						const { done, value } = await reader.read();
						sseBuffer += decoder.decode(value, { stream: !done });
						const lines = sseBuffer.split(/\r?\n/);
						sseBuffer = done ? "" : (lines.pop() ?? "");
						let emitted = false;
						for (const line of lines) {
							if (parseSseLine(line, controller)) emitted = true;
						}
						if (emitted) lastWrite = Date.now();
						if (done) {
							flushCampus(controller);
							// Some compatible servers close directly after finish_reason.
							if (!streamFailed && finishedChoice && hasAnswer) seenDone = true;
							break;
						}
						if (seenDone || streamFailed) void reader.cancel().catch(() => {});
						else if (emitted) return;
					}
					if (!seenDone && !streamFailed) {
						streamFailed = true;
						controller.enqueue(
							encoder.encode(
								'data: {"error":{"message":"回复中断，请稍后重试。"}}\n\n',
							),
						);
					}
					await settleBilling();
					if (seenDone) controller.enqueue(encoder.encode("data: [DONE]\n\n"));
					controller.close();
				} catch {
					streamFailed = true;
					await settleBilling();
					if (controller.desiredSize !== null && controller.desiredSize > 0) {
						flushCampus(controller);
						controller.enqueue(encoder.encode('data: {"error":{"message":"回复中断，请稍后重试。"}}\n\n'));
						controller.close();
					} else {
						controller.error(new Error("Upstream stream interrupted"));
					}
				} finally {
					if (seenDone || streamFailed) clearInterval(heartbeat);
				}
			},
			async cancel(reason) {
				clearInterval(heartbeat);
				// 客户端点击「停止生成」或关闭标签页时仍结算已消耗额度
				void settleBilling();
				try {
					await reader.cancel(reason);
				} catch {
					// ignore cancel error
				}
			},
		});

		return new Response(stream, { status: 200, headers: streamHeaders });
	}
}

async function handleAdminKeys(request, env, url, corsHeaders) {
	if (!env.ADMIN_SECRET) {
		return jsonResponse(
			{ ok: false, error: "后端尚未配置 ADMIN_SECRET。" },
			500,
			corsHeaders,
		);
	}
	if (!env.DADA_KV) {
		return jsonResponse(
			{ ok: false, error: "后端尚未绑定 KV 命名空间 DADA_KV。" },
			500,
			corsHeaders,
		);
	}

	const authHeader = request.headers.get("Authorization") || "";
	const token = authHeader.startsWith("Bearer ")
		? authHeader.slice(7).trim()
		: "";
	if (!constantTimeEqual(token, env.ADMIN_SECRET)) {
		return jsonResponse({ ok: false, error: "未授权访问。" }, 401, corsHeaders);
	}

	// GET：查询单个密钥详情，或列出全部密钥
	if (request.method === "GET") {
		const singleKey = normalizeAccessKey(url.searchParams.get("key"));
		if (singleKey) {
			const record = await readKeyRecord(env.DADA_KV, singleKey);
			if (!record) {
				return jsonResponse(
					{ ok: false, error: `密钥 ${singleKey} 不存在。` },
					404,
					corsHeaders,
				);
			}
			return jsonResponse(
				{
					ok: true,
					key: singleKey,
					...record,
					remaining_cny: roundCny(
						Math.max(0, record.budget_cny - record.used_cny),
					),
				},
				200,
				corsHeaders,
			);
		}

		const listRes = await env.DADA_KV.list({ prefix: "key:" });
		const items = [];
		for (const item of listRes.keys) {
			const k = item.name.slice(4);
			const record = await readKeyRecord(env.DADA_KV, k);
			if (record) {
				items.push({
					key: k,
					...record,
					remaining_cny: roundCny(
						Math.max(0, record.budget_cny - record.used_cny),
					),
				});
			}
		}
		items.sort((a, b) => b.created_at.localeCompare(a.created_at));
		return jsonResponse(
			{ ok: true, count: items.length, keys: items },
			200,
			corsHeaders,
		);
	}

	// POST：生成 1 个或批量生成指定金额的新密钥
	if (request.method === "POST") {
		let body = {};
		try {
			body = await request.json();
		} catch {
			return jsonResponse(
				{ ok: false, error: "请求体不是有效 JSON。" },
				400,
				corsHeaders,
			);
		}

		const budgetCny = Number(body.budget_cny);
		if (!Number.isFinite(budgetCny) || budgetCny <= 0 || budgetCny > 10_000) {
			return jsonResponse(
				{ ok: false, error: "budget_cny 必须是大于 0 且不超过 10000 的数字。" },
				400,
				corsHeaders,
			);
		}
		const count = parseIntEnv(body.count, 1, 1, 50);
		const note =
			typeof body.note === "string" ? body.note.trim().slice(0, 120) : "";
		const customKey =
			count === 1 && typeof body.key === "string" && body.key.trim()
				? normalizeAccessKey(body.key)
				: "";

		const created = [];
		const nowIso = new Date().toISOString();

		for (let i = 0; i < count; i++) {
			let key = customKey || generateAccessKey();
			// 确保不覆盖已有密钥
			if (!customKey) {
				for (let attempt = 0; attempt < 5; attempt++) {
					const existing = await env.DADA_KV.get(`key:${key}`);
					if (!existing) break;
					key = generateAccessKey();
				}
			} else {
				const existing = await env.DADA_KV.get(`key:${key}`);
				if (existing) {
					return jsonResponse(
						{ ok: false, error: `密钥 ${key} 已存在。` },
						409,
						corsHeaders,
					);
				}
			}

			const record = {
				budget_cny: roundCny(budgetCny),
				used_cny: 0,
				enabled: true,
				note,
				created_at: nowIso,
				updated_at: nowIso,
			};
			await env.DADA_KV.put(`key:${key}`, JSON.stringify(record));
			created.push({
				key,
				...record,
				remaining_cny: record.budget_cny,
			});
		}

		return jsonResponse(
			{
				ok: true,
				created,
			},
			201,
			corsHeaders,
		);
	}

	// PATCH：充值 / 修改预算 / 启用或禁用密钥
	if (request.method === "PATCH") {
		let body = {};
		try {
			body = await request.json();
		} catch {
			return jsonResponse(
				{ ok: false, error: "请求体不是有效 JSON。" },
				400,
				corsHeaders,
			);
		}
		const targetKey = normalizeAccessKey(body.key);
		if (!targetKey) {
			return jsonResponse(
				{ ok: false, error: "缺少 key 字段。" },
				400,
				corsHeaders,
			);
		}
		const existing = await readKeyRecord(env.DADA_KV, targetKey);
		if (!existing) {
			return jsonResponse(
				{ ok: false, error: `密钥 ${targetKey} 不存在。` },
				404,
				corsHeaders,
			);
		}

		let nextBudget = existing.budget_cny;
		if (
			typeof body.add_budget_cny === "number" &&
			Number.isFinite(body.add_budget_cny)
		) {
			nextBudget = Math.max(0, roundCny(nextBudget + body.add_budget_cny));
		}
		if (
			typeof body.budget_cny === "number" &&
			Number.isFinite(body.budget_cny) &&
			body.budget_cny >= 0
		) {
			nextBudget = roundCny(body.budget_cny);
		}

		const nextRecord = {
			...existing,
			budget_cny: nextBudget,
			enabled:
				typeof body.enabled === "boolean" ? body.enabled : existing.enabled,
			note:
				typeof body.note === "string"
					? body.note.trim().slice(0, 120)
					: existing.note,
			updated_at: new Date().toISOString(),
		};
		await env.DADA_KV.put(`key:${targetKey}`, JSON.stringify(nextRecord));

		return jsonResponse(
			{
				ok: true,
				key: targetKey,
				...nextRecord,
				remaining_cny: roundCny(
					Math.max(0, nextRecord.budget_cny - nextRecord.used_cny),
				),
			},
			200,
			corsHeaders,
		);
	}

	return jsonResponse(
		{ ok: false, error: "不支持的请求方法。" },
		405,
		corsHeaders,
	);
}

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);
		if (url.pathname === "/api/admin/usd") return handleDollars(request, env);
		const origin = request.headers.get("Origin") || "";
		const originAllowed = isOriginAllowed(origin, env);
		const corsHeaders = buildCorsHeaders(origin, originAllowed);
		const version = env.CF_VERSION_METADATA?.id?.slice(0, 8);
		if (version) corsHeaders["X-Dada-Version"] = version;

		// 处理 CORS 预检请求
		if (request.method === "OPTIONS") {
			return new Response(null, {
				status: origin && !originAllowed ? 403 : 204,
				headers: corsHeaders,
			});
		}

		// 健康检查
		if (url.pathname === "/" || url.pathname === "/api/health") {
			return jsonResponse(
				{ ok: true, service: "dada-proxy", version },
				200,
				corsHeaders,
			);
		}

		// 管理接口（允许无 Origin 的 curl 请求，通过 ADMIN_SECRET 鉴权）
		if (url.pathname === "/api/admin/keys") {
			if (origin && !originAllowed) {
				return jsonResponse(
					{ ok: false, error: "不允许的请求来源。" },
					403,
					corsHeaders,
				);
			}
			return handleAdminKeys(request, env, url, corsHeaders);
		}

		// 对话与额度接口强制校验来源
		if (origin && !originAllowed) {
			return jsonResponse(
				{ ok: false, error: "当前站点不在允许访问的白名单中。" },
				403,
				corsHeaders,
			);
		}

		if (url.pathname === "/api/balance" && request.method === "GET") {
			return handleBalance(request, env, corsHeaders);
		}

		if (url.pathname === "/api/chat" && request.method === "POST") {
			return handleChat(request, env, ctx, corsHeaders);
		}

		return jsonResponse({ ok: false, error: "接口不存在。" }, 404, corsHeaders);
	},
};
