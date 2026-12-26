export type DadaRole = "user" | "assistant";

export interface DadaMessage {
	id: string;
	role: DadaRole;
	content: string;
	reasoning?: string;
	images?: string[];
	attachments?: import("./attachments").Attachment[];
	referenceCount?: number;
	model?: string;
	createdAt: number;
	error?: string;
	truncated?: boolean;
	streaming?: boolean;
	localFile?: { name: string; language: "python" | "html" };
}

export interface DadaSession {
	id: string;
	title: string;
	pinned?: boolean;
	unread?: boolean;
	archived?: boolean;
	group?: { kind: "project" | "section"; name: string };
	messages: DadaMessage[];
	referenceImages?: import("./attachments").Attachment[];
	model?: string;
	createdAt: number;
	updatedAt: number;
}

export const effortLabels = {
	none: "关闭",
	low: "低",
	medium: "中",
	high: "高",
	xhigh: "极高",
	max: "最高",
} as const;

export type ReasoningEffort = keyof typeof effortLabels;

export interface DadaModelOption {
	id: string;
	label: string;
	description?: string;
	efforts?: ReasoningEffort[];
}

export interface DadaBalanceInfo {
	mode: "free" | "key";
	valid: boolean;
	unconfigured?: boolean;
	freeLimit?: number;
	freeUsed?: number;
	freeRemaining?: number;
	unlimitedDeepSeek?: boolean;
	budgetUsd?: number;
	usedUsd?: number;
	remainingUsd?: number;
	budgetCny?: number;
	usedCny?: number;
	remainingCny?: number;
	enabled?: boolean;
	note?: string;
	error?: string;
	models?: DadaModelOption[];
	defaultModel?: string;
}
