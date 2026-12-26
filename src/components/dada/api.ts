import {
	DEFAULT_FREE_DAILY_LIMIT,
	FALLBACK_MODELS,
	getWorkerBaseUrl,
	isWorkerConfigured,
} from "./config";
import {
	type DadaBalanceInfo,
	type DadaModelOption,
	effortLabels,
	type ReasoningEffort,
} from "./types";

function buildHeaders(accessKey?: string): Record<string, string> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
	};
	const key = accessKey?.trim().toUpperCase();
	if (key) {
		headers["X-Dada-Key"] = key;
	}
	return headers;
}

function normalizeModels(raw: unknown): DadaModelOption[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const list: DadaModelOption[] = [];
	for (const item of raw) {
		if (typeof item === "string" && item.trim()) {
			list.push({ id: item.trim(), label: item.trim() });
		} else if (
			item &&
			typeof item === "object" &&
			typeof (item as { id?: unknown }).id === "string"
		) {
			const obj = item as {
				id: string;
				label?: string;
				description?: string;
				reasoning_efforts?: unknown;
			};
			const id = obj.id.trim();
			const label = typeof obj.label === "string" ? obj.label.trim() : "";
			list.push({
				id,
				label:
					(id === "deepseek-v4.1-flash" || id === "local"
						? label.replace(/\s*\(厦大\)$/, "")
						: label) || id,
				description:
					typeof obj.description === "string" ? obj.description : undefined,
				efforts: Array.isArray(obj.reasoning_efforts)
					? obj.reasoning_efforts.filter(
							(level): level is ReasoningEffort =>
								typeof level === "string" && Object.hasOwn(effortLabels, level),
						)
					: undefined,
			});
		}
	}
	return list.length > 0 ? list : undefined;
}

export async function fetchBalance(
	accessKey?: string,
	signal?: AbortSignal,
): Promise<DadaBalanceInfo> {
	const baseUrl = getWorkerBaseUrl();
	const trimmedKey = accessKey?.trim().toUpperCase() || "";

	if (!isWorkerConfigured(baseUrl)) {
		return {
			mode: trimmedKey ? "key" : "free",
			valid: !trimmedKey,
			unconfigured: true,
			freeLimit: DEFAULT_FREE_DAILY_LIMIT,
			freeUsed: 0,
			freeRemaining: DEFAULT_FREE_DAILY_LIMIT,
			models: FALLBACK_MODELS,
			defaultModel: FALLBACK_MODELS[0].id,
			error: trimmedKey
				? "后端代理地址尚未配置，请在 src/components/dada/config.ts 中填入 WORKER_URL"
				: undefined,
		};
	}

	const headers: Record<string, string> = {};
	if (trimmedKey) headers["X-Dada-Key"] = trimmedKey;

	const timeoutController = new AbortController();
	const onOuterAbort = () => timeoutController.abort();
	signal?.addEventListener("abort", onOuterAbort, { once: true });
	const timer = setTimeout(() => timeoutController.abort(), 8000);
	let res: Response;
	try {
		if (signal?.aborted) timeoutController.abort();
		res = await fetch(`${baseUrl}/api/balance`, {
			method: "GET",
			headers,
			signal: timeoutController.signal,
		});
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", onOuterAbort);
	}

	let data: Record<string, unknown> = {};
	try {
		data = (await res.json()) as Record<string, unknown>;
	} catch {
		data = {};
	}

	if (!res.ok) {
		return {
			mode: trimmedKey ? "key" : "free",
			valid: false,
			error:
				typeof data.error === "string"
					? data.error
					: `查询额度失败（HTTP ${res.status}）`,
			models: normalizeModels(data.models),
			defaultModel:
				typeof data.default_model === "string" ? data.default_model : undefined,
		};
	}

	return {
		mode: data.mode === "key" ? "key" : "free",
		valid: data.valid !== false,
		unlimitedDeepSeek: data.unlimited_deepseek === true,
		freeLimit:
			typeof data.free_limit === "number" ? data.free_limit : undefined,
		freeUsed: typeof data.free_used === "number" ? data.free_used : undefined,
		freeRemaining:
			typeof data.free_remaining === "number" ? data.free_remaining : undefined,
		budgetUsd:
			typeof data.budget_usd === "number" ? data.budget_usd : undefined,
		usedUsd: typeof data.used_usd === "number" ? data.used_usd : undefined,
		remainingUsd:
			typeof data.remaining_usd === "number" ? data.remaining_usd : undefined,
		budgetCny:
			typeof data.budget_cny === "number" ? data.budget_cny : undefined,
		usedCny: typeof data.used_cny === "number" ? data.used_cny : undefined,
		remainingCny:
			typeof data.remaining_cny === "number" ? data.remaining_cny : undefined,
		enabled: typeof data.enabled === "boolean" ? data.enabled : undefined,
		note: typeof data.note === "string" ? data.note : undefined,
		error: typeof data.error === "string" ? data.error : undefined,
		models: normalizeModels(data.models),
		defaultModel:
			typeof data.default_model === "string" ? data.default_model : undefined,
	};
}

export interface StreamChatParams {
	reasoningEffort?: ReasoningEffort;
	messages: Array<{
		role: "user" | "assistant";
		content: string;
		pictures?: string[];
		referenceAspect?: number;
		workbooks?: Array<{ name: string; text: string }>;
	}>;
	model: string;
	accessKey?: string;
	signal?: AbortSignal;
	onContentDelta: (delta: string) => void;
	onReasoningDelta?: (delta: string) => void;
	onImages?: (images: string[]) => void;
}

export async function streamChat(
	params: StreamChatParams,
): Promise<"complete" | "length"> {
	const baseUrl = getWorkerBaseUrl();
	if (!isWorkerConfigured(baseUrl)) {
		throw new Error(
			"后端代理尚未部署或未配置。请在 src/components/dada/config.ts 顶部填入 Cloudflare Worker 地址（WORKER_URL）。",
		);
	}

	const res = await fetch(`${baseUrl}/api/chat`, {
		method: "POST",
		headers: buildHeaders(params.accessKey),
		body: JSON.stringify({
			model: params.model,
			reasoning_effort: params.reasoningEffort,
			messages: params.messages,
			stream: true,
		}),
		signal: params.signal,
	});

	if (!res.ok) {
		let message = `请求失败（HTTP ${res.status}）`;
		try {
			const payload = (await res.json()) as { error?: unknown };
			if (typeof payload.error === "string" && payload.error.trim()) {
				message = payload.error.trim();
			} else if (
				payload.error &&
				typeof payload.error === "object" &&
				typeof (payload.error as { message?: unknown }).message === "string"
			) {
				message = (payload.error as { message: string }).message;
			}
		} catch {
			// keep default status message
		}
		throw new Error(message);
	}

	if (!res.body) {
		throw new Error("响应流为空，请稍后重试。");
	}

	const reader = res.body.getReader();
	const decoder = new TextDecoder("utf-8");
	let buffer = "";
	let hitLengthLimit = false;
	let stopped = false;
	let hasContent = false;
	// Native campus streams can contain hundreds of small events per second.
	// Coalesce only UI notifications. Always flush the tail on EOF or failure.
	let pendingText = "";
	let pendingReasoning = "";
	let lastPaint = Number.NEGATIVE_INFINITY;
	const flush = () => {
		if (pendingReasoning) params.onReasoningDelta?.(pendingReasoning);
		if (pendingText) params.onContentDelta(pendingText);
		pendingText = pendingReasoning = "";
		lastPaint = performance.now();
	};

	const processLine = (rawLine: string): boolean => {
		const line = rawLine.trim();
		if (!line || line.startsWith(":")) return false;
		if (!line.startsWith("data:")) return false;

		const dataStr = line.slice(5).trim();
		if (!dataStr) return false;
		if (dataStr === "[DONE]") return true;

		let json: Record<string, unknown>;
		try {
			json = JSON.parse(dataStr) as Record<string, unknown>;
		} catch {
			return false;
		}

		if (json.error) {
			if (params.model === "deepseek-v4.1-flash")
				throw new Error("校内模型回复中断，请重试。");
			const errMsg =
				typeof json.error === "string"
					? json.error
					: typeof (json.error as { message?: unknown }).message === "string"
						? (json.error as { message: string }).message
						: "上游模型返回异常";
			throw new Error(errMsg);
		}

		if (Array.isArray(json.images) && params.onImages) {
			const validImages = json.images.filter(
				(u): u is string =>
					typeof u === "string" && u.startsWith("data:image/"),
			);
			if (validImages.length > 0) {
				params.onImages(validImages);
			}
		}

		const choices = json.choices;
		if (Array.isArray(choices) && choices.length > 0) {
			const first = choices[0] as {
				delta?: { content?: unknown; reasoning_content?: unknown };
				finish_reason?: string;
			};
			if (first?.finish_reason === "length") hitLengthLimit = true;
			if (first?.finish_reason === "stop") stopped = true;
			const delta = first?.delta;
			if (delta) {
				if (
					typeof delta.reasoning_content === "string" &&
					delta.reasoning_content.length > 0 &&
					params.onReasoningDelta
				) {
					pendingReasoning += delta.reasoning_content;
				}
				if (typeof delta.content === "string" && delta.content.length > 0) {
					if (delta.content.trim()) hasContent = true;
					pendingText += delta.content;
				}
				if (performance.now() - lastPaint >= 48) flush();
			}
		}
		return false;
	};

	try {
		let doneByMarker = false;
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			const lines = buffer.split(/\r?\n/);
			buffer = lines.pop() ?? "";
			for (const line of lines) {
				if (processLine(line)) {
					doneByMarker = true;
					break;
				}
			}
			if (doneByMarker) break;
		}
		buffer += decoder.decode();
		if (!doneByMarker && buffer.trim()) {
			for (const line of buffer.split(/\r?\n/)) {
				if (processLine(line)) {
					doneByMarker = true;
					break;
				}
			}
		}
		if (hitLengthLimit) return "length";
		if (!doneByMarker && !(stopped && hasContent))
			throw new Error("连接中断，未收到完整回复。");
		return "complete";
	} finally {
		reader.releaseLock();
		flush();
	}
}
