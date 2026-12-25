import type { DadaModelOption } from "./types";

// 部署 Cloudflare Worker 后，将下方地址替换为你的 Worker 线上地址（例如 "https://dada-proxy.xxx.workers.dev"）
// 也可通过构建环境变量 PUBLIC_DADA_WORKER_URL 覆盖，无需修改源码。
export const WORKER_URL = "https://dada-proxy.xuda-xmu.workers.dev";

export function getWorkerBaseUrl(): string {
	const envUrl = import.meta.env.PUBLIC_DADA_WORKER_URL;
	const raw = typeof envUrl === "string" && envUrl.trim() ? envUrl : WORKER_URL;
	return raw.trim().replace(/\/+$/, "");
}

export function isWorkerConfigured(baseUrl = getWorkerBaseUrl()): boolean {
	if (!baseUrl) return false;
	if (baseUrl.includes("your-subdomain.workers.dev")) return false;
	return /^https?:\/\/.+/i.test(baseUrl);
}

export const DEFAULT_FREE_DAILY_LIMIT = 15;

export const FALLBACK_MODELS: DadaModelOption[] = [
	{ id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash (厦大)" },
	{ id: "local", label: "GLM (厦大)" },
	{ id: "gpt-5.4-mini", label: "GPT-5.4 mini" },
	{ id: "gpt-5.4-nano", label: "GPT-5.4 nano" },
	{ id: "gpt-5.4", label: "GPT-5.4" },
	{ id: "gpt-5.5", label: "GPT-5.5" },
	{ id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
	{ id: "gpt-6.3-astra", label: "GPT-6.3 Astra" },
	{ id: "gpt-image-2.6-sunburst", label: "GPT-Image 2.6 (生图)" },
	{ id: "gpt-4.1-mini", label: "GPT-4.1 mini" },
];

export const STORAGE_KEYS = {
	sessions: "dada_sessions_v1",
	activeSessionId: "dada_active_session_v1",
	accessKey: "dada_access_key_v1",
	selectedModel: "dada_selected_model_v1",
	sidebarCollapsed: "dada_sidebar_collapsed_v1",
} as const;

export const STARTER_PROMPTS: string[] = [
	"帮我梳理一个清晰的学习计划",
	"用简单例子解释一下傅里叶变换",
	"写一段 TypeScript 防抖函数",
	"给我几个提高写作表达的小建议",
];
