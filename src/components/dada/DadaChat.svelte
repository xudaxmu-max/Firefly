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
let shouldAutoScroll = true;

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
	if (!force && !shouldAutoScroll) return;
	if (scrollRaf) cancelAnimationFrame(scrollRaf);
	scrollRaf = requestAnimationFrame(() => {
		if (!scrollEl) return;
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

function formatCnyShort(val?: number): string {
	const clamped = Math.max(0, val ?? 0);
	return clamped.toFixed(4).replace(/(\.\d{2})\d*?0+$/, "$1");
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
	if (editingSessionId === id) return;
	if (isGenerating && id !== activeSessionId) stopGeneration();
	activeSessionId = id;
	saveActiveSessionId(id);
	mobileDrawerOpen = false;
	shouldAutoScroll = true;
	void tick().then(() => scrollToBottom(true));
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

	void refreshBalance();
	preloadKatex(() => {
		renderedTick++;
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
				<button
					type="button"
					class="dada-new-chat-btn"
					onclick={startNewChat}
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
						<path d="M12 5v14M5 12h14" />
					</svg>
					<span>新聊天</span>
				</button>
				<button
					type="button"
					class="dada-icon-btn"
					title="收起侧栏"
					aria-label="收起侧栏"
					onclick={toggleSidebar}
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
						<rect x="3" y="4" width="18" height="16" rx="3" />
						<path d="M9 4v16" />
					</svg>
				</button>
			</div>

			<div class="dada-history-label">历史对话</div>
			<nav class="dada-history-list" aria-label="会话列表">
				{#each sessions as session (session.id)}
					<div
						class="dada-history-item"
						class:dada-history-active={session.id === activeSessionId}
					>
						{#if editingSessionId === session.id}
							<input
								class="dada-rename-input"
								type="text"
								bind:value={editingTitle}
								maxlength="40"
								aria-label="重命名会话"
								onblur={() => commitRename(session.id)}
								onkeydown={(e) => {
									if (e.isComposing) return;
									if (e.key === "Enter") commitRename(session.id);
									else if (e.key === "Escape") cancelRename();
								}}
							/>
						{:else}
							<button
								type="button"
								class="dada-history-main"
								onclick={() => selectSession(session.id)}
							>
								<span class="dada-history-title">{session.title}</span>
								<span class="dada-history-time">{formatSessionTime(session.updatedAt)}</span>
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
				{/each}
			</nav>

			<div class="dada-sidebar-footer">
				<button
					type="button"
					class="dada-quota-card"
					onclick={() => {
						modalOpen = true;
						mobileDrawerOpen = false;
					}}
				>
					<div class="dada-quota-icon">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
							<circle cx="8" cy="15" r="4" />
							<path d="M11 12l9-9M16 7l3 3" />
						</svg>
					</div>
					<div class="dada-quota-meta">
						<span class="dada-quota-title">密钥 / 额度</span>
						<span class="dada-quota-sub">
							{quotaSummary.modeText} ·
							{#if quotaSummary.isKey}
								¥{formatCnyShort(balance?.remainingCny)}
							{:else}
								{quotaSummary.label}
							{/if}
						</span>
					</div>
				</button>
			</div>
		</div>
	</aside>

	<section class="dada-main" aria-label="哒哒对话工作区">
		<div class="dada-topbar">
			<button
				type="button"
				class="dada-icon-btn dada-topbar-toggle"
				title="展开会话栏"
				aria-label="打开或切换会话栏"
				onclick={toggleSidebar}
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
					<rect x="3" y="4" width="18" height="16" rx="3" />
					<path d="M9 4v16" />
				</svg>
			</button>
			<button
				type="button"
				class="dada-icon-btn dada-topbar-new"
				title="新聊天"
				aria-label="开始新聊天"
				onclick={startNewChat}
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
					<path d="M12 5v14M5 12h14" />
				</svg>
			</button>
			<div class="dada-topbar-title">
				<span class="dada-brand-dot" aria-hidden="true"></span>
				<span>哒哒</span>
			</div>
			<button
				type="button"
				class="dada-topbar-quota"
				onclick={() => {
					modalOpen = true;
				}}
			>
				{quotaSummary.badge}
			</button>
		</div>

		{#if isEmptyConversation}
			<div class="dada-empty-stage">
				<div class="dada-empty-inner">
					<h1 class="dada-greeting">我们从哪里开始？</h1>
					<p class="dada-greeting-sub">
						哒哒已就绪 · 写代码、推公式、聊想法都可以
					</p>

					<div class="dada-composer-wrap dada-composer-centered">
						{@render composerBox()}
					</div>

					<div class="dada-starters" aria-label="快捷提问建议">
						{#each STARTER_PROMPTS as prompt}
							<button
								type="button"
								class="dada-starter-chip"
								onclick={() => void sendPrompt(prompt)}
							>
								{prompt}
							</button>
						{/each}
					</div>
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
								<div class="dada-avatar" aria-hidden="true">
									<svg viewBox="0 0 24 24" fill="currentColor">
										<path d="M12 3.2l1.95 5.3L19.2 10.4l-5.25 1.95L12 17.6l-1.95-5.25L4.8 10.4l5.25-1.9Z" />
									</svg>
								</div>
								<div class="dada-assistant-body">
									<div class="dada-assistant-meta">
										<span class="dada-assistant-name">{msg.localFile ? "本地预览" : "哒哒"}</span>
										{#if msg.localFile}
											<span class="dada-assistant-model">{msg.localFile.name}</span>
										{:else if msg.model}
											<span class="dada-assistant-model">{currentModelLabel(msg.model)}</span>
										{/if}
									</div>

									{#if msg.reasoning}
										<details class="dada-reasoning" open={msg.streaming && !msg.content}>
											<summary class="dada-reasoning-summary">思考过程</summary>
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
														<img src={imgUrl} alt="哒哒生成的图片" class="dada-generated-img" />
													</button>
													<div class="dada-image-bar">
														<a
															class="dada-img-download"
															href={imgUrl}
															download={`dada-${msg.id}-${idx + 1}.webp`}
														>
															下载图片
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
												aria-label="复制整条回复"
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
													<span>复制</span>
												{/if}
											</button>
										</div>
									{/if}
								</div>
							</article>
						{/if}
					{/each}
				</div>
			</div>

			<div class="dada-composer-dock">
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
				? "描述你想生成的画面（风格、主体、光影）…（Enter 开始生图）"
				: "问问哒哒任何问题…（Enter 发送，Shift + Enter 换行）"}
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
			<div class="dada-composer-left">
				<div class="dada-model-wrap">
					<select
						class="dada-model-select"
						aria-label="选择模型"
						value={selectedModel}
						onchange={handleModelChange}
					>
						{#each models as m (m.id)}
							<option value={m.id}>{m.label}</option>
						{/each}
					</select>
				</div>

				<button
					type="button"
					class="dada-composer-quota"
					onclick={() => {
						modalOpen = true;
					}}
				>
					<span class="dada-quota-dot" class:dada-quota-dot-key={quotaSummary.isKey}></span>
					<span>{quotaSummary.label}</span>
				</button>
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
	<p class="dada-composer-hint">
		{#if fileError}
			{fileError}
		{:else if balance?.unconfigured}
			预览模式：请先在 <code>src/components/dada/config.ts</code> 配置 Cloudflare Worker 地址
		{:else}
			可拖入 .py 或 .html 在本地预览 · 会话仅保存在本机 · 重要信息请核实
		{/if}
	</p>
{/snippet}

<style>
	.dada-shell {
		--dada-bg: rgba(9, 10, 14, 0.86);
		--dada-panel: rgba(16, 17, 22, 0.82);
		--dada-surface: rgba(255, 255, 255, 0.045);
		--dada-surface-hover: rgba(255, 255, 255, 0.085);
		--dada-border: rgba(255, 255, 255, 0.1);
		--dada-border-soft: rgba(255, 255, 255, 0.07);
		--dada-text: #f4f5f8;
		--dada-text-muted: rgba(226, 229, 240, 0.62);
		--dada-text-dim: rgba(226, 229, 240, 0.44);
		--dada-accent-bg: linear-gradient(170deg, #ffffff, #d3d3d9);
		--dada-accent-fg: #121211;
		--dada-nav-safe: calc(clamp(12px, 1.5vw, 22px) + 52px);

		position: relative;
		display: flex;
		width: 100%;
		height: 100dvh;
		padding-top: var(--dada-nav-safe);
		box-sizing: border-box;
		color: var(--dada-text);
		color-scheme: dark;
		overflow: hidden;
	}

	/* === Sidebar === */
	.dada-sidebar {
		flex: none;
		width: 264px;
		height: 100%;
		overflow: hidden;
		transition: width 0.24s cubic-bezier(0.25, 0.46, 0.45, 0.94);
		border-right: 1px solid var(--dada-border-soft);
		background: var(--dada-panel);
		backdrop-filter: blur(22px);
		-webkit-backdrop-filter: blur(22px);
	}

	.dada-shell.dada-sidebar-collapsed .dada-sidebar {
		width: 0;
		border-right-color: transparent;
	}

	.dada-sidebar-inner {
		display: flex;
		flex-direction: column;
		width: 264px;
		height: 100%;
		padding: 12px 10px 14px;
		box-sizing: border-box;
	}

	.dada-sidebar-top {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-bottom: 12px;
	}

	.dada-new-chat-btn {
		flex: 1;
		display: flex;
		align-items: center;
		gap: 8px;
		height: 38px;
		padding: 0 12px;
		border-radius: 12px;
		border: 1px solid var(--dada-border);
		background: var(--dada-surface);
		color: var(--dada-text);
		font-size: 0.88rem;
		font-weight: 600;
		cursor: pointer;
		transition: background 0.15s, border-color 0.15s;
	}

	.dada-new-chat-btn:hover {
		background: var(--dada-surface-hover);
		border-color: rgba(255, 255, 255, 0.18);
	}

	.dada-new-chat-btn svg {
		width: 16px;
		height: 16px;
	}

	.dada-icon-btn {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		flex: none;
		border-radius: 10px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--dada-text-muted);
		cursor: pointer;
		transition: background 0.15s, color 0.15s;
	}

	.dada-icon-btn:hover {
		background: var(--dada-surface-hover);
		color: #fff;
	}

	.dada-icon-btn svg {
		width: 18px;
		height: 18px;
	}

	.dada-history-label {
		padding: 4px 10px 6px;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		color: var(--dada-text-dim);
	}

	.dada-history-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding-right: 2px;
	}

	.dada-history-list::-webkit-scrollbar,
	.dada-messages-scroll::-webkit-scrollbar {
		width: 6px;
	}

	.dada-history-list::-webkit-scrollbar-thumb,
	.dada-messages-scroll::-webkit-scrollbar-thumb {
		background: rgba(255, 255, 255, 0.16);
		border-radius: 999px;
	}

	.dada-history-list::-webkit-scrollbar-track,
	.dada-messages-scroll::-webkit-scrollbar-track {
		background: transparent;
	}

	.dada-history-item {
		position: relative;
		display: flex;
		align-items: center;
		border-radius: 10px;
		transition: background 0.14s;
	}

	.dada-history-item:hover {
		background: rgba(255, 255, 255, 0.06);
	}

	.dada-history-active {
		background: rgba(255, 255, 255, 0.1);
	}

	.dada-history-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		padding: 8px 10px;
		border: 0;
		background: transparent;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}

	.dada-history-title {
		width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.85rem;
		font-weight: 500;
		color: var(--dada-text);
	}

	.dada-history-time {
		font-size: 0.7rem;
		color: var(--dada-text-dim);
	}

	.dada-history-actions {
		display: flex;
		align-items: center;
		gap: 2px;
		padding-right: 6px;
		opacity: 0;
		transition: opacity 0.14s;
	}

	.dada-history-item:hover .dada-history-actions,
	.dada-history-item:focus-within .dada-history-actions,
	.dada-history-active .dada-history-actions {
		opacity: 1;
	}

	.dada-mini-btn {
		display: grid;
		place-items: center;
		min-width: 24px;
		height: 24px;
		padding: 0 4px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--dada-text-muted);
		cursor: pointer;
		transition: background 0.14s, color 0.14s;
	}

	.dada-mini-btn:hover {
		background: rgba(255, 255, 255, 0.12);
		color: #fff;
	}

	.dada-mini-danger {
		background: rgba(248, 113, 113, 0.22);
		color: #fca5a5;
	}

	.dada-mini-btn svg {
		width: 13px;
		height: 13px;
	}

	.dada-confirm-text {
		font-size: 0.68rem;
		font-weight: 600;
		white-space: nowrap;
	}

	.dada-rename-input {
		width: 100%;
		margin: 4px 6px;
		padding: 6px 8px;
		border-radius: 8px;
		border: 1px solid rgba(255, 255, 255, 0.3);
		background: rgba(0, 0, 0, 0.45);
		color: #fff;
		font-size: 0.85rem;
		outline: none;
	}

	.dada-sidebar-footer {
		margin-top: 10px;
		padding-top: 10px;
		border-top: 1px solid var(--dada-border-soft);
	}

	.dada-quota-card {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 10px;
		border-radius: 14px;
		border: 1px solid var(--dada-border);
		background: var(--dada-surface);
		color: var(--dada-text);
		text-align: left;
		cursor: pointer;
		transition: background 0.15s, border-color 0.15s;
	}

	.dada-quota-card:hover {
		background: var(--dada-surface-hover);
		border-color: rgba(255, 255, 255, 0.18);
	}

	.dada-quota-icon {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		flex: none;
		border-radius: 10px;
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}

	.dada-quota-icon svg {
		width: 16px;
		height: 16px;
	}

	.dada-quota-meta {
		display: grid;
		gap: 2px;
		min-width: 0;
	}

	.dada-quota-title {
		font-size: 0.84rem;
		font-weight: 620;
		color: #fff;
	}

	.dada-quota-sub {
		font-size: 0.74rem;
		color: var(--dada-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	/* === Main Area === */
	.dada-main {
		position: relative;
		flex: 1;
		min-width: 0;
		height: 100%;
		display: flex;
		flex-direction: column;
	}

	.dada-topbar {
		display: flex;
		align-items: center;
		gap: 6px;
		height: 46px;
		padding: 0 14px;
		flex: none;
	}

	.dada-topbar-toggle,
	.dada-topbar-new {
		display: none;
	}

	.dada-shell.dada-sidebar-collapsed .dada-topbar-toggle,
	.dada-shell.dada-sidebar-collapsed .dada-topbar-new {
		display: grid;
	}

	.dada-topbar-title {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		font-size: 0.92rem;
		font-weight: 650;
		color: rgba(255, 255, 255, 0.88);
		margin-left: 2px;
	}

	.dada-brand-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: linear-gradient(145deg, #fff, #9ca3af);
		box-shadow: 0 0 10px rgba(255, 255, 255, 0.55);
	}

	.dada-topbar-quota {
		margin-left: auto;
		display: none;
		align-items: center;
		padding: 5px 11px;
		border-radius: 999px;
		border: 1px solid var(--dada-border);
		background: var(--dada-surface);
		color: var(--dada-text);
		font-size: 0.74rem;
		font-variant-numeric: tabular-nums;
		cursor: pointer;
	}

	/* === Empty State === */
	.dada-empty-stage {
		flex: 1;
		display: grid;
		place-items: center;
		padding: 0 18px 8vh;
		overflow-y: auto;
	}

	.dada-empty-inner {
		width: min(100%, 48rem);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		animation: dada-rise 0.3s cubic-bezier(0.22, 1, 0.36, 1);
	}

	.dada-greeting {
		margin: 0;
		font-size: clamp(1.75rem, 3.6vw, 2.35rem);
		font-weight: 650;
		letter-spacing: -0.02em;
		text-align: center;
		background: linear-gradient(180deg, #ffffff 30%, rgba(255, 255, 255, 0.72));
		background-clip: text;
		-webkit-background-clip: text;
		color: transparent;
	}

	.dada-greeting-sub {
		margin: -6px 0 8px;
		font-size: 0.9rem;
		color: var(--dada-text-muted);
		text-align: center;
	}

	.dada-composer-centered {
		width: 100%;
	}

	.dada-starters {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
		margin-top: 6px;
		max-width: 44rem;
	}

	.dada-starter-chip {
		padding: 8px 14px;
		border-radius: 999px;
		border: 1px solid var(--dada-border);
		background: rgba(255, 255, 255, 0.04);
		color: rgba(244, 245, 248, 0.8);
		font-size: 0.82rem;
		cursor: pointer;
		transition: background 0.16s, border-color 0.16s, transform 0.16s;
	}

	.dada-starter-chip:hover {
		background: rgba(255, 255, 255, 0.1);
		border-color: rgba(255, 255, 255, 0.22);
		color: #fff;
		transform: translateY(-1px);
	}

	/* === Messages Stream === */
	.dada-messages-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 12px 18px 24px;
		overscroll-behavior: contain;
	}

	.dada-messages-list {
		width: min(100%, 48rem);
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 24px;
	}

	.dada-msg-row {
		display: flex;
		width: 100%;
	}

	.dada-msg-user {
		justify-content: flex-end;
	}

	.dada-user-bubble {
		max-width: min(82%, 38rem);
		padding: 11px 16px;
		border-radius: 20px 20px 6px 20px;
		background: rgba(255, 255, 255, 0.1);
		border: 1px solid rgba(255, 255, 255, 0.12);
		backdrop-filter: blur(12px);
		color: #fff;
		font-size: 0.96rem;
		line-height: 1.62;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.dada-msg-assistant {
		align-items: flex-start;
		gap: 12px;
	}

	.dada-avatar {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		flex: none;
		margin-top: 2px;
		border-radius: 50%;
		background: linear-gradient(155deg, #27272e, #121216);
		border: 1px solid rgba(255, 255, 255, 0.14);
		color: #f6f4ef;
	}

	.dada-avatar svg {
		width: 15px;
		height: 15px;
	}

	.dada-assistant-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.dada-assistant-meta {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 0.78rem;
	}

	.dada-assistant-name {
		font-weight: 650;
		color: rgba(255, 255, 255, 0.9);
	}

	.dada-assistant-model {
		color: var(--dada-text-dim);
		padding: 1px 7px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.05);
		border: 1px solid rgba(255, 255, 255, 0.07);
	}

	.dada-reasoning {
		border-radius: 12px;
		border: 1px solid rgba(255, 255, 255, 0.08);
		background: rgba(255, 255, 255, 0.03);
		padding: 8px 12px;
		font-size: 0.84rem;
		color: var(--dada-text-muted);
	}

	.dada-reasoning-summary {
		cursor: pointer;
		font-weight: 600;
		user-select: none;
	}

	.dada-reasoning-text {
		margin-top: 6px;
		white-space: pre-wrap;
		line-height: 1.55;
		color: rgba(226, 229, 240, 0.56);
	}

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
		gap: 6px;
		margin-top: 2px;
	}

	.dada-msg-action-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 9px;
		border-radius: 8px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--dada-text-dim);
		font-size: 0.76rem;
		cursor: pointer;
		transition: background 0.14s, color 0.14s;
	}

	.dada-msg-action-btn:hover {
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}

	.dada-msg-action-btn svg {
		width: 13px;
		height: 13px;
	}

	/* === Markdown Content (scoped under .dada-markdown) === */
	.dada-markdown {
		font-size: 0.96rem;
		line-height: 1.72;
		color: rgba(244, 245, 248, 0.94);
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
		font-size: 1.45rem;
	}
	.dada-markdown :global(.dada-h2) {
		font-size: 1.25rem;
	}
	.dada-markdown :global(.dada-h3) {
		font-size: 1.1rem;
	}
	.dada-markdown :global(.dada-h4),
	.dada-markdown :global(.dada-h5),
	.dada-markdown :global(.dada-h6) {
		font-size: 1rem;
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
		color: #93c5fd;
		text-decoration: underline;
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

	.dada-user-code { width: min(100%, 44rem); min-width: 0; }
	.dada-markdown :global(.dada-output) {
		background: #14161d;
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
		font: 0.86rem/1.55 ui-monospace, monospace;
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
		background: rgba(6, 7, 10, 0.88);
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
		font-size: 0.73rem;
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
		font-size: 0.78rem;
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
		font-size: 0.85rem;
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
		margin: 0.8em 0;
		overflow-x: auto;
		border-radius: 12px;
		border: 1px solid rgba(255, 255, 255, 0.1);
	}

	.dada-markdown :global(.dada-table) {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.88rem;
	}

	.dada-markdown :global(.dada-table th),
	.dada-markdown :global(.dada-table td) {
		padding: 8px 12px;
		border-bottom: 1px solid rgba(255, 255, 255, 0.08);
		text-align: left;
	}

	.dada-markdown :global(.dada-table th) {
		background: rgba(255, 255, 255, 0.06);
		font-weight: 650;
		color: #fff;
	}

	.dada-markdown :global(.dada-table tr:last-child td) {
		border-bottom: 0;
	}

	.dada-markdown :global(.dada-math-block) {
		margin: 0.8em 0;
		padding: 10px 12px;
		overflow-x: auto;
		border-radius: 12px;
		background: rgba(255, 255, 255, 0.03);
		border: 1px solid rgba(255, 255, 255, 0.07);
	}

	.dada-markdown :global(.katex) {
		color: #f4f5f8;
	}

	/* === Generated Images === */
	.dada-image-grid {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-top: 6px;
	}

	.dada-image-card {
		margin: 0;
		width: min(100%, 380px);
		border-radius: 16px;
		border: 1px solid rgba(255, 255, 255, 0.12);
		background: rgba(12, 13, 18, 0.8);
		overflow: hidden;
	}

	.dada-image-btn {
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		background: transparent;
		cursor: zoom-in;
	}

	.dada-generated-img {
		display: block;
		width: 100%;
		height: auto;
	}

	.dada-image-bar {
		display: flex;
		justify-content: flex-end;
		padding: 7px 12px;
		border-top: 1px solid rgba(255, 255, 255, 0.08);
		background: rgba(255, 255, 255, 0.03);
	}

	.dada-img-download {
		font-size: 0.76rem;
		font-weight: 600;
		color: rgba(244, 245, 248, 0.88);
		text-decoration: none;
		padding: 3px 10px;
		border-radius: 8px;
		border: 1px solid rgba(255, 255, 255, 0.14);
		background: rgba(255, 255, 255, 0.06);
		transition: background 0.15s, color 0.15s;
	}

	.dada-img-download:hover {
		background: rgba(255, 255, 255, 0.16);
		color: #fff;
	}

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

	/* === Composer Pill === */
	.dada-composer-dock {
		flex: none;
		padding: 6px 18px max(14px, env(safe-area-inset-bottom));
		background: linear-gradient(to top, rgba(9, 10, 14, 0.94) 58%, transparent);
	}

	.dada-composer-wrap {
		width: min(100%, 48rem);
		margin: 0 auto;
	}

	.dada-composer-card {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px 12px 10px 18px;
		border-radius: 26px;
		background: linear-gradient(160deg, rgba(32, 33, 40, 0.88), rgba(15, 16, 21, 0.92));
		border: 1px solid rgba(255, 255, 255, 0.12);
		backdrop-filter: blur(20px);
		-webkit-backdrop-filter: blur(20px);
		box-shadow: 0 12px 38px rgba(0, 0, 0, 0.42);
		transition: border-color 0.16s, box-shadow 0.16s;
	}

	.dada-composer-card:focus-within {
		border-color: rgba(255, 255, 255, 0.28);
		box-shadow: 0 14px 42px rgba(0, 0, 0, 0.52);
	}

	.dada-textarea {
		width: 100%;
		min-height: 26px;
		max-height: 180px;
		padding: 2px 4px 0 0;
		border: 0;
		background: transparent;
		color: #fff;
		font-family: inherit;
		font-size: 0.97rem;
		line-height: 1.55;
		resize: none;
		outline: none;
		overflow-y: auto;
	}

	.dada-textarea::placeholder {
		color: rgba(226, 229, 240, 0.42);
	}

	.dada-composer-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.dada-composer-left {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		min-width: 0;
	}

	.dada-model-wrap {
		position: relative;
		display: inline-flex;
		align-items: center;
	}

	.dada-model-select {
		height: 30px;
		padding: 0 26px 0 11px;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.1);
		background: rgba(255, 255, 255, 0.06);
		color: rgba(255, 255, 255, 0.9);
		font-size: 0.78rem;
		font-weight: 550;
		cursor: pointer;
		outline: none;
		transition: background 0.14s, border-color 0.14s;
	}

	.dada-model-select:hover {
		background: rgba(255, 255, 255, 0.11);
		border-color: rgba(255, 255, 255, 0.2);
	}

	.dada-model-select option {
		background: #14151a;
		color: #f4f5f8;
	}

	.dada-composer-quota {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 30px;
		padding: 0 11px;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.08);
		background: rgba(255, 255, 255, 0.035);
		color: rgba(235, 237, 245, 0.72);
		font-size: 0.76rem;
		font-variant-numeric: tabular-nums;
		cursor: pointer;
		transition: background 0.14s, color 0.14s;
	}

	.dada-composer-quota:hover {
		background: rgba(255, 255, 255, 0.09);
		color: #fff;
	}

	.dada-quota-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: #86efac;
	}

	.dada-quota-dot-key {
		background: #93c5fd;
	}

	.dada-send-btn {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		flex: none;
		border-radius: 50%;
		border: 0;
		background: var(--dada-accent-bg);
		color: var(--dada-accent-fg);
		cursor: pointer;
		transition: transform 0.16s, opacity 0.16s;
	}

	.dada-send-btn:hover:not(:disabled) {
		transform: scale(1.06);
	}

	.dada-send-btn:active:not(:disabled) {
		transform: scale(0.94);
	}

	.dada-send-btn:disabled {
		opacity: 0.32;
		cursor: not-allowed;
	}

	.dada-send-btn svg {
		width: 17px;
		height: 17px;
	}

	.dada-stop-btn {
		background: rgba(255, 255, 255, 0.92);
		color: #111;
	}

	.dada-composer-hint {
		margin: 7px 0 0;
		text-align: center;
		font-size: 0.72rem;
		color: var(--dada-text-dim);
		line-height: 1.4;
	}

	.dada-composer-hint code {
		font-family: var(--font-jetbrains-mono), ui-monospace, monospace;
		font-size: 0.7rem;
		color: rgba(255, 255, 255, 0.66);
	}

	/* === Mobile Drawer === */
	.dada-drawer-backdrop {
		display: none;
	}

	@media (max-width: 859px) {
		.dada-sidebar {
			position: fixed;
			top: 0;
			left: 0;
			bottom: 0;
			z-index: 95;
			width: 280px !important;
			max-width: 84vw;
			transform: translateX(-104%);
			transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
			border-right: 1px solid var(--dada-border);
			background: rgba(14, 15, 20, 0.97);
			box-shadow: 16px 0 48px rgba(0, 0, 0, 0.6);
		}

		.dada-sidebar.dada-drawer-open {
			transform: translateX(0);
		}

		.dada-sidebar-inner {
			width: 100%;
			padding-top: var(--dada-nav-safe);
		}

		.dada-textarea,
		.dada-rename-input {
			font-size: 16px;
		}

		.dada-drawer-backdrop {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 90;
			background: rgba(0, 0, 0, 0.58);
			backdrop-filter: blur(4px);
		}

		.dada-topbar-toggle,
		.dada-topbar-new {
			display: grid;
		}

		.dada-topbar-quota {
			display: inline-flex;
		}

		.dada-history-actions {
			opacity: 1;
		}

		.dada-empty-stage {
			padding-inline: 12px;
		}

		.dada-messages-scroll {
			padding-inline: 12px;
		}

		.dada-composer-dock {
			padding-inline: 10px;
		}

		.dada-composer-card {
			border-radius: 22px;
			padding: 10px 10px 9px 14px;
		}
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

	@keyframes dada-rise {
		from {
			opacity: 0;
			transform: translateY(10px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}
</style>
