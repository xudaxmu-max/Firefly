<script lang="ts">
import { onMount, tick } from "svelte";
import { fetchBalance, streamChat } from "./api";
import {
	DEFAULT_FREE_DAILY_LIMIT,
	FALLBACK_MODELS,
	STARTER_PROMPTS,
} from "./config";
import { inlineResults } from "./inlinePreview";
import KeyQuotaModal from "./KeyQuotaModal.svelte";
import { preloadKatex, renderCodeBlock, renderMarkdown } from "./markdown";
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
} from "./types";

let sessions = $state<DadaSession[]>([]);
let activeSessionId = $state("");
let inputText = $state("");
let textareaEl = $state<HTMLTextAreaElement | null>(null);
let scrollEl = $state<HTMLDivElement | null>(null);
let sidebarCollapsed = $state(false);
let mobileDrawerOpen = $state(false);

let models = $state<DadaModelOption[]>(FALLBACK_MODELS);
let selectedModel = $state(FALLBACK_MODELS[0].id);
let accessKey = $state("");
let balance = $state<DadaBalanceInfo | null>(null);
let balanceLoading = $state(false);
let modalOpen = $state(false);

let isGenerating = $state(false);
let activeAbort: AbortController | null = null;
let balanceAbort: AbortController | null = null;
let scrollRaf = 0;
let renderRaf = 0;
let shouldAutoScroll = $state(true);
let searchOpen = $state(false);
let query = $state("");
let searchField: HTMLInputElement;
let filePicker: HTMLInputElement;
const imageModel = $derived(models.find((m) => /^gpt-image-/i.test(m.id)));
const recent = $derived.by(() => {
	const term = query.trim().toLowerCase();
	return sessions.filter(
		(s) =>
			s.messages.length > 0 &&
			(!term ||
				s.title.toLowerCase().includes(term) ||
				s.messages.some((m) => m.content?.toLowerCase().includes(term))),
	);
});
const suggestions = [
	{ label: "制定计划", icon: "plan" },
	{ label: "学习新知识", icon: "learn" },
	{ label: "编写代码", icon: "code" },
	{ label: "帮我写作", icon: "pen" },
];

let editingSessionId = $state<string | null>(null);
let editingTitle = $state("");
let confirmDeleteId = $state<string | null>(null);
let confirmDeleteTimer: ReturnType<typeof setTimeout> | null = null;
let copiedMsgId = $state<string | null>(null);
let copyDialog: HTMLDialogElement;
let copyArea: HTMLTextAreaElement;
let messageTimer: ReturnType<typeof setTimeout> | undefined;
const codeTimers = new WeakMap<
	HTMLButtonElement,
	ReturnType<typeof setTimeout>
>();
let previewImage = $state<string | null>(null);
let renderedTick = $state(0);
let fileError = $state("");

const isImageModelSelected = $derived(/^gpt-image-/i.test(selectedModel));

const activeSession = $derived(
	sessions.find((s) => s.id === activeSessionId) ?? null,
);
const activeMessages = $derived(activeSession?.messages ?? []);
const isEmptyConversation = $derived(activeMessages.length === 0);

const quotaSummary = $derived.by(() => {
	if (accessKey && balance?.mode === "key" && balance?.valid) {
		const rem = Math.max(0, balance.remainingCny ?? 0);
		return {
			badge: `¥${rem.toFixed(4).replace(/(\.\d{2})\d*?0+$/, "$1")}`,
			label: `余额 ¥${rem.toFixed(4).replace(/(\.\d{2})\d*?0+$/, "$1")}`,
			modeText: "专属密钥",
			isKey: true,
		};
	}
	const limit = balance?.freeLimit ?? DEFAULT_FREE_DAILY_LIMIT;
	const rem = balance?.freeRemaining ?? limit;
	return {
		badge: `免费 ${rem}/${limit}`,
		label: `今日剩余 ${rem} 次`,
		modeText: "公益免费",
		isKey: false,
	};
});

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
		modalOpen ||
		previewImage ||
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
	fileError = "";
	if (isGenerating) stopGeneration();
	const existingEmpty = sessions.find((s) => s.messages.length === 0);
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
	fileError = "";
	if (editingSessionId === id) return;
	if (isGenerating && id !== activeSessionId) stopGeneration();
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

function beginRename(session: DadaSession, event: MouseEvent) {
	event.stopPropagation();
	editingSessionId = session.id;
	editingTitle = session.title;
	confirmDeleteId = null;
}

function commitRename(id: string) {
	if (editingSessionId !== id) return;
	const nextTitle = editingTitle.trim();
	if (nextTitle) {
		sessions = sessions.map((s) =>
			s.id === id ? { ...s, title: nextTitle } : s,
		);
		saveSessions(sessions);
	}
	editingSessionId = null;
}

function cancelRename() {
	editingSessionId = null;
}

function requestDelete(id: string, event: MouseEvent) {
	event.stopPropagation();
	if (confirmDeleteId !== id) {
		confirmDeleteId = id;
		if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
		confirmDeleteTimer = setTimeout(() => {
			confirmDeleteId = null;
		}, 2800);
		return;
	}
	if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
	confirmDeleteId = null;

	if (isGenerating && activeSessionId === id) {
		stopGeneration();
	}

	const nextList = sessions.filter((s) => s.id !== id);
	if (nextList.length === 0) {
		const fresh = createEmptySession(selectedModel);
		sessions = [fresh];
		activeSessionId = fresh.id;
	} else {
		sessions = sortSessions(nextList);
		if (activeSessionId === id) {
			activeSessionId = sessions[0].id;
		}
	}
	saveSessions(sessions);
	saveActiveSessionId(activeSessionId);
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
	activeAbort?.abort();
	activeAbort = null;
	isGenerating = false;
	sessions = sessions.map((s) =>
		s.id === activeSessionId
			? {
					...s,
					messages: s.messages.map((m) =>
						m.streaming ? { ...m, streaming: false } : m,
					),
				}
			: s,
	);
	saveSessions(sessions);
}

async function previewFile(file: File) {
	const sessionId = activeSessionId;
	const py = /\.py$/i.test(file.name);
	if (!py && !/\.html?$/i.test(file.name)) {
		fileError = "仅支持 .py、.html 和 .htm 文件";
		return;
	}
	if (file.size > 100000 || isGenerating) {
		fileError = isGenerating
			? "请等当前回复完成后再拖入文件"
			: "文件大小请控制在 100 KB 以内";
		return;
	}
	try {
		const content = await file.text();
		if (!content.trim()) {
			fileError = "文件内容为空";
			return;
		}
		if (sessionId !== activeSessionId) return;
		const now = Date.now();
		const msg: DadaMessage = {
			id: createId("local"),
			role: "assistant",
			content,
			createdAt: now,
			localFile: { name: file.name, language: py ? "python" : "html" },
		};
		sessions = sortSessions(
			sessions.map((s) =>
				s.id === sessionId
					? {
							...s,
							title: s.messages.length ? s.title : file.name,
							updatedAt: now,
							messages: [...s.messages, msg],
						}
					: s,
			),
		);
		fileError = "";
		saveSessions(sessions);
		await tick();
		scrollToBottom(true);
	} catch {
		fileError = "无法读取文件，请使用 UTF-8 文本文件";
	}
}

function handleFileDrop(event: DragEvent) {
	if (!event.dataTransfer?.types.includes("Files")) return;
	event.preventDefault();
	const file = event.dataTransfer.files[0];
	if (event.type === "drop" && file) void previewFile(file);
}

async function sendPrompt(overrideText?: string) {
	const text = (overrideText !== undefined ? overrideText : inputText).trim();
	if (!text || isGenerating) return;

	if (overrideText === undefined) {
		inputText = "";
	}
	await tick();
	resizeTextarea();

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

	shouldAutoScroll = true;
	await tick();
	scrollToBottom(true);

	const historyPayload =
		sessions
			.find((s) => s.id === targetSessionId)
			?.messages.filter(
				(m) =>
					m.id !== assistantMsgId &&
					!m.localFile &&
					!m.error &&
					m.content.trim().length > 0,
			)
			.map((m) => ({
				role: m.role,
				content: m.content,
			})) ?? [];

	const controller = new AbortController();
	activeAbort = controller;
	isGenerating = true;

	let accContent = "";
	let accReasoning = "";
	let accImages: string[] = [];

	const patchAssistant = (patch: Partial<DadaMessage>) => {
		sessions = sessions.map((s) =>
			s.id === targetSessionId
				? {
						...s,
						messages: s.messages.map((m) =>
							m.id === assistantMsgId ? { ...m, ...patch } : m,
						),
					}
				: s,
		);
	};

	try {
		const finish = await streamChat({
			messages: historyPayload,
			model: selectedModel,
			accessKey,
			signal: controller.signal,
			onContentDelta: (delta) => {
				accContent += delta;
				patchAssistant({ content: accContent });
				scheduleRenderTick();
				scrollToBottom();
			},
			onReasoningDelta: (delta) => {
				accReasoning += delta;
				patchAssistant({ reasoning: accReasoning });
				scrollToBottom();
			},
			onImages: (imgs) => {
				accImages = [...accImages, ...imgs];
				patchAssistant({ images: accImages });
				scrollToBottom();
			},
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
				reasoning: accReasoning,
				images: accImages.length > 0 ? accImages : undefined,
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
		if (activeAbort === controller) {
			activeAbort = null;
			isGenerating = false;
		}
		renderedTick++;
		saveSessions(sessions);
		scrollToBottom();
		if (
			(accContent.length > 0 || accImages.length > 0) &&
			!accessKey &&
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
	copyBtn.textContent = "复制";
	copyBtn.classList.remove("dada-copied");
	const ok = await copyText(rawCode);
	if (ok) {
		copyBtn.textContent = "已复制 ✓";
		copyBtn.classList.add("dada-copied");
		codeTimers.set(
			copyBtn,
			setTimeout(() => {
				copyBtn.textContent = "复制";
				copyBtn.classList.remove("dada-copied");
				codeTimers.delete(copyBtn);
			}, 1800),
		);
	}
}

function handleModelChange(event: Event) {
	const select = event.currentTarget as HTMLSelectElement;
	selectedModel = select.value;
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
		const savedActive = loadActiveSessionId();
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
		activeAbort?.abort();
		balanceAbort?.abort();
		if (scrollRaf) cancelAnimationFrame(scrollRaf);
		if (renderRaf) cancelAnimationFrame(renderRaf);
		if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
		clearTimeout(messageTimer);
	};
});
</script>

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
		{:else if name === "home"}
			<path d="m3 10 9-7.25L21 10v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z"/>
		{:else if name === "key"}
			<circle cx="8" cy="15.5" r="4.5"/><path d="m11.2 12.3 9-9M17.5 6l3.5 3.5M14.5 9l2.5 2.5"/>
		{:else if name === "settings"}
			<path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>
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
				<a class="dada-brand" href="/" data-no-swup title="返回博客" aria-label="哒哒，返回博客">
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
			<div class="dada-history-label">{query.trim() ? "搜索结果" : "最近"}</div>
			<nav class="dada-history-list" aria-label="会话列表">
				{#each recent as session (session.id)}

					<div
						class="dada-history-item"
						class:dada-history-active={session.id === activeSessionId}
					>
						{#if editingSessionId === session.id}
							<input
								class="dada-rename-input" use:selectTitle
								type="text"
								bind:value={editingTitle}
								maxlength="40"
								aria-label="重命名会话"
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
							>
								<span class="dada-history-title">{session.title}</span>

							</button>
							<div class="dada-history-actions">
								<button
									type="button"
									class="dada-mini-btn"
									title="重命名"
									aria-label="重命名会话"
									onclick={(e) => beginRename(session, e)}
								>
									<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
										<path d="M12 20h9" />
										<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
									</svg>
								</button>
								<button
									type="button"
									class="dada-mini-btn"
									class:dada-mini-danger={confirmDeleteId === session.id}
									title={confirmDeleteId === session.id ? "再次点击确认删除" : "删除"}
									aria-label={confirmDeleteId === session.id ? "确认删除会话" : "删除会话"}
									onclick={(e) => requestDelete(session.id, e)}
								>
									{#if confirmDeleteId === session.id}
										<span class="dada-confirm-text">删除?</span>
									{:else}
										<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
											<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
										</svg>
									{/if}
								</button>
							</div>
						{/if}
					</div>
				{:else}
					<p class="dada-history-empty">{query.trim() ? "没有匹配的聊天" : "暂无聊天记录"}</p>
				{/each}
			</nav>

			<div class="dada-sidebar-footer">
				<a class="dada-nav-btn dada-blog" href="/" data-no-swup>
					{@render icon("home")}返回博客
				</a>
				<button type="button" class="dada-quota-card" onclick={() => { modalOpen = true; mobileDrawerOpen = false; }}>
					<span class="dada-quota-icon">{@render icon("key")}</span>
					<span class="dada-quota-meta">
						<span>密钥与额度</span>
						<span class="dada-quota-sub">{quotaSummary.label}</span>
					</span>
					{@render icon("settings")}
				</button>
			</div>
		</div>
	</aside>

	<section class="dada-main" aria-label="哒哒对话工作区">
		<div class="dada-topbar">
			<button type="button" class="dada-icon-btn dada-topbar-toggle" title="打开侧栏" aria-label="打开或切换会话栏" onclick={toggleSidebar}>
				{@render icon("sidebar")}
			</button>
			<span class="dada-topbar-title">哒哒</span>
			<button type="button" class="dada-topbar-quota" onclick={() => { modalOpen = true; }}>
				{quotaSummary.badge}
			</button>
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
								{#if /\x60{3}(?:py|python3?|html?)\s*\n/i.test(msg.content)}
									<div class="dada-markdown dada-user-code" use:inlineResults={true}>
										{@html renderMsg(msg.content, renderedTick)}
									</div>
								{:else}
									<div class="dada-user-bubble">{msg.content}</div>
								{/if}
							</div>
						{:else}
							<article class="dada-msg-row dada-msg-assistant">
								<div class="dada-assistant-body">
									{#if msg.localFile}
										<div class="dada-filename">{@render icon("file")}{msg.localFile.name}</div>
									{/if}
									{#if msg.reasoning && !msg.images?.length}
										<details class="dada-reasoning" open={msg.streaming && !msg.content}>
											<summary class="dada-reasoning-summary">
												{msg.streaming && !msg.content ? "正在思考" : "思考过程"}
												{@render icon("chevron")}
											</summary>
											<div class="dada-reasoning-text">{msg.reasoning}</div>
										</details>
									{/if}

									{#if msg.content}
										<div class="dada-markdown" use:inlineResults={!msg.streaming && !msg.error && !msg.truncated}>
											{@html msg.localFile ? renderCodeBlock(msg.content, msg.localFile.language) : renderMsg(msg.content, renderedTick)}
											{#if msg.streaming}
												<span class="dada-stream-cursor" aria-hidden="true"></span>
											{/if}
										</div>
									{:else if msg.streaming && !(msg.images && msg.images.length > 0)}
										<div class="dada-thinking-dots" aria-label="正在思考">
											<span></span><span></span><span></span>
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

									{#if msg.error}
										<div class="dada-msg-error">{msg.error}</div>
									{:else if msg.truncated}
										<div class="dada-msg-error">
											{msg.content.trim()
												? "已达到模型的长度上限，回答还没写完。可以发送“继续”接着写。"
												: "模型在给出正文前已达到长度上限。可以要求先给结论，或把问题拆开问。"}
										</div>
									{/if}

									{#if !msg.streaming && msg.content}
										<div class="dada-msg-actions">
											<button
												type="button"
												class="dada-msg-action-btn"
												title="复制整条回复" aria-label="复制整条回复"
												aria-live="polite"
												onclick={() => void copyMessage(msg)}
											>
												{#if copiedMsgId === msg.id}
													<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
														<path d="M5 12l5 5L20 7" />
													</svg>
													<span>已复制</span>
												{:else}
													<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
														<rect x="9" y="9" width="13" height="13" rx="2" />
														<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
													</svg>

												{/if}
											</button>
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
		onRefresh={() => void refreshBalance()}
	/>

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
					<img src={previewImage} alt="放大预览，可滑动查看" />
				</div>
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
	onkeydown={handleAppKey}
	onresize={() => {
		if (window.innerWidth >= 860) mobileDrawerOpen = false;
		resizeTextarea();
		scrollToBottom();
	}}
	ondragover={handleFileDrop}
	ondrop={handleFileDrop}
/>

{#snippet composerBox()}
	<div class="dada-composer-card">
		<textarea
			bind:this={textareaEl}
			bind:value={inputText}
			class="dada-textarea"
			rows="1"
			placeholder={isImageModelSelected
				? "描述你想生成的图片"
				: "有问题，尽管问"}
			aria-label="输入消息"
			oninput={() => { fileError = ""; resizeTextarea(); }}
			onpaste={(event) => {
				const file = event.clipboardData?.files[0];
				if (file && /\.(py|html?)$/i.test(file.name)) {
					event.preventDefault();
					void previewFile(file);
				}
			}}
			onkeydown={handleComposerKeydown}
		></textarea>

		<div class="dada-composer-bar">
			<input hidden type="file" accept=".py,.html,.htm" bind:this={filePicker}
				onchange={() => {
					const file = filePicker.files?.[0];
					filePicker.value = "";
					if (file) void previewFile(file);
				}}
			/>
			<button class="dada-icon-btn dada-attach" type="button" aria-label="选择 Python 或 HTML 文件在本地预览" title="本地预览 Python 或 HTML 文件" disabled={isGenerating} onclick={() => filePicker.click()}>
				{@render icon("plus")}
			</button>
			<div class="dada-model-wrap">
				<span aria-hidden="true">{currentModelLabel(selectedModel)}</span>
				{@render icon("chevron")}
				<select class="dada-model-select" aria-label="选择模型" value={selectedModel} onchange={handleModelChange}>
					{#each models as m (m.id)}
						<option value={m.id}>{m.label}</option>
					{/each}
				</select>
			</div>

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
					disabled={!inputText.trim()}
					onclick={() => void sendPrompt()}
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
						<path d="M12 19V5M6 11l6-6 6 6" />
					</svg>
				</button>
			{/if}
		</div>
	</div>
	{#if fileError || balance?.unconfigured}
		<p role="alert" class="dada-composer-alert">{fileError || "模型服务尚未配置，暂时只能本地预览。"}</p>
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
	.dada-icon-btn:hover, .dada-mini-btn:hover, .dada-nav-btn:hover, .dada-quota-card:hover {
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
	.dada-sidebar-top, .dada-brand, .dada-nav-btn, .dada-quota-card, .dada-search {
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
	.dada-tools, .dada-sidebar-footer { padding: 0 .58em; }
	.dada-nav-btn, .dada-search, .dada-quota-card, .dada-history-item {
		width: 100%;
		min-height: 2.45em;
		border-radius: .7em;
		text-align: left;
	}
	.dada-nav-btn, .dada-search, .dada-quota-card { padding: .18em .64em; }
	.dada-search { background: #303136; padding-right: .1em; }
	.dada-search input, .dada-rename-input {
		width: 100%;
		min-width: 0;
		background: transparent;
		outline: none;
		color: white;
	}
	.dada-history-label { color: #97989d; font-weight: 500; padding: 1.55em 1.2em .6em; }
	.dada-history-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0 .58em;
	}
	.dada-history-empty { margin: .4em .8em; color: var(--dada-text-dim); font-size: .9em; }
	.dada-history-item {
		position: relative;
		display: flex;
		align-items: center;
		margin-bottom: 1px;
		min-height: 2.32em;
	}
	.dada-history-item:hover, .dada-history-item:focus-within { background: #27282c; }
	.dada-history-item.dada-history-active { background: #2d2e33; color: white; }
	.dada-history-main, .dada-rename-input {
		min-width: 0;
		min-height: 2.32em;
		width: 100%;
		padding: .28em .64em;
		text-align: left;
		border-radius: inherit;
	}
	.dada-history-title, .dada-quota-sub {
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
	.dada-history-item:hover .dada-history-actions,
	.dada-history-item:focus-within .dada-history-actions { display: flex; }
	.dada-mini-btn { width: 1.9em; height: 1.9em; color: #b4b5ba; }
	.dada-mini-btn svg { width: .98em; height: .98em; }
	.dada-mini-danger { color: #ffaaaa; width: auto; padding: 0 .22em; }
	.dada-confirm-text { font-size: .82em; }
	.dada-sidebar-footer {
		margin-top: .5em;
		padding-top: .4em;
		border-top: 1px solid rgb(255 255 255 / 5%);
	}
	.dada-quota-card { margin-top: .25em; padding-block: .44em; gap: .58em; }
	.dada-quota-meta { min-width: 0; flex: 1; font-size: .93em; color: #ededee; }
	.dada-quota-sub { font-size: .83em; color: #a6a7ac; }
	.dada-quota-icon {
		width: 1.65em;
		height: 1.65em;
		border-radius: 50%;
		display: grid;
		place-items: center;
		background: #f5ab3e;
		color: #41280e;
	}
	.dada-quota-icon :global(svg) { width: 1em; height: 1em; }
	.dada-topbar, .dada-drawer-backdrop { display: none; }
	.dada-main {
		min-width: 0;
		height: 100%;
		display: flex;
		flex: 1;
		flex-direction: column;
	}
	.dada-sidebar-collapsed .dada-topbar { display: flex; }
	.dada-topbar {
		align-items: center;
		flex: none;
		gap: .5em;
		padding: max(.55em, env(safe-area-inset-top)) .85em .55em;
	}
	.dada-topbar-title { font-weight: 600; font-size: 1.03em; }
	.dada-topbar-quota { margin-left: auto; font-size: .82em; color: var(--dada-text-muted); padding: .62em; }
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
	.dada-msg-user { justify-content: flex-end; }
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
		padding: 10px 13px;
		border-radius: 12px;
		background: rgba(248, 113, 113, 0.12);
		border: 1px solid rgba(248, 113, 113, 0.32);
		color: #fca5a5;
		font-size: 0.86rem;
		line-height: 1.5;
	}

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
		border-top: 1px solid rgba(255,255,255,0.12);
	}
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
		padding: 0 14px 13px;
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

	.dada-markdown :global(.dada-code-copy) {
		border: 1px solid rgba(255, 255, 255, 0.12);
		background: rgba(255, 255, 255, 0.06);
		color: rgba(255, 255, 255, 0.8);
		border-radius: 7px;
		padding: 4px 12px;
		min-height: 32px;
		font-size: 0.84em;
		touch-action: manipulation;
		cursor: pointer;
		transition: background 0.14s, color 0.14s;
	}

	.dada-markdown :global(.dada-code-copy:hover) {
		background: rgba(255, 255, 255, 0.14);
		color: #fff;
	}

	.dada-markdown :global(.dada-code-copy.dada-copied) {
		background: rgba(134, 239, 172, 0.18);
		border-color: rgba(134, 239, 172, 0.4);
		color: #86efac;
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
	.dada-image-bar { position: absolute; bottom: .75em; right: .75em; }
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

	.dada-copy-dialog {
		margin: auto;
		width: min(92vw, 540px);
		color: var(--dada-text);
		background: #17181d;
		border: 1px solid var(--dada-border);
		border-radius: 18px;
		padding: 18px;
	}
	.dada-copy-dialog::backdrop { background: rgba(0, 0, 0, 0.7); }
	.dada-copy-dialog form { display: flex; justify-content: space-between; align-items: center; }
	.dada-copy-dialog button { color: #dbeafe; cursor: pointer; padding: 6px 10px; }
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
		max-width: none;
		max-height: 88dvh;
	}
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

	.dada-lightbox-close {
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
	.dada-attach { margin-right: auto; border-radius: 50%; }
	.dada-model-wrap {
		position: relative;
		display: flex;
		align-items: center;
		gap: .26em;
		padding: .45em .5em;
		font-size: .91em;
		font-weight: 500;
		min-width: 0;
		border-radius: .85em;
	}
	.dada-model-wrap:hover { background: rgb(255 255 255 / 6%); }
	.dada-model-wrap:focus-within { outline: 1px solid #afafaf; }
	.dada-model-wrap span {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.dada-model-wrap :global(svg) { color: #b9b9bb; width: 1em; }
	.dada-model-select {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
		font-size: max(16px, 1em);
		background: #252629;
		color: #fff;
	}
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
		.dada-mini-btn { min-width: 2.25em; height: 2.45em; }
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
		.dada-history-main, .dada-nav-btn { min-height: 44px; }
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
