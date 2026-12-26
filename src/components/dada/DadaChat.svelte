<script lang="ts">
import { onMount, tick } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { fetchBalance, streamChat } from "./api";
import { type Attachment, fileTypes, readAttachment } from "./attachments";
import {
	DEFAULT_FREE_DAILY_LIMIT,
	FALLBACK_MODELS,
	STARTER_PROMPTS,
	STORAGE_KEYS,
} from "./config";
import { resolveImageSize } from "./imageSize";
import { inlineResults } from "./inlinePreview";
import KeyQuotaModal from "./KeyQuotaModal.svelte";
import ModelPicker from "./ModelPicker.svelte";
import { preloadKatex, renderCodeBlock, renderMarkdown } from "./markdown";
import QuotaRing from "./QuotaRing.svelte";
import { quotaView } from "./quota";
import SessionIcon from "./SessionIcon.svelte";
import SessionMenu from "./SessionMenu.svelte";
import {
	groupKey,
	type MenuPosition,
	type Operation,
	openChatWindow,
	sessionGroups,
} from "./sessionMenu";
import {
	createEmptySession,
	createId,
	generateTitleFromPrompt,
	loadAccessKey,
	loadActiveSessionId,
	loadSelectedModel,
	loadSessions,
	loadSidebarCollapsed,
	saveAccessKey,
	saveActiveSessionId,
	saveSelectedModel,
	saveSessions,
	saveSidebarCollapsed,
	sortSessions,
} from "./storage";
import type {
	DadaBalanceInfo,
	DadaMessage,
	DadaModelOption,
	DadaSession,
	ReasoningEffort,
} from "./types";
import { splitWorkbook } from "./workbook";

let sessions = $state<DadaSession[]>([]);
let activeSessionId = $state("");
let inputText = $state("");
let textareaEl = $state<HTMLTextAreaElement | null>(null);
let scrollEl = $state<HTMLDivElement | null>(null);
let sidebarCollapsed = $state(false);
let mobileDrawerOpen = $state(false);

let models = $state<DadaModelOption[]>(FALLBACK_MODELS);
let selectedModel = $state(FALLBACK_MODELS[0].id);
let preferences = $state<Record<string, ReasoningEffort | undefined>>({});
const effort = $derived.by(() => {
	const v = preferences[selectedModel];
	return v && models.find((m) => m.id === selectedModel)?.efforts?.includes(v)
		? v
		: undefined;
});
let accessKey = $state("");
let balance = $state<DadaBalanceInfo | null>(null);
let balanceLoading = $state(false);
let modalOpen = $state(false);

// Each tab owns its requests. Changing the visible thread only changes which
// request the composer controls, never the lifetime of another thread's stream.
const generations = new SvelteMap<
	string,
	{
		controller: AbortController;
		imageSize?: string;
	}
>();
const activeGeneration = $derived(generations.get(activeSessionId));
const isGenerating = $derived(!!activeGeneration);
let balanceAbort: AbortController | null = null;
let scrollRaf = 0;
let renderRaf = 0;
let shouldAutoScroll = $state(true);
let searchOpen = $state(false);
let query = $state("");
let searchField: HTMLInputElement;
let filePicker: HTMLInputElement;
const imageModel = $derived(models.find((m) => /^gpt-image-/i.test(m.id)));
let menu = $state<MenuPosition | null>(null);
const menuSession = $derived(
	menu ? sessions.find((s) => s.id === menu?.id) : undefined,
);
const historyGroups = $derived(sessionGroups(sessions, query));
let folded = $state<Record<string, boolean>>({ archive: true });
let notice = $state("");
let noticeTimer: ReturnType<typeof setTimeout>;

function notifyHistory(message: string) {
	clearTimeout(noticeTimer);
	notice = message;
	noticeTimer = setTimeout(() => {
		notice = "";
	}, 2300);
}
function storeHistory(next: DadaSession[]) {
	if (!saveSessions(next, true)) {
		notifyHistory("本机存储空间不足，未保存更改。");
		return false;
	}
	sessions = next;
	return true;
}
function changeSession(id: string, patch: Partial<DadaSession>) {
	return storeHistory(
		sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)),
	);
}

function openMenu(event: MouseEvent, id: string) {
	event.preventDefault();
	const target = event.currentTarget as HTMLElement;
	const rect = target.getBoundingClientRect();
	const point =
		event.type === "contextmenu" && (event.clientX || event.clientY);
	if (point)
		target
			.querySelector<HTMLElement>(".dada-history-main")
			?.focus({ preventScroll: true });
	menu = {
		id,
		x: point ? event.clientX : rect.right - 18,
		y: point ? event.clientY : rect.bottom + 3,
	};
}

function performAction(op: Operation, value = "") {
	const session = menuSession;
	menu = null;
	if (!session) return;
	const id = session.id;
	switch (op) {
		case "rename":
			editingSessionId = id;
			editingTitle = session.title;
			return;
		case "delete":
			deleteSession(id);
			return;
		case "open":
			openChatWindow(id);
			return;
		case "copy":
			void copyText(value).then((ok) => {
				if (ok) notifyHistory("已复制");
			});
			return;
		case "unread":
			changeSession(id, { unread: !session.unread });
			return;
		case "pin":
			changeSession(id, { pinned: !session.pinned, archived: false });
			folded.pins = false;
			if (session.pinned && session.group)
				folded[groupKey(session.group.kind, session.group.name)] = false;
			break;
		case "archive":
			if (changeSession(id, { archived: !session.archived, pinned: false })) {
				if (session.archived && session.group)
					folded[groupKey(session.group.kind, session.group.name)] = false;
				notifyHistory(session.archived ? "已取消归档" : "已移至「已归档」");
			}
			break;
		case "section":
		case "project":
			if (
				changeSession(id, {
					group: value ? { kind: op, name: value } : undefined,
					pinned: false,
					archived: false,
				})
			) {
				folded[groupKey(op, value)] = false;
				notifyHistory(value ? "已移至「" + value + "」" : "已移回最近");
			}
			break;
		case "branch": {
			const branch: DadaSession = {
				...createEmptySession(session.model),
				group: session.group,
				title: "分叉 · " + session.title.slice(0, 35),
				messages: session.messages.map((m) => ({
					...m,
					id: createId(m.role === "user" ? "u" : "a"),
					streaming: false,
				})),
			};
			if (storeHistory([branch, ...sessions])) {
				if (branch.group)
					folded[groupKey(branch.group.kind, branch.group.name)] = false;
				selectSession(branch.id);
				notifyHistory("已创建独立分叉");
			}
			break;
		}
	}
}

function syncHistory(event: StorageEvent) {
	if (event.key !== STORAGE_KEYS.sessions || event.storageArea !== localStorage)
		return;
	const next = loadSessions();
	// A different window may be managing the sidebar during an in-flight turn.
	for (const id of generations.keys()) {
		const incoming = next.find((s) => s.id === id);
		const live = sessions.find((s) => s.id === id);
		if (incoming && live) incoming.messages = live.messages;
		else discardGeneration(id);
	}
	if (!next.some((s) => s.id === activeSessionId)) {
		if (!next.length) next.push(createEmptySession(selectedModel));
		activeSessionId = next[0].id;
		inputText = "";
		clearFiles();
	}
	sessions = next;
	if (menu && !next.some((s) => s.id === menu?.id)) menu = null;
}

const suggestions = [
	{ label: "制定计划", icon: "plan" },
	{ label: "学习新知识", icon: "learn" },
	{ label: "编写代码", icon: "code" },
	{ label: "帮我写作", icon: "pen" },
];

let editingSessionId = $state<string | null>(null);
let editingTitle = $state("");
let copiedMsgId = $state<string | null>(null);
let copyDialog: HTMLDialogElement;
let copyArea: HTMLTextAreaElement;
let messageTimer: ReturnType<typeof setTimeout> | undefined;
const codeTimers = new WeakMap<
	HTMLButtonElement,
	ReturnType<typeof setTimeout>
>();
let previewImage = $state<string | null>(null);
let actualSize = $state(false);
let renderedTick = $state(0);
let fileError = $state("");

const isImageModelSelected = $derived(/^gpt-image-/i.test(selectedModel));

const activeSession = $derived(
	sessions.find((s) => s.id === activeSessionId) ?? null,
);
const activeMessages = $derived(activeSession?.messages ?? []);
const isEmptyConversation = $derived(activeMessages.length === 0);

const quota = $derived(quotaView(balance));
const quotaTitle = $derived(
	quota
		? "额度管理，" + quota.label
		: balanceLoading
			? "额度管理，正在查询"
			: "额度管理，暂时无法查询",
);

function resizeTextarea() {
	if (!textareaEl) return;
	textareaEl.style.height = "auto";
	const next = Math.min(textareaEl.scrollHeight, 180);
	textareaEl.style.height = `${Math.max(next, 24)}px`;
}

function scrollToBottom(force = false) {
	if (!scrollEl) return;
	if (force) shouldAutoScroll = true;
	if (!force && !shouldAutoScroll) return;
	if (scrollRaf) cancelAnimationFrame(scrollRaf);
	scrollRaf = requestAnimationFrame(() => {
		if (!scrollEl || !shouldAutoScroll) return;
		scrollEl.scrollTop = scrollEl.scrollHeight;
		scrollRaf = 0;
	});
}

function handleMessagesScroll() {
	if (!scrollEl) return;
	const distanceToBottom =
		scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
	shouldAutoScroll = distanceToBottom < 96;
}

function scheduleRenderTick() {
	if (renderRaf) return;
	renderRaf = requestAnimationFrame(() => {
		renderedTick++;
		renderRaf = 0;
	});
}

function closeSearch() {
	searchOpen = false;
	query = "";
}

async function openSearch() {
	searchOpen = true;
	await tick();
	searchField?.focus({ preventScroll: true });
}

function openImageChat() {
	if (!imageModel) return;
	selectedModel = imageModel.id;
	saveSelectedModel(selectedModel);
	startNewChat();
}

async function fillSuggestion(index: number) {
	inputText = STARTER_PROMPTS[index];
	await tick();
	resizeTextarea();
	textareaEl?.focus({ preventScroll: true });
}

function handleAppKey(event: KeyboardEvent) {
	if (
		event.isComposing ||
		event.key !== "Escape" ||
		event.defaultPrevented ||
		menu ||
		modalOpen ||
		previewImage ||
		fileDialog?.open ||
		copyDialog?.open
	)
		return;
	if (editingSessionId) cancelRename();
	else if (searchOpen) closeSearch();
	else mobileDrawerOpen = false;
}

function formatSessionTime(ts: number): string {
	const diff = Date.now() - ts;
	if (diff < 60_000) return "刚刚";
	if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
	if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
	const d = new Date(ts);
	return `${d.getMonth() + 1}/${d.getDate()}`;
}

async function refreshBalance(keyOverride?: string) {
	balanceAbort?.abort();
	const controller = new AbortController();
	balanceAbort = controller;
	balanceLoading = true;
	const targetKey = keyOverride !== undefined ? keyOverride : accessKey;

	try {
		const info = await fetchBalance(targetKey, controller.signal);
		if (controller.signal.aborted) return;
		balance = info;

		if (info.models && info.models.length > 0) {
			models = info.models;
			if (!models.some((m) => m.id === selectedModel)) {
				selectedModel =
					info.defaultModel && models.some((m) => m.id === info.defaultModel)
						? info.defaultModel
						: models[0].id;
				saveSelectedModel(selectedModel);
			}
		}
	} catch (err) {
		if (controller.signal.aborted) return;
		balance = {
			mode: targetKey ? "key" : "free",
			valid: !targetKey,
			freeLimit: DEFAULT_FREE_DAILY_LIMIT,
			freeRemaining: DEFAULT_FREE_DAILY_LIMIT,
			error:
				err instanceof Error ? err.message : "无法连接到后端代理，请稍后再试",
		};
	} finally {
		if (!controller.signal.aborted) {
			balanceLoading = false;
		}
	}
}

async function handleApplyKey(newKey: string) {
	const cleaned = newKey.trim().toUpperCase();
	if (!cleaned) return;
	await refreshBalance(cleaned);
	if (balance?.mode === "key" && balance?.valid) {
		accessKey = cleaned;
		saveAccessKey(cleaned);
	} else {
		// 校验未通过时仍保留在输入框供用户核对，不覆盖已生效密钥
	}
}

function handleClearKey() {
	accessKey = "";
	saveAccessKey("");
	void refreshBalance("");
}

function startNewChat() {
	closeSearch();
	clearFiles();
	const existingEmpty = sessions.find(
		(s) => !s.messages.length && !s.referenceImages?.length,
	);
	if (existingEmpty) {
		activeSessionId = existingEmpty.id;
	} else {
		const fresh = createEmptySession(selectedModel);
		sessions = sortSessions([fresh, ...sessions]);
		activeSessionId = fresh.id;
		saveSessions(sessions);
	}
	saveActiveSessionId(activeSessionId);
	mobileDrawerOpen = false;
	shouldAutoScroll = true;
	inputText = "";
	void tick().then(() => {
		resizeTextarea();
		textareaEl?.focus({ preventScroll: true });
	});
}

function selectSession(id: string) {
	closeSearch();
	if (editingSessionId === id) return;
	const target = sessions.find((s) => s.id === id);
	if (!target) return;
	if (target.unread) changeSession(id, { unread: false });
	if (id !== activeSessionId) {
		clearFiles();
		inputText = "";
		if (target.model && models.some((m) => m.id === target.model))
			handleModelChange(target.model);
	}
	activeSessionId = id;
	saveActiveSessionId(id);
	mobileDrawerOpen = false;
	shouldAutoScroll = true;
	void tick().then(() => scrollToBottom(true));
}

function selectTitle(input: HTMLInputElement) {
	input.focus();
	input.select();
}

function commitRename(id: string) {
	if (editingSessionId !== id) return;
	const nextTitle = editingTitle.trim();
	if (nextTitle) changeSession(id, { title: nextTitle });
	editingSessionId = null;
}

function cancelRename() {
	editingSessionId = null;
}

function deleteSession(id: string) {
	const nextList = sessions.filter((s) => s.id !== id);
	if (!nextList.some((s) => !s.archived))
		nextList.unshift(createEmptySession(selectedModel));
	if (!storeHistory(nextList)) return;
	discardGeneration(id);
	if (activeSessionId === id) {
		clearFiles();
		inputText = "";
		activeSessionId = (nextList.find((s) => !s.archived) ?? nextList[0]).id;
		saveActiveSessionId(activeSessionId);
		void tick().then(() => scrollToBottom(true));
	}
}

function toggleSidebar() {
	if (typeof window !== "undefined" && window.innerWidth < 860) {
		mobileDrawerOpen = !mobileDrawerOpen;
	} else {
		sidebarCollapsed = !sidebarCollapsed;
		saveSidebarCollapsed(sidebarCollapsed);
	}
}

function stopGeneration() {
	// Let the request's catch/finally save its partial response before unlocking.
	activeGeneration?.controller.abort();
}

function discardGeneration(id: string) {
	const request = generations.get(id);
	if (!request) return;
	generations.delete(id);
	request.controller.abort();
}

let attachments = $state<Attachment[]>([]);
const pinned = $derived(
	isImageModelSelected ? (activeSession?.referenceImages ?? []) : [],
);
const draftFiles = $derived([...pinned, ...attachments]);
const hasReference = $derived(
	isImageModelSelected && draftFiles.some((f) => f.image),
);
let reading = $state(false);
let batch = 0;
let fileDialog: HTMLDialogElement;
let previewText = $state<Attachment | null>(null);
let pages = $state.raw<string[]>([]);
let page = $state(0);
let previewIndex = -1;
// Retain the full workbook only while editing this particular chip.
let draftBooks = new WeakMap<Attachment, string>();
const campus = $derived(selectedModel === "deepseek-v4.1-flash");
const workbookLimit = $derived(
	campus ? 96000 : isImageModelSelected ? 3200 : 15000,
);
function attachmentWarning(files: Attachment[]) {
	if (files.length > 4) return "每条消息最多添加 4 个附件，含固定参考图。";
	if (
		files.some((f) => f.image) &&
		!selectedModel.startsWith("gpt-") &&
		!campus
	)
		return "查看图片请切换到 DeepSeek 或 GPT 模型。";
	if (
		!isImageModelSelected &&
		files.some((f) => f.image?.startsWith("data:image/webp;"))
	)
		return "请切回生图模型使用这张参考图，或移除后重新上传。";
	const books = files.filter((f) => f.workbook);
	const large = books.find((f) => (f.text?.length ?? 0) > workbookLimit);
	if (large)
		return `${large.name} 共 ${large.text?.length} 字符，单次最多 ${workbookLimit}。点击附件选择要发送的部分。`;
	if (books.reduce((n, f) => n + (f.text?.length ?? 0), 0) > workbookLimit)
		return `多份表格合计超过 ${workbookLimit} 字符，请分开发送。`;
	return "";
}
const fileWarning = $derived(attachmentWarning(draftFiles));

function togglePin(index: number, remove = false) {
	const file = draftFiles[index];
	if (index < pinned.length) {
		const rest = pinned.filter((_, i) => i !== index);
		if (!changeSession(activeSessionId, { referenceImages: rest })) return;
		if (!remove) attachments = [file, ...attachments];
	} else {
		const next = attachments.filter((_, i) => i !== index - pinned.length);
		if (
			!remove &&
			!changeSession(activeSessionId, {
				model: selectedModel,
				referenceImages: [...pinned, file],
			})
		)
			return;
		attachments = next;
	}
	fileError = "";
}

async function useReference(
	url: string,
	image: HTMLImageElement,
	model?: string,
) {
	if (!imageModel || isGenerating || reading) return;
	if (!isImageModelSelected) {
		const original = models.find(
			(m) => m.id === model && m.id.startsWith("gpt-image-"),
		);
		handleModelChange(original?.id ?? imageModel.id);
	}
	if (draftFiles.some((f) => f.image === url)) {
		textareaEl?.focus();
		return;
	}
	if (draftFiles.length >= 4) {
		fileError = "每条消息最多添加 4 个附件，含固定参考图。";
		return;
	}
	if (
		!/^data:image\/(webp|jpeg|png);base64,/.test(url) ||
		!image.naturalWidth
	) {
		fileError = "暂时无法读取这张图片，请重新上传。";
		return;
	}
	const turn = ++batch;
	reading = true;
	fileError = "";
	try {
		// Keep generated WebP pixels intact. Oversized images use the same
		// bounded conversion as clipboard and file inputs.
		const reference =
			url.startsWith("data:image/webp;") && url.length <= 1500000
				? {
						name: "参考图.webp",
						image: url,
						aspect: image.naturalWidth / image.naturalHeight,
					}
				: await readAttachment(
						new File([await (await fetch(url)).blob()], "参考图.jpg", {
							type: "image/jpeg",
						}),
					);
		if (turn !== batch) return;
		attachments = [...attachments, reference];
		await tick();
		if (turn === batch) textareaEl?.focus({ preventScroll: true });
	} catch {
		if (turn === batch) fileError = "无法读取参考图，请重新上传。";
	} finally {
		if (turn === batch) reading = false;
	}
}

function openFile(file: Attachment, i: number, editing: boolean) {
	if (file.image) {
		previewImage = file.image;
		return;
	}
	pages = [];
	page = 0;
	previewIndex = i - pinned.length;
	if (editing && file.workbook && file.text) {
		try {
			const original = draftBooks.get(file) ?? file.text;
			pages = splitWorkbook(original, workbookLimit);
			page = Math.max(0, pages.indexOf(file.text));
		} catch (err) {
			fileError = err instanceof Error ? err.message : "无法拆分表格。";
			return;
		}
	}
	previewText = file;
	fileDialog.showModal();
}

function usePage() {
	const file = attachments[previewIndex];
	if (file?.text && file === previewText && pages[page]) {
		const original = draftBooks.get(file) ?? file.text;
		attachments[previewIndex] = { ...file, text: pages[page] };
		draftBooks.set(attachments[previewIndex], original);
		fileError = "";
	}
	fileDialog.close();
}

function clearFiles() {
	batch++;
	draftBooks = new WeakMap();
	attachments = [];
	reading = false;
	fileError = "";
}

async function addFiles(files: File[]) {
	if (isGenerating || reading || !files.length) return;
	if (files.length + draftFiles.length > 4) {
		fileError = "每条消息最多添加 4 个附件";
		return;
	}
	const turn = ++batch;
	reading = true;
	fileError = "";
	const errors: string[] = [];
	for (const file of files) {
		try {
			const item = await readAttachment(file);
			if (turn !== batch) return;
			if (
				attachments.reduce(
					(sum, f) => sum + (f.workbook ? 0 : f.text?.length || 0),
					item.workbook ? 0 : item.text?.length || 0,
				) > 15000
			)
				throw Error("附件文字合计不能超过 15000 字");
			attachments = [...attachments, item];
		} catch (err) {
			if (turn !== batch) return;
			errors.push(
				file.name.slice(-35) +
					" · " +
					(err instanceof Error && err.name === "Error"
						? err.message
						: "无法读取，请另存后再试"),
			);
		}
	}
	fileError = errors.join("  ");
	reading = false;
}

function handleFileDrop(event: DragEvent) {
	if (!event.dataTransfer?.types.includes("Files")) return;
	event.preventDefault();
	if (event.type === "drop")
		void addFiles(Array.from(event.dataTransfer.files));
}

const resumeWords =
	/^(?:请)?(?:继续(?:生成|回答|写)?|重试|重新生成|接着写)[！!。.]?$/;
const imageStatusQuery =
	/^(?:还没好(?:吗|么)?|好了(?:吗|么)|画好了吗|生成好了吗|还要多久|进度如何)[？?！!。]*$/;
function imageInterrupted(msg: DadaMessage) {
	return (
		msg.model?.startsWith("gpt-image-") &&
		!msg.streaming &&
		!msg.images?.length &&
		!msg.content.trim()
	);
}
function interruptedTurn(text: string) {
	if (attachments.length || !resumeWords.test(text)) return;
	for (let i = activeMessages.length - 1; i > 0; i -= 2) {
		const reply = activeMessages[i];
		const original = activeMessages[i - 1];
		if (
			reply.role !== "assistant" ||
			reply.model !== selectedModel ||
			!(reply.error || reply.truncated || imageInterrupted(reply)) ||
			original.role !== "user"
		)
			return;
		// In older chats a status question could itself have been sent as an
		// image prompt while the first generation still held the key.
		if (
			isImageModelSelected &&
			i > 1 &&
			imageStatusQuery.test(original.content.trim())
		)
			continue;
		if (
			original.attachments?.length ||
			!resumeWords.test(original.content.trim())
		)
			return original;
	}
}

async function sendPrompt(overrideText?: string) {
	const draft = draftFiles;
	const text =
		(overrideText ?? inputText).trim() ||
		(draft.length && !isImageModelSelected ? "请分析这些附件。" : "");
	if (!text || isGenerating || reading || fileWarning) return;
	if (
		isImageModelSelected &&
		!attachments.length &&
		imageStatusQuery.test(text) &&
		interruptedTurn("重试")
	) {
		notifyHistory("上次未收到图片。点「重新生成」可使用原来的描述。");
		return;
	}
	const recovery = interruptedTurn(text);
	if (
		recovery?.referenceCount &&
		recovery.attachments?.filter((f) => f.image).length !==
			recovery.referenceCount
	) {
		fileError = "本地记录缺少原参考图，请重新添加图片和修改要求。";
		return;
	}
	const files = recovery ? (recovery.attachments ?? []) : draft;
	if (recovery && attachmentWarning(files)) {
		fileError = "原附件超出当前模型的限制，请重新选择附件。";
		return;
	}
	const workbooks = campus
		? files.flatMap((f) =>
				f.workbook && f.text ? [{ name: f.name, text: f.text }] : [],
			)
		: [];
	const prior = activeMessages.at(-1)?.content.trim();
	const continuing = recovery && prior && /继续|接着/.test(text);
	const payloadText = [
		recovery ? recovery.content : text,
		...files
			.filter((f) => f.text && !(campus && f.workbook))
			.map(
				(f) =>
					"【附件 " +
					JSON.stringify(f.name) +
					"】\n" +
					f.text +
					"\n【附件结束】",
			),
	].join("\n\n");
	if (
		(files.length || isImageModelSelected) &&
		payloadText.length > (isImageModelSelected ? 4000 : 16000)
	) {
		fileError = isImageModelSelected
			? "生图提示和附件文字合计限 4000 字，请精简后重试。"
			: "消息与附件合计过长，请精简后重试。";
		return;
	}
	const pictures = files.flatMap((f) => (f.image ? [f.image] : []));
	const referenceAspect = isImageModelSelected
		? files.find((f) => f.image)?.aspect
		: undefined;
	clearFiles();
	if (overrideText === undefined) {
		inputText = "";
	}
	let currentSession = sessions.find((s) => s.id === activeSessionId);
	if (!currentSession) {
		currentSession = createEmptySession(selectedModel);
		sessions = [currentSession, ...sessions];
		activeSessionId = currentSession.id;
	}

	const now = Date.now();
	const userMsg: DadaMessage = {
		id: createId("u"),
		role: "user",
		content: text,
		attachments: !recovery && draft.length ? draft : undefined,
		referenceCount:
			!recovery && isImageModelSelected && pictures.length
				? pictures.length
				: undefined,
		createdAt: now,
	};
	const assistantMsgId = createId("a");
	const assistantMsg: DadaMessage = {
		id: assistantMsgId,
		role: "assistant",
		content: "",
		reasoning: "",
		model: selectedModel,
		createdAt: now + 1,
		streaming: true,
	};

	const isFirstMessage = currentSession.messages.length === 0;
	const targetSessionId = currentSession.id;
	const controller = new AbortController();
	const drawing = isImageModelSelected;
	const requestKey = accessKey;
	generations.set(targetSessionId, {
		controller,
		imageSize: drawing
			? resolveImageSize(payloadText, referenceAspect).size.replace("x", " × ")
			: undefined,
	});

	sessions = sortSessions(
		sessions.map((s) =>
			s.id === targetSessionId
				? {
						...s,
						title: isFirstMessage ? generateTitleFromPrompt(text) : s.title,
						model: selectedModel,
						updatedAt: now,
						messages: [...s.messages, userMsg, assistantMsg],
					}
				: s,
		),
	);
	saveSessions(sessions);
	saveActiveSessionId(targetSessionId);

	void tick().then(() => {
		if (activeSessionId !== targetSessionId) return;
		resizeTextarea();
		scrollToBottom(true);
	});

	const messages = currentSession.messages;
	const historyPayload = messages
		.slice(
			0,
			recovery
				? messages.findIndex((m) => m.id === recovery.id)
				: messages.length,
		)
		.filter((m) => !m.localFile && !m.error && m.content.trim().length > 0)
		.map(({ role, content }) => ({ role, content }))
		.slice(-19);
	// Rebuild a failed turn from the original input. Never send hidden reasoning
	// or copy previous attachments into an unrelated follow-up.
	const room = (isImageModelSelected ? 4000 : 16000) - payloadText.length - 50;
	const suffix =
		continuing && prior && room > 0
			? `\n\n上次回答中断，请从以下末尾接着写，不要重复：\n${prior.slice(-Math.min(room, 6000))}`
			: "";
	const lastInput = {
		role: userMsg.role,
		content: payloadText + suffix,
		pictures: pictures.length ? pictures : undefined,
		referenceAspect,
		workbooks: workbooks.length ? workbooks : undefined,
	};
	historyPayload.push(lastInput);
	if (files.length || recovery) {
		let size = historyPayload.reduce((n, m) => n + m.content.length, 0);
		while (size > 16000 && historyPayload.length > 1)
			size -= historyPayload.shift()?.content.length ?? 0;
	}

	let imageTimedOut = false;
	// Leave the Worker time to report its own deadline before giving up on a lost stream.
	const imageTimer = drawing
		? setTimeout(() => {
				imageTimedOut = true;
				controller.abort();
			}, 165_000)
		: undefined;

	let accContent = "";
	let accReasoning = "";
	let accImages: string[] = [];

	const patchAssistant = (patch: Partial<DadaMessage>) => {
		if (generations.get(targetSessionId)?.controller !== controller) return;
		// The placeholder is created with the question. Record delivery when the reply ends.
		if (patch.streaming === false) patch.createdAt = Date.now();
		const visible = activeSessionId === targetSessionId;
		const completedAway =
			!visible &&
			patch.streaming === false &&
			!controller.signal.aborted &&
			!patch.error;
		sessions = sessions.map((s) =>
			s.id === targetSessionId
				? {
						...s,
						unread: completedAway || s.unread,
						messages: s.messages.map((m) =>
							m.id === assistantMsgId ? { ...m, ...patch } : m,
						),
					}
				: s,
		);
		if (visible) {
			if (patch.content !== undefined) scheduleRenderTick();
			scrollToBottom();
		}
	};

	try {
		const canRetry = campus && requestKey && balance?.unlimitedDeepSeek;
		const request: Parameters<typeof streamChat>[0] = {
			messages: drawing ? [lastInput] : historyPayload,
			reasoningEffort: effort,
			model: selectedModel,
			accessKey: requestKey,
			signal: controller.signal,
			onContentDelta: (delta) => {
				accContent += delta;
				patchAssistant({ content: accContent });
			},
			onReasoningDelta: (delta) => {
				accReasoning += delta;
				patchAssistant({ reasoning: accReasoning });
			},
			onImages: (imgs) => {
				accImages = [...accImages, ...imgs];
				patchAssistant({ images: accImages });
			},
		};
		const finish = await streamChat(request).catch((error) => {
			if (
				!canRetry ||
				controller.signal.aborted ||
				accContent.trim() ||
				accImages.length ||
				!(
					error instanceof Error &&
					(error instanceof TypeError ||
						/连接中断|回复中断/.test(error.message))
				)
			)
				throw error;
			accReasoning = "";
			patchAssistant({ reasoning: "连接中断，正在带原问题重新请求…" });
			return streamChat(request);
		});
		patchAssistant({
			streaming: false,
			content: accContent,
			reasoning: accReasoning,
			images: accImages.length > 0 ? accImages : undefined,
			truncated: finish === "length",
			error:
				finish === "complete" && !accContent.trim() && !accImages.length
					? "模型未返回正文，请重试或要求先给出结论。"
					: undefined,
		});
	} catch (err) {
		if (controller.signal.aborted) {
			patchAssistant({
				streaming: false,
				content: accContent,
				reasoning: drawing ? "" : accReasoning,
				images: accImages.length > 0 ? accImages : undefined,
				error:
					drawing && !accImages.length
						? imageTimedOut
							? "生图连接超时，未收到图片。可用原描述重试。"
							: "已停止等待，未收到图片。"
						: undefined,
			});
		} else {
			const msg = err instanceof Error ? err.message : "发送失败，请稍后重试。";
			patchAssistant({
				streaming: false,
				content: accContent,
				reasoning: accReasoning,
				images: accImages.length > 0 ? accImages : undefined,
				error: msg,
			});
		}
	} finally {
		clearTimeout(imageTimer);
		if (generations.get(targetSessionId)?.controller === controller) {
			generations.delete(targetSessionId);
			saveSessions(sessions);
			if (requestKey === accessKey) {
				if (
					(accContent.length > 0 || accImages.length > 0) &&
					!requestKey &&
					balance?.mode === "free" &&
					typeof balance.freeRemaining === "number"
				) {
					balance = {
						...balance,
						freeRemaining: Math.max(0, balance.freeRemaining - 1),
						freeUsed: (balance.freeUsed ?? 0) + 1,
					};
				}
				void refreshBalance();
				setTimeout(() => void refreshBalance(), 800);
			}
		}
	}
}

function handleComposerKeydown(event: KeyboardEvent) {
	if (event.isComposing || event.keyCode === 229) return;
	if (event.key === "Enter" && !event.shiftKey) {
		event.preventDefault();
		void sendPrompt();
	}
}

async function copyText(text: string): Promise<boolean> {
	if (!text) return false;
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		// Some embedded browsers expose the Clipboard API but block writes.
		const focused = document.activeElement;
		const ta = document.createElement("textarea");
		ta.value = text;
		ta.readOnly = true;
		ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
		document.body.appendChild(ta);
		try {
			ta.focus({ preventScroll: true });
			ta.select();
			ta.setSelectionRange(0, text.length);
			if (document.execCommand("copy")) return true;
		} catch {
			// Use the selected, read-only original below.
		} finally {
			ta.remove();
			if (focused instanceof HTMLElement)
				focused.focus({ preventScroll: true });
		}
		copyArea.value = text;
		copyDialog.showModal();
		copyArea.focus({ preventScroll: true });
		copyArea.select();
		copyArea.setSelectionRange(0, text.length);
		return false;
	}
}

async function copyMessage(msg: DadaMessage) {
	if (!msg.content) return;
	clearTimeout(messageTimer);
	copiedMsgId = null;
	const ok = await copyText(msg.content);
	if (ok) {
		copiedMsgId = msg.id;
		messageTimer = setTimeout(() => {
			if (copiedMsgId === msg.id) copiedMsgId = null;
		}, 1800);
	}
}

async function handleMessagesClick(event: MouseEvent) {
	const target = event.target;
	if (!(target instanceof Element)) return;
	const plot = target.closest(".dada-plot-zoom")?.querySelector("img");
	if (plot) {
		actualSize = false;
		previewImage = plot.src;
		return;
	}
	const copyBtn = target.closest<HTMLButtonElement>(".dada-code-copy");
	if (!copyBtn) return;
	const rawCode = copyBtn
		.closest(".dada-codeblock")
		?.querySelector(".dada-code")?.textContent;
	if (!rawCode) return;
	clearTimeout(codeTimers.get(copyBtn));
	copyBtn.setAttribute("aria-label", "复制代码");
	copyBtn.classList.remove("dada-copied");
	const ok = await copyText(rawCode);
	if (ok) {
		copyBtn.setAttribute("aria-label", "复制成功");
		copyBtn.classList.add("dada-copied");
		codeTimers.set(
			copyBtn,
			setTimeout(() => {
				copyBtn.setAttribute("aria-label", "复制代码");
				copyBtn.classList.remove("dada-copied");
				codeTimers.delete(copyBtn);
			}, 1800),
		);
	}
}

function openQuota() {
	mobileDrawerOpen = false;
	modalOpen = true;
	if (!balanceLoading) void refreshBalance();
}
function handleModelChange(id: string) {
	selectedModel = id;
	saveSelectedModel(selectedModel);
}

function openPreview(dialog: HTMLDialogElement) {
	dialog.showModal();
}

function currentModelLabel(modelId?: string): string {
	if (!modelId) return "哒哒";
	return models.find((m) => m.id === modelId)?.label || modelId;
}

function renderMsg(content: string, _tick: number): string {
	return renderMarkdown(content);
}

onMount(() => {
	sidebarCollapsed = loadSidebarCollapsed();
	accessKey = loadAccessKey();
	const storedModel = loadSelectedModel();
	if (storedModel) selectedModel = storedModel;

	const loaded = loadSessions();
	if (loaded.length > 0) {
		sessions = loaded;
		const linked = new URLSearchParams(location.hash.slice(1)).get("chat");
		const savedActive = linked ?? loadActiveSessionId();
		if (linked && loaded.some((s) => s.id === linked)) {
			history.replaceState(
				history.state,
				"",
				location.pathname + location.search,
			);
			saveActiveSessionId(linked);
			if (loaded.some((s) => s.id === linked && s.unread))
				changeSession(linked, { unread: false });
		}
		activeSessionId = loaded.some((s) => s.id === savedActive)
			? savedActive
			: loaded[0].id;
	} else {
		const initial = createEmptySession(selectedModel);
		sessions = [initial];
		activeSessionId = initial.id;
	}

	void tick().then(() => scrollToBottom(true));
	void refreshBalance();
	preloadKatex(() => {
		renderedTick++;
		void tick().then(() => scrollToBottom());
	});

	return () => {
		if (generations.size) saveSessions(sessions);
		for (const id of generations.keys()) discardGeneration(id);
		balanceAbort?.abort();
		if (scrollRaf) cancelAnimationFrame(scrollRaf);
		if (renderRaf) cancelAnimationFrame(renderRaf);
		clearTimeout(noticeTimer);
		clearTimeout(messageTimer);
	};
});
function sentTime(at: number) {
	if (!Number.isFinite(at)) return null;
	const date = new Date(at);
	if (!Number.isFinite(date.getTime())) return null;
	const pad = (n: number) => String(n).padStart(2, "0");
	return {
		iso: date.toISOString(),
		full: date.toLocaleString("zh-CN", { hour12: false }),
		short: pad(date.getHours()) + ":" + pad(date.getMinutes()),
	};
}
</script>

{#snippet messageTime(msg:DadaMessage)}
	{@const stamp=sentTime(msg.createdAt)}
	{#if stamp}
		<time datetime={stamp.iso} title={stamp.full}>{stamp.short}</time>
	{/if}
{/snippet}

{#snippet copyControl(msg:DadaMessage)}
	{@const label=msg.role==="user"?"复制消息":"复制整条回复"}
	<button
		type="button"
		class="dada-msg-action-btn"
		title={label}
		aria-label={copiedMsgId===msg.id?"复制成功":label}
		aria-live="polite"
		onclick={() => void copyMessage(msg)}
	>
		<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
			{#if copiedMsgId === msg.id}
				<path d="M5 12l5 5L20 7" />
			{:else}
				<rect x="9" y="9" width="13" height="13" rx="3" />
				<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
			{/if}
		</svg>
	</button>
{/snippet}

{#snippet icon(name: string)}
	<svg class="dada-glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
		{#if name === "sidebar"}
			<rect x="2.5" y="3.5" width="19" height="17" rx="4"/><path d="M9 4v16"/>
		{:else if name === "new"}
			<path d="M12 4H7a4 4 0 0 0-4 4v9a4 4 0 0 0 4 4h9a4 4 0 0 0 4-4v-4M17 3.4a2.3 2.3 0 0 1 3.4 3.2l-8.1 8-4 1.1 1-4z"/>
		{:else if name === "search"}
			<circle cx="10.5" cy="10.5" r="7.2"/><path d="m16 16 5 5"/>
		{:else if name === "image"}
			<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="1.6"/><path d="m3.5 17 4.3-4a2 2 0 0 1 2.8 0l1.5 1.4m-3 3.1 6.5-6.5a2 2 0 0 1 2.8 0l2.6 2.7"/>
		{:else if name === "close"}
			<path d="m6 6 12 12M18 6 6 18"/>
		{:else if name === "down"}
			<path d="M12 3.5v17m-7-7 7 7 7-7"/>
		{:else if name === "chevron"}
			<path d="m6.5 9 5.5 5.5L17.5 9"/>
		{:else if name === "plus"}
			<path d="M12 4v16M4 12h16"/>
		{:else if name === "download"}
			<path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>
		{:else if name === "file"}
			<path d="M5 3h9l5 5v13H5zM14 3v6h5"/>
		{:else if name === "plan"}
			<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4m8-4v4M3 10h18m-12 5 2 2 4-4"/>
		{:else if name === "learn"}
			<path d="m2 9 10-5 10 5-10 5zM6 11v5c2.5 3.5 9.5 3.5 12 0v-5m4-2v7"/>
		{:else if name === "code"}
			<path d="m7 7-5 5 5 5m10-10 5 5-5 5m-3-14-4 18"/>
		{:else if name === "pen"}
			<path d="M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/>
		{/if}
	</svg>
{/snippet}


<div class="dada-shell" class:dada-sidebar-collapsed={sidebarCollapsed}>
	{#if mobileDrawerOpen}
		<div
			class="dada-drawer-backdrop"
			role="presentation"
			onclick={() => {
				mobileDrawerOpen = false;
			}}
		></div>
	{/if}

	<aside
		class="dada-sidebar"
		class:dada-drawer-open={mobileDrawerOpen}
		aria-label="历史会话栏"
	>
		<div class="dada-sidebar-inner">
			<div class="dada-sidebar-top">
				<a class="dada-brand" href="/" data-no-swup title="首页" aria-label="哒哒首页">
					<svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round">
						<path d="M4 13a9 9 0 0 1 9-9h6a9 9 0 0 1 9 9v3a9 9 0 0 1-9 9h-6l-7 4 1-7a9 9 0 0 1-3-6z"/>
						<path d="M12 13v3m8-3v3" stroke-width="3" stroke-linecap="round"/>
					</svg>
					哒哒
				</a>
				<button type="button" class="dada-icon-btn" title="收起侧栏" aria-label="收起侧栏" onclick={toggleSidebar}>
					{@render icon("sidebar")}
				</button>
			</div>
			<div class="dada-tools">
				<button type="button" class="dada-nav-btn dada-new-chat-btn" onclick={startNewChat}>
					{@render icon("new")}新聊天
				</button>
				{#if searchOpen}
					<div class="dada-search">
						{@render icon("search")}
						<input type="text" aria-label="搜索聊天" placeholder="搜索聊天" bind:value={query} bind:this={searchField} />
						<button class="dada-icon-btn" type="button" aria-label="关闭搜索" onclick={closeSearch}>
							{@render icon("close")}
						</button>
					</div>
				{:else}
					<button type="button" class="dada-nav-btn" onclick={openSearch}>
						{@render icon("search")}搜索聊天
					</button>
				{/if}
				{#if imageModel}
					<button type="button" class="dada-nav-btn" onclick={openImageChat}>
						{@render icon("image")}创作图片
					</button>
				{/if}
			</div>
			<nav class="dada-history-list" aria-label="会话列表">
				{#each historyGroups as group (group.id)}
					{#if group.id==="recent" || group.id==="search"}
						<div class="dada-history-label">{group.label}</div>
					{:else}
						<button type="button" class="dada-history-label fold-group" aria-expanded={!folded[group.id]} onclick={()=>folded[group.id]=!folded[group.id]}>
							{#if group.icon}<SessionIcon name={group.icon==="project"?"folder":group.icon}/>{/if}
							<span>{group.label}</span>
							<SessionIcon name={folded[group.id]?"right":"down"}/>
						</button>
					{/if}
					{#if !folded[group.id]}
					{#each group.items as session (session.id)}
						<div
							class="dada-history-item"
							class:dada-history-active={session.id === activeSessionId}
							class:menu-target={menu?.id===session.id}
							oncontextmenu={(e)=>{if(editingSessionId!==session.id)openMenu(e,session.id)}}
						>
							{#if editingSessionId === session.id}
								<input
									class="dada-rename-input" use:selectTitle
									type="text" bind:value={editingTitle} maxlength="40" aria-label="重命名会话"
									onblur={() => commitRename(session.id)}
									onkeydown={(e) => {
										if (e.isComposing) return;
										if (e.key === "Enter") commitRename(session.id);
										else if (e.key === "Escape") {
											e.stopPropagation();
											cancelRename();
										}
									}}
								/>
							{:else}
								<button
									type="button"
									class="dada-history-main"
									aria-current={session.id === activeSessionId ? "true" : undefined}
									title={session.title + " · " + formatSessionTime(session.updatedAt)}
									onclick={() => selectSession(session.id)}
									onkeydown={(e)=>{if(e.key==="ContextMenu"||(e.shiftKey&&e.key==="F10")){e.preventDefault();e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(".dada-mini-btn")?.click()}}}
								>
									{#if session.unread}<span class="unread-dot" role="img" aria-label="未读"></span>{/if}
									<span class="dada-history-title">{session.title}</span>
									{#if session.pinned || (session.archived&&query.trim())}
										<span class="session-state"><SessionIcon name={session.pinned?"pin":"archive"}/></span>
									{/if}
								</button>
								<div class="dada-history-actions">
									<button type="button" class="dada-mini-btn" title="更多操作" aria-label={"更多操作 · "+session.title}
										aria-haspopup="dialog" aria-expanded={menu?.id===session.id} onclick={(e)=>openMenu(e,session.id)}>
										<SessionIcon name="more"/>
									</button>
								</div>
							{/if}
						</div>
					{:else}
						<p class="dada-history-empty">{query.trim() ? "没有匹配的聊天" : "暂无聊天记录"}</p>
					{/each}
					{/if}
				{/each}
			</nav>

		</div>
	</aside>
	{#if menu && menuSession}
		<SessionMenu session={menuSession} {sessions} anchor={menu} act={performAction} close={()=>menu=null}/>
	{/if}
	{#if notice}<div role="status" class="history-notice">{notice}</div>{/if}

	<section class="dada-main" aria-label="哒哒对话工作区">
		<div class="dada-topbar">
			<button type="button" class="dada-icon-btn dada-topbar-toggle" title="打开侧栏" aria-label="打开或切换会话栏" onclick={toggleSidebar}>
				{@render icon("sidebar")}
			</button>
			<span class="dada-topbar-title">哒哒</span>
			<button type="button" class="dada-icon-btn dada-topbar-new" title="新聊天" aria-label="开始新聊天" onclick={startNewChat}>
				{@render icon("new")}
			</button>
		</div>

		{#if isEmptyConversation}
			<div class="dada-empty-stage">
				<div class="dada-empty-inner">
					<h1 class="dada-greeting">{isImageModelSelected ? "想创作什么样的图片？" : "今天想聊些什么？"}</h1>
					<div class="dada-composer-wrap">
						{@render composerBox()}
					</div>
					{#if !isImageModelSelected}
						<div class="dada-starters" class:dada-has-draft={!!inputText.trim()} aria-label="快捷提问建议">
							{#each suggestions as suggestion, index}
								<button class="dada-starter-chip" type="button" title={STARTER_PROMPTS[index]} onclick={() => void fillSuggestion(index)}>
									{@render icon(suggestion.icon)}{suggestion.label}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			</div>
		{:else}

			<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
			<div
				class="dada-messages-scroll"
				bind:this={scrollEl}
				onscroll={handleMessagesScroll}
				onclick={handleMessagesClick}
			>
				<div class="dada-messages-list">
					{#each activeMessages as msg (msg.id)}
						{#if msg.role === "user"}
							<div class="dada-msg-row dada-msg-user">
                                {#if msg.attachments?.length}{@render attachmentList(msg.attachments,false)}{/if}
								{#if /\x60{3}(?:py|python3?|html?)\s*\n/i.test(msg.content)}
									<div class="dada-markdown dada-user-code" use:inlineResults={true}>
										{@html renderMsg(msg.content, renderedTick)}
									</div>
								{:else}
									<div class="dada-user-bubble">{msg.content}</div>
								{/if}
								<div class="dada-msg-actions">
									{@render messageTime(msg)}
									{@render copyControl(msg)}
								</div>
							</div>
						{:else}
							{@const drawingImage = msg.model?.startsWith("gpt-image-")}
							{@const messageError = msg.error || (imageInterrupted(msg) ? "上次生图已中断，未收到图片。" : "")}
							<article class="dada-msg-row dada-msg-assistant">
								<div class="dada-assistant-body">
									{#if msg.localFile}
										<div class="dada-filename">{@render icon("file")}{msg.localFile.name}</div>
									{/if}
									{#if msg.reasoning && !drawingImage && !msg.images?.length}
										<details class="dada-reasoning" open={msg.streaming && !msg.content}>
											<summary class="dada-reasoning-summary">
												{msg.streaming && !msg.content ? "正在思考" : "思考过程"}
												{@render icon("chevron")}
											</summary>
											<div class="dada-reasoning-text">{msg.reasoning}</div>
										</details>
									{/if}

									{#if msg.content}
										<div class="dada-markdown" class:dada-streaming={msg.streaming} use:inlineResults={!msg.streaming && !msg.error && !msg.truncated}>
											{@html msg.localFile ? renderCodeBlock(msg.content, msg.localFile.language) : renderMsg(msg.content, renderedTick)}
											{#if msg.streaming}
												<span class="dada-stream-cursor" aria-hidden="true"></span>
											{/if}
										</div>
									{:else if msg.streaming && !(msg.images && msg.images.length > 0)}
										<div class="dada-thinking-dots" role="status" aria-label={drawingImage ? "正在绘制" : "正在思考"}>
											<span></span><span></span><span></span>
											{#if drawingImage}正在绘制 {activeGeneration?.imageSize} 图像…{/if}
										</div>
									{/if}

									{#if msg.images && msg.images.length > 0}
										<div class="dada-image-grid">
											{#each msg.images as imgUrl, idx (idx)}
												<figure class="dada-image-card">
													<button
														type="button"
														class="dada-image-btn"
														aria-label="点击放大预览图片"
														onclick={() => {
															previewImage = imgUrl;
														}}
													>
														<img src={imgUrl} alt="哒哒生成的图片" class="dada-generated-img" onload={() => scrollToBottom()} />
													</button>
													<div class="dada-image-bar">
														{#if imageModel}
															<button type="button" class="dada-use-reference" disabled={isGenerating || reading}
																onclick={(event) => {
																	const img = event.currentTarget.closest("figure")?.querySelector("img");
																	if (img) void useReference(imgUrl, img, msg.model);
																}}>
																{@render icon("image")}用作参考
															</button>
														{/if}
														<a
															class="dada-img-download" aria-label="下载图片" title="下载图片"
															href={imgUrl}
															download={`dada-${msg.id}-${idx + 1}.webp`}
														>
															{@render icon("download")}
														</a>
													</div>
												</figure>
											{/each}
										</div>
									{/if}

									{#if messageError || msg.truncated}
										<div class="dada-msg-error">
											<span>{messageError || (msg.content.trim()
												? "已达到模型的长度上限，回答还没写完。"
												: "模型在给出正文前已达到长度上限。可以要求先给结论，或把问题拆开问。")}</span>
											{#if msg.id===activeMessages.at(-1)?.id && !isGenerating && !reading && interruptedTurn("重试")}
												<button type="button" onclick={()=>void sendPrompt(msg.content.trim()?"继续":"重试")}>
													{msg.content.trim()?"继续回答":"重新生成"}{interruptedTurn("重试")?.attachments?.length?"（带原附件）":""}
												</button>
											{/if}
										</div>
									{/if}

									{#if !msg.streaming}
										<div class="dada-msg-actions">
											{#if msg.content}{@render copyControl(msg)}{/if}
											{@render messageTime(msg)}
											{#if msg.model && !msg.localFile}
												<span class="dada-assistant-model">{currentModelLabel(msg.model)}</span>
											{/if}
										</div>
									{/if}
								</div>
							</article>
						{/if}
					{/each}
				</div>
			</div>

			<div class="dada-composer-dock">
				{#if !shouldAutoScroll}
					<button class="dada-jump" type="button" aria-label="回到最新消息" title="回到最新消息" onclick={() => scrollToBottom(true)}>
						{@render icon("down")}
					</button>
				{/if}
				<div class="dada-composer-wrap">
					{@render composerBox()}
				</div>
			</div>
		{/if}
	</section>

	<KeyQuotaModal
		open={modalOpen}
		{accessKey}
		{balance}
		loading={balanceLoading}
		onClose={() => {
			modalOpen = false;
		}}
		onApplyKey={handleApplyKey}
		onClearKey={handleClearKey}
	/>

	<dialog bind:this={fileDialog} class="file-review" aria-labelledby="file-title" onclose={()=>{previewText=null;pages=[]}}>
  <form method="dialog"><strong id="file-title">{previewText?.name}</strong><button type="submit">关闭</button></form>
  {#if pages.length>1 || (pages.length===1 && previewText?.text!==pages[0])}
   <div class="sheet-actions">
    <select aria-label="选择表格范围" bind:value={page}>
     {#each pages as part,n}
      <option value={n}>{pages.length===1?"完整表格":`第 ${n+1} / ${pages.length} 部分`} · {part.length} 字符</option>
     {/each}
    </select>
    <button type="button" onclick={usePage}>{pages.length===1?"使用完整表格":"使用这部分"}</button>
   </div>
  {/if}
  {#key page}<pre class:sheet={previewText?.workbook}>{pages[page]??previewText?.text}</pre>{/key}
 </dialog>
 <dialog class="dada-copy-dialog" bind:this={copyDialog} aria-labelledby="dada-copy-title" onclose={() => { copyArea.value = ""; }}>
		<form method="dialog">
			<strong id="dada-copy-title">手动复制</strong>
			<button aria-label="关闭">关闭</button>
		</form>
		<p>浏览器未允许自动复制。请长按下方文字选择“复制”，或按 Ctrl+C / ⌘C。</p>
		<textarea bind:this={copyArea} aria-label="待复制原文" readonly spellcheck="false"></textarea>
	</dialog>

	{#if previewImage}
		<dialog
			use:openPreview
			class="dada-lightbox"
			aria-label="图片放大预览"
			onclose={() => { previewImage = null; }}
		>
			<button class="dada-lightbox-backdrop" type="button" aria-label="返回对话" tabindex="-1" onclick={() => { previewImage = null; }}></button>
			{#if previewImage.startsWith("data:image/png;")}
				<div class="dada-plot-scroll">
					<button type="button" class:actualSize aria-label={actualSize ? "适应窗口" : "查看原始尺寸"} onclick={() => { actualSize = !actualSize; }}>
						<img src={previewImage} alt="绘图预览，点击切换原始尺寸" />
					</button>
				</div>
				<a class="dada-lightbox-save" href={previewImage} download="哒哒绘图.png" title="保存绘图" aria-label="保存绘图" data-no-swup>
					{@render icon("download")}
				</a>
			{:else}
				<button type="button" class="dada-lightbox-photo" aria-label="收起图片" onclick={() => { previewImage = null; }}>
					<img src={previewImage} alt="放大预览" class="dada-lightbox-img" />
				</button>
			{/if}
			<button
				type="button"
				class="dada-lightbox-close"
				aria-label="关闭预览"
				onclick={() => {
					previewImage = null;
				}}
			>
				×
			</button>
		</dialog>
	{/if}
</div>

<svelte:window
	onstorage={syncHistory}
	onkeydown={handleAppKey}
	onresize={() => {
		if (window.innerWidth >= 860) mobileDrawerOpen = false;
		resizeTextarea();
		scrollToBottom();
	}}
	ondragover={handleFileDrop}
	ondrop={handleFileDrop}
/>

{#snippet attachmentList(list:Attachment[],editing:boolean)}
 <div class="attachment-list" class:sent={!editing}>
 {#each list as file,i}
  <div class="attachment-chip" class:photo={!!file.image} class:reference={editing && isImageModelSelected && !!file.image}>
   <button class="attachment-open" type="button" title={file.name} aria-label={"预览 "+file.name} onclick={()=>openFile(file,i,editing)}>
    {#if file.image}
     <img alt={file.name} src={file.image} />
    {:else}
     {@render icon("file")}
     <span><strong>{file.name}</strong><small>{file.workbook && file.text?.endsWith("保留各表首行】")?"部分数据 · ":""}{file.text?.length} 字</small></span>
    {/if}
   </button>
   {#if editing}
    {#if isImageModelSelected && file.image}
     <button class="reference-pin" type="button" aria-pressed={i < pinned.length}
      title={i < pinned.length ? "取消固定，仅本次使用" : "在本对话后续生图中继续使用这张参考图"}
      onclick={() => togglePin(i)}>
      <SessionIcon name="pin" />{i < pinned.length ? "已固定" : "固定参考"}
     </button>
    {/if}
    <button class="attachment-remove" type="button" aria-label={"移除 "+file.name} onclick={()=>togglePin(i,true)}>×</button>
   {/if}
  </div>
 {/each}
 </div>
{/snippet}

{#snippet composerBox()}
	<div class="dada-composer-card">
        {#if draftFiles.length}{@render attachmentList(draftFiles,true)}{/if}
		<textarea
			bind:this={textareaEl}
			bind:value={inputText}
			class="dada-textarea"
			rows="1"
			placeholder={isImageModelSelected
				? hasReference ? "描述想改变的场景或细节" : "描述图片，或添加参考图"
				: "有问题，尽管问"}
			aria-label="输入消息"
			oninput={() => { fileError = ""; resizeTextarea(); }}
			onpaste={(event) => {
				const files = event.clipboardData?.files;
                if(files?.length){event.preventDefault();void addFiles(Array.from(files));}
			}}
			onkeydown={handleComposerKeydown}
		></textarea>

		<div class="dada-composer-bar">
			<input hidden type="file" multiple accept={fileTypes} bind:this={filePicker}
                onchange={() => {
                    const files = Array.from(filePicker.files??[]);
                    filePicker.value = "";
                    void addFiles(files);
                }}
            />
            <button class="dada-icon-btn dada-attach" type="button" aria-label="添加附件" title="添加文本、图片、Excel、PPT 或 Word 文档" disabled={isGenerating||reading} onclick={() => filePicker.click()}>
                {@render icon("plus")}
            </button>
            <button type="button" class="dada-icon-btn dada-quota-trigger" title={quotaTitle} aria-label={quotaTitle} onclick={openQuota}>
                <QuotaRing percent={quota?.percent ?? null} />
            </button>
            <ModelPicker {models} selected={selectedModel} defaultId={balance?.defaultModel ?? models[0]?.id} {effort} onSelect={handleModelChange} onEffort={(v)=>{preferences[selectedModel]=v}} />
			{#if isGenerating}
				<button
					type="button"
					class="dada-send-btn dada-stop-btn"
					title="停止生成"
					aria-label="停止生成"
					onclick={stopGeneration}
				>
					<svg viewBox="0 0 24 24" fill="currentColor">
						<rect x="7" y="7" width="10" height="10" rx="2" />
					</svg>
				</button>
			{:else}
				<button
					type="button"
					class="dada-send-btn"
					title="发送消息"
					aria-label="发送消息"
					disabled={reading || !!fileWarning || (!inputText.trim() && (isImageModelSelected || !attachments.length))}
					onclick={() => void sendPrompt()}
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
						<path d="M12 19V5M6 11l6-6 6 6" />
					</svg>
				</button>
			{/if}
		</div>
	</div>
	{#if reading}
   <p role="status" class="dada-composer-alert">正在读取附件…</p>
    {:else if fileError || fileWarning || balance?.unconfigured}
		<p role="alert" class="dada-composer-alert">{fileError || fileWarning || "模型服务暂不可用。"}</p>
	{/if}
{/snippet}

<style>
	.dada-shell {
		--dada-bg: #18191b;
		--dada-panel: #1c1d20;
		--dada-border: rgb(255 255 255 / 9%);
		--dada-text: #f5f5f5;
		--dada-text-dim: #a1a1a7;
		--dada-text-muted: #b4b4b8;
		--body-size: clamp(16px, 10px + .48vw, 22px);
		--thread: clamp(800px, 540px + 25vw, 1180px);
		--rail: clamp(264px, 16.25vw, 416px);
		--gutter: clamp(24px, 4vw, 80px);
		display: flex;
		width: 100%;
		height: 100dvh;
		overflow: hidden;
		background: var(--dada-bg);
		color: var(--dada-text);
		font: 400 var(--body-size)/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
		letter-spacing: normal;
		scrollbar-color: #48494d transparent;
	}
	.dada-shell :global(*) { box-sizing: border-box; scrollbar-width: thin; }
	button, a { cursor: pointer; }
	button, input, textarea, select { font: inherit; color: inherit; }
	button:disabled { cursor: default; }
	.dada-shell :global(:focus-visible) { outline: 2px solid #87baff; outline-offset: -2px; }
	.dada-glyph { width: 1.22em; height: 1.22em; flex: none; }
	.dada-icon-btn, .dada-mini-btn {
		display: inline-grid;
		place-items: center;
		flex: none;
		width: 2.2em;
		height: 2.2em;
		border-radius: .6em;
	}
	.dada-icon-btn:hover, .dada-mini-btn:hover, .dada-nav-btn:hover {
		background: rgb(255 255 255 / 6%);
	}

	/* Conversation list */
	.dada-sidebar {
		width: var(--rail);
		flex: none;
		background: var(--dada-panel);
		color: #d3d4d7;
		border-right: 1px solid var(--dada-border);
		font-size: clamp(15px, 9px + .47vw, 21px);
	}
	.dada-sidebar-inner {
		display: flex;
		flex-direction: column;
		height: 100%;
		padding: max(.55em, env(safe-area-inset-top)) 0 max(.55em, env(safe-area-inset-bottom));
	}
	.dada-sidebar-top, .dada-brand, .dada-nav-btn, .dada-search {
		display: flex;
		align-items: center;
		gap: .68em;
	}
	.dada-sidebar-top {
		justify-content: space-between;
		padding: 0 .75em 0 1.18em;
		margin-bottom: .65em;
	}
	.dada-brand {
		font-weight: 600;
		color: #f7f7f8;
		gap: .52em;
		font-size: 1.08em;
	}
	.dada-brand svg { width: 1.3em; height: 1.3em; }
	.dada-tools { flex: none; padding: 0 .58em; }
	.dada-nav-btn, .dada-search, .dada-history-item {
		width: 100%;
		min-height: 2.45em;
		border-radius: .7em;
		text-align: left;
	}
	.dada-nav-btn, .dada-search { padding: .18em .64em; }
	.dada-search { background: #303136; padding-right: .1em; }
	.dada-search input, .dada-rename-input {
		width: 100%;
		min-width: 0;
		background: transparent;
		outline: none;
		color: white;
	}
	.dada-history-label { color: var(--dada-text-dim); font-weight: 500; padding: 1.24em .64em .52em; }
	.fold-group { display:flex; align-items:center; gap:.36em; max-width:100%; text-align:left; }
	.fold-group span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
	.fold-group :global(svg:last-child){width:.86em;height:.86em}
	.fold-group:hover { color:#f5f5f5; }
	.dada-history-item.menu-target { box-shadow:inset 0 0 0 2px #769fea;background:#303136; }
	.dada-history-main { display:flex;align-items:center;gap:.52em; }
	.session-state{ color:#a9a9af;margin-left:auto;font-size:.87em; }
	.unread-dot { flex:none; width:.44em; height:.44em; background:#599dff; border-radius:50%; }
	.history-notice {position:fixed;bottom:clamp(26px,6vh,80px);left:50%;transform:translateX(-50%);max-width:90vw;width:max-content;padding:.55em 1em;border-radius:.85em;background:#303136;box-shadow:0 6px 36px #0006;border:1px solid #ffffff18;color:#f6f6f7;font-size:.9em;z-index:10;overflow-wrap:anywhere;pointer-events:none;}
	.dada-history-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0 .58em;
	}
	.dada-history-empty { margin: .4em .8em; color: var(--dada-text-dim); font-size: .9em; }
	.dada-history-item {
		display: flex;
		align-items: center;
		margin-bottom: 1px;
	}
	.dada-history-item:hover, .dada-history-item:focus-within { background: #27282c; }
	.dada-history-item.dada-history-active { background: #2d2e33; color: white; }
	.dada-history-main, .dada-rename-input {
		min-width: 0;
		min-height: 2.45em;
		flex: 1;
		padding: .28em .64em;
		text-align: left;
		border-radius: inherit;
	}
	.dada-history-title {
		display: block;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.dada-history-actions {
		display: none;
		flex: none;
		padding-right: .25em;
	}
	.dada-history-item.menu-target .dada-history-actions,
	.dada-history-item:hover .dada-history-actions,
	.dada-history-item:focus-within .dada-history-actions { display: flex; }
	.dada-mini-btn { width: 2em; height: 2em; color: #b4b5ba; }
	.dada-mini-btn :global(svg) { width: clamp(16px, 1em, 20px); height: clamp(16px, 1em, 20px); }


	/* Reserve one header row. The site navigation stays outside the chat grid. */
	.dada-drawer-backdrop { display: none; }
	.dada-main {
		min-width: 0;
		height: 100%;
		display: flex;
		flex: 1;
		flex-direction: column;
	}
	.dada-topbar {
		display: flex;
		align-items: center;
		flex: none;
		gap: .5em;
		padding: max(clamp(12px, 1.5vw, 22px), env(safe-area-inset-top)) .85em 10px;
	}
	@media (min-width: 860px) {
		.dada-shell:not(.dada-sidebar-collapsed) .dada-topbar { visibility: hidden; }
	}
	@media (min-width: 941px) and (max-width: 1160px) {
		.dada-sidebar-top { justify-content: flex-start; }
	}
	@media (max-width: 380px) {
		.dada-topbar-title { display: none; }
		.dada-topbar { gap: 0; }
	}
	.dada-topbar-title { font-weight: 600; font-size: 1.03em; }
	.dada-topbar-new {margin-left:auto;}
	@media (min-width: 860px) {
		.dada-sidebar-collapsed .dada-sidebar { display: none; }
	}

	/* New conversation */
	.dada-empty-stage {
		flex: 1;
		min-height: 0;
		display: flex;
		overflow-y: auto;
		padding: 1em var(--gutter) max(1.2em, 10dvh);
	}
	.dada-empty-inner {
		width: min(100%, var(--thread));
		min-width: 0;
		margin: auto;
	}
	.dada-greeting {
		text-align: center;
		margin: 0 0 1em;
		font-weight: 550;
		font-size: 1.75em;
		letter-spacing: -.025em;
		line-height: 1.3;
	}
	.dada-starters {
		margin-top: 1.2em;
		display: flex;
		justify-content: center;
		gap: .6em;
		flex-wrap: wrap;
	}
	.dada-starters.dada-has-draft { visibility: hidden; }
	.dada-starter-chip {
		display: inline-flex;
		align-items: center;
		font-size: .86em;
		gap: .48em;
		padding: .63em 1em;
		border-radius: 2em;
		border: 1px solid #3b3c3f;
		color: #d4d4d7;
	}
	.dada-starter-chip:hover { background: #28292c; }
	.dada-starter-chip:nth-child(1) :global(svg) { color: #93bafa; }
	.dada-starter-chip:nth-child(2) :global(svg) { color: #f3bb70; }
	.dada-starter-chip:nth-child(3) :global(svg) { color: #85d1b3; }
	.dada-starter-chip:nth-child(4) :global(svg) { color: #c39ce8; }

	/* Keep replies and input on the same axis. */
	.dada-messages-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 2em var(--gutter) 1.35em;
	}
	.dada-messages-list, .dada-composer-wrap {
		width: min(100%, var(--thread));
		min-width: 0;
		margin-inline: auto;
	}
	.dada-messages-list { display: flex; flex-direction: column; gap: 2.35em; }
	.dada-msg-row { display: flex; min-width: 0; }
	.dada-msg-user { flex-direction: column; align-items: flex-end; }
	.dada-msg-user .dada-msg-actions { margin: 3px .35em 0 0; gap: .38em; }
	.dada-msg-actions time {
		color: #a4a5ac;
		font-size: .81em;
		font-variant-numeric: tabular-nums;
		line-height: 1.4;
	}
	.dada-msg-assistant .dada-msg-actions { flex-wrap: wrap; }
	.dada-msg-actions .dada-msg-action-btn { min-width: 34px; min-height: 34px; justify-content: center; }
	.dada-user-bubble {
		max-width: 70%;
		padding: .65em 1.14em;
		border-radius: 1.55em;
		background: #2e2e2f;
		line-height: 1.68;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.dada-assistant-body {
		width: 100%;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: .48em;
	}
	.dada-assistant-model { font-size: .76em; color: var(--dada-text-dim); }
	.dada-filename, .dada-reasoning-summary {
		display: flex;
		align-items: center;
		gap: .4em;
		color: var(--dada-text-muted);
		font-size: .9em;
		overflow-wrap: anywhere;
	}
	.dada-reasoning-summary { cursor: pointer; width: fit-content; list-style: none; }
	.dada-reasoning-summary::-webkit-details-marker { display: none; }
	.dada-reasoning-summary :global(svg) { width: 1em; transform: rotate(-90deg); }
	.dada-reasoning[open] :global(svg) { transform: none; }
	.dada-reasoning-text {
		margin: .6em 0;
		padding-left: 1em;
		border-left: 2px solid #48484b;
		font-size: .9em;
		color: var(--dada-text-muted);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.dada-markdown :global(.dada-h:first-child) { margin-top: 0; }

	.dada-thinking-dots {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 24px;
	}

	.dada-thinking-dots span {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: rgba(255, 255, 255, 0.65);
		animation: dada-bounce 1.2s infinite ease-in-out both;
	}

	.dada-thinking-dots span:nth-child(2) {
		animation-delay: 0.16s;
	}

	.dada-thinking-dots span:nth-child(3) {
		animation-delay: 0.32s;
	}

	.dada-stream-cursor {
		display: inline-block;
		width: 8px;
		height: 8px;
		margin-left: 4px;
		border-radius: 50%;
		background: #fff;
		vertical-align: middle;
		animation: dada-pulse 0.9s infinite ease-in-out;
	}

	.dada-msg-error {
		display:flex;
		align-items:center;
		justify-content:space-between;
		flex-wrap:wrap;
		gap:8px;
		padding: 10px 13px;
		border-radius: 12px;
		background: rgba(248, 113, 113, 0.12);
		border: 1px solid rgba(248, 113, 113, 0.32);
		color: #fca5a5;
		font-size: 0.86rem;
		line-height: 1.5;
	}

	.dada-msg-error button, .file-review .sheet-actions button {
		border-radius: 999px;
		padding: 7px 13px;
		font-weight:600;
		color: #18181b;
		background: #f4f4f5;
		cursor: pointer;
	}
	.dada-msg-error button:hover, .file-review .sheet-actions button:hover {background:#d4d4d8;}
	.dada-msg-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 5px 0 0 -7px;
	}

	.dada-msg-action-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 7px;
		border-radius: 8px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--dada-text-dim);
		font-size: var(--body-size);
		cursor: pointer;
		transition: background 0.14s, color 0.14s;
	}

	.dada-msg-action-btn:hover {
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}

	.dada-msg-action-btn svg {
		width: 1em;
		height: 1em;
	}

	/* === Markdown Content (scoped under .dada-markdown) === */
	.dada-markdown {
		font-size: var(--body-size);
		line-height: 1.7;
		color: #f2f2f3;
		overflow-wrap: anywhere;
	}

	.dada-markdown :global(.dada-p) {
		margin: 0.55em 0;
	}

	.dada-markdown :global(.dada-p:first-child) {
		margin-top: 0;
	}

	.dada-markdown :global(.dada-p:last-child) {
		margin-bottom: 0;
	}

	.dada-markdown :global(.dada-h) {
		margin: 1em 0 0.45em;
		font-weight: 700;
		line-height: 1.35;
		color: #fff;
	}

	.dada-markdown :global(.dada-h1) {
		font-size: 1.45em;
	}
	.dada-markdown :global(.dada-h2) {
		font-size: 1.25em;
	}
	.dada-markdown :global(.dada-h3) {
		font-size: 1.1em;
	}
	.dada-markdown :global(.dada-h4),
	.dada-markdown :global(.dada-h5),
	.dada-markdown :global(.dada-h6) {
		font-size: 1em;
	}

	.dada-markdown :global(.dada-list) {
		margin: 0.5em 0;
		padding-left: 1.45em;
	}

	.dada-markdown :global(.dada-ul) {
		list-style: disc;
	}

	.dada-markdown :global(.dada-ol) {
		list-style: decimal;
	}

	.dada-markdown :global(.dada-list li) {
		margin: 0.25em 0;
	}

	.dada-markdown :global(.dada-quote) {
		margin: 0.7em 0;
		padding: 0.45em 0.95em;
		border-left: 3px solid rgba(255, 255, 255, 0.28);
		border-radius: 0 10px 10px 0;
		background: rgba(255, 255, 255, 0.04);
		color: rgba(235, 237, 245, 0.78);
	}

	.dada-markdown :global(.dada-hr) {
		border: 0;
		border-top: 1px solid rgba(255, 255, 255, 0.12);
		margin: 1em 0;
	}

	.dada-markdown :global(.dada-link) {
		color: #66adff;
		text-decoration: none;
		text-underline-offset: 3px;
	}

	.dada-markdown :global(.dada-inline-code) {
		padding: 0.14em 0.42em;
		border-radius: 6px;
		background: rgba(255, 255, 255, 0.1);
		color: #e2e8f0;
		font-family: var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.88em;
	}

	.dada-user-code { width: min(100%, 46em); min-width: 0; }
	.dada-markdown :global(.dada-output) {
		background: #202123;
	}
	.dada-markdown :global(.dada-codeblock [hidden]) { display: none !important; }
	.dada-markdown :global(.dada-codeblock[data-preview] .dada-pre) {
		max-height: min(54dvh, 36rem);
	}
	.dada-markdown.dada-streaming :global(.dada-pre) { max-height: min(34dvh, 16rem); }
	.dada-markdown :global(.dada-codeblock[data-preview] .dada-codebar) {
		gap: 6px;
		padding: 7px 9px;
	}
	.dada-markdown :global(.dada-view-toggle) {
		display: inline-flex;
		padding: 3px;
		gap: 2px;
		border: 1px solid #ffffff15;
		border-radius: 11px;
		background: #101112;
	}
	.dada-markdown :global(.dada-view-toggle + .dada-codelang) {
		margin: 0 auto 0 4px;
		overflow: hidden;
	}
	.dada-markdown :global(.dada-preview-action) {
		display: grid;
		place-items: center;
		color: #b8bac2;
		background: transparent;
		width: 36px;
		height: 30px;
		border-radius: 7px;
		cursor: pointer;
		transition: color .15s, background .15s;
	}
	.dada-markdown :global(.dada-preview-action:hover) { background: #ffffff12; color: white; }
	.dada-markdown :global(.dada-preview-action[aria-pressed="true"]) {
		background: #3c3d41;
		box-shadow: 0 1px 3px #0005, inset 0 0 0 1px #ffffff12;
		color: #fff;
	}
	.dada-markdown :global(.dada-codeblock[data-preview] .dada-code-copy) {
		background: transparent;
		border: 0;
		color: #b8bac2;
	}
	.dada-markdown :global(.dada-codeblock[data-preview] .dada-code-copy:hover) {
		background: #ffffff12;
		color: #fff;
	}
	.dada-markdown :global(.dada-downloads) {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: .8em;
	}
	.dada-markdown :global(.dada-downloads a) {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		min-width: 0;
		max-width: 100%;
		padding: 10px 12px;
		border: 1px solid #ffffff20;
		border-radius: 12px;
		background: #ffffff07;
		color: #ececf0;
		font-size: .86em;
		line-height: 1.5;
		text-decoration: none;
	}
	.dada-markdown :global(.dada-downloads strong) {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 500;
	}
	.dada-markdown :global(.dada-downloads small) { color: #acafb6; white-space: nowrap; }
	.dada-markdown :global(.dada-downloads span) { color: #c5c8cf; flex: none; }
	.dada-markdown :global(.dada-downloads a:hover) { background: #ffffff11; border-color: #ffffff40; }
	@media (max-width: 540px) {
		.dada-markdown :global(.dada-downloads:has(a + a)) {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.dada-markdown :global(.dada-downloads:has(a + a) a) { padding: 11px 9px; gap: 5px; }
		.dada-markdown :global(.dada-downloads:has(a + a) small) { display: none; }
		.dada-markdown :global(.dada-downloads span:last-child) { margin-left: auto; }
	}
	.dada-markdown :global(.dada-downloads a:focus-visible),
	.dada-markdown :global(.dada-preview-action:focus-visible) { outline: 2px solid #c5dfff; }
	.dada-markdown :global(.dada-output-title) {
		color: #c9e0ff;
		font-size: 0.8rem;
		font-weight: 550;
		padding: 8px 14px;
	}
	.dada-markdown :global(.dada-output-error) { color: #ffb2ac; }
	.dada-markdown :global(.dada-output-text) {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font: 0.86em/1.55 ui-monospace, monospace;
		background: transparent;
		color: #f5f6fa;
		padding: 12px 14px;
		margin: 0;
		max-height: 20rem;
		overflow: auto;
	}
	.dada-markdown :global(.dada-output-image),
	.dada-markdown :global(.dada-html-output) {
		display: block;
		width: 100%;
		height: auto;
		border: 0;
		margin: 0;
		background: #fff;
		color-scheme: light;
	}
	.dada-markdown :global(.dada-html-output) {
		height: clamp(290px, 52vh, 620px);
		resize: vertical;
	}
	.dada-markdown :global(.dada-codeblock) {
		margin: 0.85em 0;
		border-radius: 14px;
		border: 1px solid rgba(255, 255, 255, 0.1);
		background: #101112;
		overflow: hidden;
	}

	.dada-markdown :global(.dada-codebar) {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 7px 12px;
		background: rgba(255, 255, 255, 0.04);
		border-bottom: 1px solid rgba(255, 255, 255, 0.08);
	}

	.dada-markdown :global(.dada-codelang) {
		font-size: 0.8em;
		font-family: var(--font-jetbrains-mono), ui-monospace, monospace;
		color: rgba(226, 229, 240, 0.62);
		text-transform: lowercase;
	}

	.dada-markdown :global(.dada-code-copy svg) {width: 17px; height: 17px;}
	.dada-markdown :global(.dada-code-copy .done),
	.dada-markdown :global(.dada-code-copy.dada-copied .copy) { display: none; }
	.dada-markdown :global(.dada-code-copy.dada-copied .done) { display: block; }
	.dada-markdown :global(.dada-code-copy) {
		display: inline-grid;
		place-items: center;
		border: 1px solid rgba(255, 255, 255, 0.12);
		background: rgba(255, 255, 255, 0.06);
		color: rgba(255, 255, 255, 0.8);
		border-radius: 7px;
		padding: 6px;
		min-width: 34px;
		min-height: 34px;
		font-size: 0.84em;
		touch-action: manipulation;
		cursor: pointer;
		transition: background 0.14s, color 0.14s;
	}

	.dada-markdown :global(.dada-code-copy:hover) {
		background: rgba(255, 255, 255, 0.14);
		color: #fff;
	}

	.dada-markdown :global(.dada-pre) {
		margin: 0;
		padding: 13px 15px;
		overflow-x: auto;
		font-family: var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.87em;
		line-height: 1.58;
		color: #e5e7eb;
		scrollbar-width: thin;
		scrollbar-color: rgba(255, 255, 255, 0.22) transparent;
	}

	.dada-markdown :global(.dada-pre::-webkit-scrollbar),
	.dada-markdown :global(.dada-table-wrap::-webkit-scrollbar),
	.dada-markdown :global(.dada-math-block::-webkit-scrollbar) {
		height: 6px;
		width: 6px;
	}

	.dada-markdown :global(.dada-pre::-webkit-scrollbar-thumb),
	.dada-markdown :global(.dada-table-wrap::-webkit-scrollbar-thumb),
	.dada-markdown :global(.dada-math-block::-webkit-scrollbar-thumb) {
		background: rgba(255, 255, 255, 0.22);
		border-radius: 999px;
	}

	.dada-markdown :global(.dada-pre::-webkit-scrollbar-track),
	.dada-markdown :global(.dada-table-wrap::-webkit-scrollbar-track),
	.dada-markdown :global(.dada-math-block::-webkit-scrollbar-track) {
		background: transparent;
	}

	.dada-markdown :global(.dada-hl-comment) {
		color: #6b7280;
		font-style: italic;
	}
	.dada-markdown :global(.dada-hl-string) {
		color: #86efac;
	}
	.dada-markdown :global(.dada-hl-number) {
		color: #fdba74;
	}
	.dada-markdown :global(.dada-hl-keyword) {
		color: #c4b5fd;
		font-weight: 600;
	}
	.dada-markdown :global(.dada-hl-fn) {
		color: #93c5fd;
	}
	.dada-markdown :global(.dada-hl-type) {
		color: #f9a8d4;
	}

	.dada-markdown :global(.dada-table-wrap) {
		margin: 1em 0;
		max-width: 100%;
		overflow-x: auto;
	}
	.dada-markdown :global(.dada-table) {
		width: 100%;
		border-collapse: collapse;
		font-size: .97em;
		line-height: 1.55;
		overflow-wrap: normal;
	}
	.dada-markdown :global(.dada-table th),
	.dada-markdown :global(.dada-table td) {
		text-align: left;
		padding: .72em .9em .72em 0;
		border-bottom: 1px solid rgb(255 255 255 / 7%);
	}
	.dada-markdown :global(.dada-table th) {
		font-weight: 600;
		color: white;
		padding-block: .35em;
		border-color: rgb(255 255 255 / 16%);
	}
	.dada-markdown :global(.dada-table tr:last-child td) { border: none; }
	.dada-markdown :global(.dada-math-block) {
		margin: .75em 0;
		padding-block: .2em;
		overflow-x: auto;
		text-align: center;
	}
	.dada-markdown :global(.katex-display) { margin: .25em 0; }

	.dada-markdown :global(.katex) {
		color: #f4f5f8;
	}

	/* Generated images */
	.dada-image-grid {
		display: grid;
		gap: .7em;
		grid-template-columns: minmax(0, 1fr);
		width: min(100%, clamp(510px, 30vw, 760px));
	}
	.dada-image-card {
		margin: 0;
		position: relative;
		border-radius: 1.05em;
		overflow: hidden;
	}
	.dada-image-btn, .dada-generated-img {
		display: block;
		width: 100%;
		height: auto;
		cursor: zoom-in;
	}
	.dada-image-bar { position: absolute; bottom: .75em; right: .75em; display:flex; align-items:center; gap:.45em; }
	.dada-use-reference {
		display:inline-flex;align-items:center;gap:.4em;padding:0 1em;
		min-height:40px;border-radius:999px;font-size:.85em;font-weight:500;
		background:rgb(23 23 23 / 76%);color:white;
	}
	.dada-use-reference:disabled { opacity:.6; }
	.dada-use-reference:hover { background:#171717; }
	.dada-use-reference svg { width:1.15em;height:1.15em; }
	.reference { align-items:center; gap:8px; padding:6px 30px 6px 6px; }
	.photo.reference img { width:56px;height:56px;border-radius:9px; }
	.reference-pin {
		display:flex;align-items:center;gap:5px;padding:0 8px;height:36px;
		border-radius:10px;font-size:clamp(13px,.78em,16px);color:#efeff1;
	}
	.reference-pin:hover {background:#3c3d41;}
	.reference-pin[aria-pressed=true] {background:#e7e7eb;color:#191a1d;}
	.reference-pin:focus-visible, .dada-use-reference:focus-visible {outline:2px solid white;outline-offset:1px;}
	.dada-img-download {
		display: grid;
		place-items: center;
		width: max(2.2em, 40px);
		height: max(2.2em, 40px);
		border-radius: 50%;
		background: rgb(23 23 23 / 72%);
		color: white;
	}
	.dada-img-download:hover { background: #171717; }

	:is(.dada-copy-dialog,.file-review) {
		margin: auto;
		width: min(92vw, 540px);
		color: var(--dada-text);
		background: #17181d;
		border: 1px solid var(--dada-border);
		border-radius: 18px;
		padding: 18px;
	}
	:is(.dada-copy-dialog,.file-review)::backdrop { background: rgba(0, 0, 0, 0.7); }
	:is(.dada-copy-dialog,.file-review) form { display: flex; justify-content: space-between; align-items: center; }
	:is(.dada-copy-dialog,.file-review) button { color: #dbeafe; cursor: pointer; padding: 6px 10px; }
	.dada-copy-dialog p { font-size: 0.88rem; margin: 10px 0; color: #e2e8f0; }
	.dada-copy-dialog textarea {
		width: 100%;
		height: min(42dvh, 300px);
		font: 16px/1.5 ui-monospace, monospace;
		background: #0d0e13;
		border: 1px solid var(--dada-border);
		border-radius: 8px;
		padding: 10px;
		color: inherit;
		user-select: text;
	}
	.dada-markdown :global(.dada-plot-zoom) {
		display: block;
		width: 100%;
		padding: 0;
		cursor: zoom-in;
	}
	.dada-markdown :global(.dada-plot-zoom .dada-output-image) {
		max-height: min(62dvh, 760px);
		object-fit: contain;
	}
	.dada-plot-scroll {
		position: relative;
		max-width: 94vw;
		max-height: 88dvh;
		overflow: auto;
		border-radius: 10px;
	}
	.dada-plot-scroll img {
		display: block;
		width: auto;
		max-width: 94vw;
		max-height: 88dvh;
	}
	.dada-plot-scroll button { display: block; padding: 0; cursor: zoom-in; }
	.dada-plot-scroll .actualSize { cursor: zoom-out; }
	.dada-plot-scroll .actualSize img { max-width: none; max-height: none; }
	.dada-lightbox {
		position: fixed;
		inset: 0;
		width: 100vw;
		height: 100dvh;
		max-width: none;
		max-height: none;
		margin: 0;
		border: 0;
		display: grid;
		place-items: center;
		padding: 0;
		background: rgba(5, 6, 10, 0.86);
		backdrop-filter: blur(12px);
	}
	.dada-lightbox-backdrop {
		position: absolute;
		inset: 0;
		cursor: zoom-out;
	}
	.dada-lightbox-photo {
		position: relative;
		padding: 0;
		cursor: zoom-out;
	}

	.dada-lightbox-img {
		max-width: min(94vw, 960px);
		max-height: 90dvh;
		border-radius: 14px;
		box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
		object-fit: contain;
	}

	.dada-lightbox-save, .dada-lightbox-close {
		position: fixed;
		top: 20px;
		right: 22px;
		width: 38px;
		height: 38px;
		border-radius: 50%;
		border: 1px solid rgba(255, 255, 255, 0.2);
		background: rgba(20, 21, 28, 0.85);
		color: #fff;
		font-size: 1.4rem;
		line-height: 1;
		cursor: pointer;
	}
	.dada-lightbox-save { display: grid; place-items: center; right: 70px; }
	.dada-lightbox-save .dada-glyph { width: 19px; height: 19px; }

	/* Composer */
	.dada-composer-dock {
		position: relative;
		flex: none;
		padding: 0 var(--gutter) max(1.15em, env(safe-area-inset-bottom));
	}
	.dada-jump {
		position: absolute;
		bottom: calc(100% + 1.2em);
		left: 50%;
		transform: translateX(-50%);
		z-index: 1;
		display: grid;
		place-items: center;
		width: 2.35em;
		height: 2.35em;
		background: #1d1e20;
		border-radius: 50%;
		border: 1px solid var(--dada-border);
		box-shadow: 0 2px 12px rgb(0 0 0 / 16%);
	}
	.dada-jump:hover { background: #353638; }
	.dada-composer-card {
		background: #353638;
		border: 1px solid rgb(255 255 255 / 6%);
		border-radius: 1.55em;
		padding: .82em .54em .5em;
		box-shadow: 0 6px 24px rgb(0 0 0 / 7%);
	}
	.dada-composer-card:focus-within { border-color: rgb(255 255 255 / 15%); }
	.dada-composer-card .dada-textarea {
		display: block;
		width: 100%;
		min-height: 1.55em;
		max-height: min(180px, 30dvh);
		resize: none;
		background: transparent;
		border: none;
		padding: 0 .48em;
		font-size: var(--body-size);
		line-height: 1.55;
		overflow-y: auto;
		outline: none;
		caret-color: white;
	}
	.dada-textarea::placeholder { color: #acadb1; }
	.dada-composer-bar {
		margin-top: 1.05em;
		display: flex;
		align-items: center;
		gap: .7em;
	}
	.dada-attach,.dada-quota-trigger { border-radius: 50%;flex:none; }
 .dada-quota-trigger {margin-right:auto;--quota-size:clamp(23px,1.32em,29px);}
 .attachment-list { display:flex;gap:10px;overflow-x:auto;max-width:100%;padding:4px 6px 12px;scrollbar-width:thin; }
 .attachment-list.sent {flex-wrap:wrap;justify-content:flex-end;}
 .attachment-chip {position:relative;flex:none;display:flex;border-radius:14px;background:#27282b;border:1px solid #ffffff1a;overflow:hidden;}
 .attachment-open {display:flex;align-items:center;text-align:left;gap:10px;padding:12px;color:#e9e9eb;}
 .attachment-list:not(.sent) .attachment-chip:not(.photo) .attachment-open {padding-right:32px;}
 .attachment-open strong {display:block;max-width:min(42vw,180px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:.88em;font-weight:500;}
 .attachment-open small {color:#a4a7ae;font-size:.75em;}
 .photo .attachment-open {padding:0;}
 .photo img {width:76px;height:76px;object-fit:cover;}
 .sent img {width:96px;height:96px;}
 .attachment-remove {position:absolute;right:3px;top:3px;display:grid;place-items:center;width:24px;height:24px;background:#18191bd9;color:white;border-radius:50%;line-height:1;}
 .attachment-remove:hover {background:#08090b;}
 .attachment-open:focus-visible {outline-offset:-3px;}
 .file-review strong {overflow-wrap:anywhere;}
 .sheet-actions {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:12px;}
 .sheet-actions select {color-scheme:dark;background:#2c2d31;color:#f4f4f5;border:1px solid #52525b;padding:7px 12px;border-radius:12px;max-width:100%;}
 .file-review pre.sheet {font-family:monospace;white-space:pre;tab-size:12;}
 .file-review button {flex:none;}
 .file-review pre {max-height:56dvh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:.94rem;line-height:1.7;margin-top:12px;}
 .dada-composer-alert {overflow-wrap:anywhere;}

	.dada-send-btn {
		flex: none;
		display: grid;
		place-items: center;
		width: max(36px, 2.1em);
		height: max(36px, 2.1em);
		border-radius: 50%;
		background: white;
		color: #161719;
	}
	.dada-send-btn svg { width: 60%; height: 60%; }
	.dada-send-btn:disabled { background: #aaa; color: #333; }
	.dada-send-btn:enabled:hover { background: #e1e1e1; }
	.dada-composer-alert { font-size: .86em; text-align: center; color: #ffc4ae; margin-top: .5em; }

	@media (hover: none), (max-width: 859px) {
		.dada-history-actions { display: flex; }
		.dada-mini-btn { min-width: 40px; min-height: 44px; }
	}
	@media (max-width: 859px) {
		.dada-shell { --gutter: clamp(15px, 4vw, 30px); }
		.dada-sidebar {
			position: absolute;
			inset: 0 auto 0 0;
			width: min(84vw, 330px);
			font-size: 16px;
			z-index: 4;
			visibility: hidden;
			transform: translateX(-100%);
		}
		.dada-sidebar.dada-drawer-open { visibility: visible; transform: none; }
		.dada-drawer-backdrop {
			display: block;
			position: absolute;
			inset: 0;
			z-index: 3;
			background: rgb(0 0 0 / 52%);
		}
		.dada-topbar { display: flex; padding-inline: .55em; }
		.dada-icon-btn, .dada-send-btn { width: 40px; height: 40px; }
		.dada-history-main, .dada-rename-input, .dada-nav-btn, .dada-search { min-height: 44px; }
		.fold-group { min-height:44px; }
		.dada-messages-scroll { padding-block: 1em 1.25em; }
		.dada-messages-list { gap: 1.75em; }
		.dada-jump { left: auto; right: var(--gutter); transform: none; bottom: calc(100% + .65em); }
		.dada-user-bubble { max-width: 85%; padding: .57em 1em; }
		.dada-composer-dock { padding: 0 10px max(10px, env(safe-area-inset-bottom)); }
		.dada-composer-card { padding: .77em .4em .38em; }
		.dada-composer-bar { margin-top: .7em; gap: .25em; }
		.dada-empty-stage { padding: 1em 10px 10dvh; }
		.dada-greeting { font-size: 1.48em; }
		.dada-starters { gap: .6em; max-width: 22em; margin-inline: auto; }
		.dada-starter-chip { min-width: 9.5em; justify-content: center; }
		.dada-markdown :global(.dada-table th) { white-space: nowrap; }
		.dada-markdown :global(.dada-table td) { min-width: 5.5em; }
	}
	@media (max-height: 510px) {
		.dada-sidebar-inner { overflow-y: auto; }
		.dada-history-list { flex: none; }
		.dada-history-label { padding-top: .6em; }
		.dada-empty-stage { padding-block: .6em; }
		.dada-greeting { font-size: 1.25em; margin-bottom: .45em; }
		.dada-composer-bar { margin-top: .3em; }
	}

	@keyframes dada-bounce {
		0%,
		80%,
		100% {
			opacity: 0.35;
			transform: scale(0.8);
		}
		40% {
			opacity: 1;
			transform: scale(1);
		}
	}

	@keyframes dada-pulse {
		0%,
		100% {
			opacity: 0.3;
		}
		50% {
			opacity: 1;
		}
	}

</style>
