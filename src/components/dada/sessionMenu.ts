import type { DadaSession } from "./types";

export type Operation =
	| "pin"
	| "rename"
	| "unread"
	| "branch"
	| "archive"
	| "delete"
	| "project"
	| "section"
	| "copy"
	| "open";
export type MenuPosition = { id: string; x: number; y: number };
type Group = { id: string; label: string; items: DadaSession[]; icon?: string };

export function sessionGroups(sessions: DadaSession[], query: string): Group[] {
	const term = query.trim().toLowerCase();
	const pinned: Group = { id: "pins", label: "置顶", items: [] };
	const recent: Group = { id: "recent", label: "最近", items: [] };
	const archive: Group = {
		id: "archive",
		label: "已归档",
		items: [],
		icon: "archive",
	};
	const custom = new Map<string, Group>();
	for (const s of sessions) {
		if (!s.messages.length && !s.referenceImages?.length) continue;
		if (term) {
			if (
				s.title.toLowerCase().includes(term) ||
				s.messages.some((m) => m.content?.toLowerCase().includes(term))
			)
				recent.items.push(s);
		} else if (s.archived) archive.items.push(s);
		else if (s.pinned) pinned.items.push(s);
		else if (s.group?.name) {
			const { kind, name } = s.group;
			const id = groupKey(kind, name);
			let g = custom.get(id);
			if (!g) {
				g = { id, label: name, items: [], icon: kind };
				custom.set(id, g);
			}
			g.items.push(s);
		} else recent.items.push(s);
	}
	if (term) return [{ ...recent, id: "search", label: "搜索结果" }];
	const groups = [pinned, recent, ...custom.values(), archive].filter(
		(g) => g.items.length,
	);
	return groups.length ? groups : [recent];
}

export function groupKey(kind: string, name: string): string {
	return `${kind}:${name}`;
}

export function transcript(s: DadaSession): string {
	const lines = [s.title];
	for (const msg of s.messages) {
		if (msg.localFile || !msg.content.trim()) continue;
		lines.push((msg.role === "user" ? "我" : "哒哒") + "：\n" + msg.content);
	}
	return lines.join("\n\n");
}

export function openChatWindow(id: string): void {
	const url = new URL(location.href);
	url.hash = "chat=" + encodeURIComponent(id);
	window.open(url.href, "_blank", "noopener,noreferrer");
}
