import { STORAGE_KEYS } from "./config";
import type { DadaSession } from "./types";

function hasStorage(): boolean {
	try {
		return typeof window !== "undefined" && !!window.localStorage;
	} catch {
		return false;
	}
}

export function createId(prefix = "dada"): string {
	if (
		typeof crypto !== "undefined" &&
		typeof crypto.randomUUID === "function"
	) {
		return `${prefix}_${crypto.randomUUID()}`;
	}
	return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function sortSessions(sessions: DadaSession[]): DadaSession[] {
	return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function createEmptySession(model?: string): DadaSession {
	const now = Date.now();
	return {
		id: createId("chat"),
		title: "新对话",
		messages: [],
		model,
		createdAt: now,
		updatedAt: now,
	};
}

export function generateTitleFromPrompt(text: string): string {
	const firstLine = text
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line.length > 0);
	if (!firstLine) return "新对话";
	const cleaned = firstLine.replace(/^[#*`>\-\s]+/, "").trim() || firstLine;
	return cleaned.length > 20 ? `${cleaned.slice(0, 20)}…` : cleaned;
}

// Reusing one character across many scenes should cost one copy of the source
// in localStorage. References are local to a single session, never another chat.
function mapReferences(session: DadaSession, reading: boolean): DadaSession {
	const images = session.messages.flatMap((m) => m.images ?? []);
	function mapFile(file: import("./attachments").Attachment) {
		if (!file.image) return file;
		if (reading && file.image.startsWith("@ref/"))
			return { ...file, image: images[Number(file.image.slice(5))] };
		const index = images.indexOf(file.image);
		if (index < 0) images.push(file.image);
		else if (!reading) return { ...file, image: "@ref/" + index };
		return file;
	}
	return {
		...session,
		referenceImages: session.referenceImages?.map(mapFile),
		messages: session.messages.map((m) => ({
			...m,
			attachments: m.attachments?.map(mapFile),
			streaming: false,
		})),
	};
}

function writeSessions(sessions: DadaSession[]) {
	window.localStorage.setItem(
		STORAGE_KEYS.sessions,
		JSON.stringify(sessions.map((s) => mapReferences(s, false))),
	);
}

export function loadSessions(): DadaSession[] {
	if (!hasStorage()) return [];
	try {
		const raw = window.localStorage.getItem(STORAGE_KEYS.sessions);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const valid: DadaSession[] = parsed
			.filter(
				(item): item is DadaSession =>
					!!item &&
					typeof item === "object" &&
					typeof item.id === "string" &&
					typeof item.title === "string" &&
					Array.isArray(item.messages),
			)
			.map((item) => ({
				...item,
				createdAt:
					typeof item.createdAt === "number" ? item.createdAt : Date.now(),
				updatedAt:
					typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
			}))
			.map((s) => mapReferences(s, true));
		return sortSessions(valid);
	} catch {
		return [];
	}
}

export function saveSessions(
	sessions: DadaSession[],
	preserveFiles = false,
): boolean {
	if (!hasStorage()) return false;
	const sanitized = sortSessions(sessions);
	try {
		writeSessions(sanitized);
		return true;
	} catch {
		// A branch or sidebar edit must never evict an existing attachment.
		if (preserveFiles) return false;
		// 若 base64 图片导致 localStorage 超限，从最旧会话起逐步剥离图片以保住文字记录
		const pruned = sanitized.map((s) => ({
			...s,
			messages: s.messages.map((m) => ({ ...m })),
		}));
		for (let i = pruned.length - 1; i >= 0; i--) {
			let changed = false;
			for (const msg of pruned[i].messages) {
				if (msg.attachments?.length) {
					delete msg.attachments;
					changed = true;
				}
				if (msg.images && msg.images.length > 0) {
					delete msg.images;
					changed = true;
				}
			}
			if (!changed) continue;
			try {
				writeSessions(pruned);
				return true;
			} catch {
				// continue stripping older sessions
			}
		}
		return false;
	}
}

export function loadActiveSessionId(): string {
	if (!hasStorage()) return "";
	try {
		return window.localStorage.getItem(STORAGE_KEYS.activeSessionId) || "";
	} catch {
		return "";
	}
}

export function saveActiveSessionId(id: string): void {
	if (!hasStorage()) return;
	try {
		if (id) window.localStorage.setItem(STORAGE_KEYS.activeSessionId, id);
		else window.localStorage.removeItem(STORAGE_KEYS.activeSessionId);
	} catch {
		// ignore
	}
}

export function loadAccessKey(): string {
	if (!hasStorage()) return "";
	try {
		return (window.localStorage.getItem(STORAGE_KEYS.accessKey) || "").trim();
	} catch {
		return "";
	}
}

export function saveAccessKey(key: string): void {
	if (!hasStorage()) return;
	try {
		const cleaned = key.trim().toUpperCase();
		if (cleaned) window.localStorage.setItem(STORAGE_KEYS.accessKey, cleaned);
		else window.localStorage.removeItem(STORAGE_KEYS.accessKey);
	} catch {
		// ignore
	}
}

export function loadSelectedModel(): string {
	if (!hasStorage()) return "";
	try {
		return (
			window.localStorage.getItem(STORAGE_KEYS.selectedModel) || ""
		).trim();
	} catch {
		return "";
	}
}

export function saveSelectedModel(modelId: string): void {
	if (!hasStorage()) return;
	try {
		if (modelId)
			window.localStorage.setItem(STORAGE_KEYS.selectedModel, modelId);
		else window.localStorage.removeItem(STORAGE_KEYS.selectedModel);
	} catch {
		// ignore
	}
}

export function loadSidebarCollapsed(): boolean {
	if (!hasStorage()) return false;
	try {
		return window.localStorage.getItem(STORAGE_KEYS.sidebarCollapsed) === "1";
	} catch {
		return false;
	}
}

export function saveSidebarCollapsed(collapsed: boolean): void {
	if (!hasStorage()) return;
	try {
		window.localStorage.setItem(
			STORAGE_KEYS.sidebarCollapsed,
			collapsed ? "1" : "0",
		);
	} catch {
		// ignore
	}
}
