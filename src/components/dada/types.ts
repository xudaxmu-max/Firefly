export type DadaRole = "user" | "assistant";

export interface DadaMessage {
	id: string;
	role: DadaRole;
	content: string;
	reasoning?: string;
	images?: string[];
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
	messages: DadaMessage[];
	model?: string;
	createdAt: number;
	updatedAt: number;
}

export interface DadaModelOption {
	id: string;
	label: string;
	description?: string;
}

export interface DadaBalanceInfo {
	mode: "free" | "key";
	valid: boolean;
	unconfigured?: boolean;
	freeLimit?: number;
	freeUsed?: number;
	freeRemaining?: number;
	budgetCny?: number;
	usedCny?: number;
	remainingCny?: number;
	enabled?: boolean;
	note?: string;
	error?: string;
	models?: DadaModelOption[];
	defaultModel?: string;
}
