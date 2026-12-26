<script lang="ts">
import type { DadaBalanceInfo } from "./types";

interface Props {
	open: boolean;
	accessKey: string;
	balance: DadaBalanceInfo | null;
	loading: boolean;
	onClose: () => void;
	onApplyKey: (newKey: string) => Promise<void>;
	onClearKey: () => void;
	onRefresh: () => void;
}

let {
	open,
	accessKey,
	balance,
	loading,
	onClose,
	onApplyKey,
	onClearKey,
	onRefresh,
}: Props = $props();

let keyInput = $state("");
let inputError = $state("");
let inputEl = $state<HTMLInputElement | null>(null);

$effect(() => {
	if (open) {
		keyInput = "";
		inputError = "";
		requestAnimationFrame(() => inputEl?.focus({ preventScroll: true }));
	}
});

const isKeyMode = $derived(
	!!accessKey && balance?.mode === "key" && balance?.valid,
);

const freePercent = $derived.by(() => {
	const limit = balance?.freeLimit ?? 15;
	const rem = balance?.freeRemaining ?? limit;
	if (limit <= 0) return 0;
	return Math.max(0, Math.min(100, (rem / limit) * 100));
});

const keyPercent = $derived.by(() => {
	const budget = balance?.budgetCny ?? 0;
	const rem = balance?.remainingCny ?? 0;
	if (budget <= 0) return 0;
	return Math.max(0, Math.min(100, (rem / budget) * 100));
});

function formatCny(val?: number, precision = 2): string {
	if (typeof val !== "number" || !Number.isFinite(val)) return "0.00";
	const clamped = Math.max(0, val);
	if (precision === 4) {
		return clamped.toFixed(4).replace(/(\.\d{2})\d*?0+$/, "$1");
	}
	return clamped.toFixed(2);
}

async function handleSubmit(event: Event) {
	event.preventDefault();
	const cleaned = keyInput.trim().toUpperCase();
	if (!cleaned) {
		inputError = "请输入站长发放的专属密钥（如 DADA-XXXX-XXXX）";
		return;
	}
	inputError = "";
	await onApplyKey(cleaned);
}

function handleKeydown(event: KeyboardEvent) {
	if (open && event.key === "Escape") {
		event.stopPropagation();
		onClose();
	}
}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		class="dada-modal-backdrop"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget) onClose();
		}}
	>
		<div
			class="dada-modal"
			role="dialog"
			aria-modal="true"
			aria-labelledby="dada-modal-title"
		>
			<div class="dada-modal-header">
				<div>
					<h2 id="dada-modal-title" class="dada-modal-title">密钥与额度</h2>
					<p class="dada-modal-sub">
						{#if isKeyMode}
							当前使用专属密钥模式，按真实 token 精准扣费
						{:else}
							当前为公益免费模式，填入专属密钥可享更高额度
						{/if}
					</p>
				</div>
				<button
					type="button"
					class="dada-icon-btn"
					aria-label="关闭弹窗"
					onclick={onClose}
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
						<path d="M6 6l12 12M18 6L6 18" />
					</svg>
				</button>
			</div>

			<div class="dada-mode-row">
				<span class="dada-mode-pill" class:dada-mode-pill-key={isKeyMode}>
					{isKeyMode ? "专属密钥模式" : "公益免费模式"}
				</span>
				<button
					type="button"
					class="dada-text-btn"
					disabled={loading}
					onclick={onRefresh}
				>
					{loading ? "查询中…" : "刷新状态"}
				</button>
			</div>

			{#if balance?.unconfigured}
				<div class="dada-alert dada-alert-warn">
					后端代理地址尚未配置：请在 <code>src/components/dada/config.ts</code> 顶部填入 Cloudflare Worker 地址后再校验密钥。
				</div>
			{/if}

			{#if isKeyMode}
				<div class="dada-stats-grid">
					<div class="dada-stat-card">
						<span class="dada-stat-label">总额度</span>
						<strong class="dada-stat-value">¥{formatCny(balance?.budgetCny, 2)}</strong>
					</div>
					<div class="dada-stat-card">
						<span class="dada-stat-label">已用金额</span>
						<strong class="dada-stat-value">¥{formatCny(balance?.usedCny, 4)}</strong>
					</div>
					<div class="dada-stat-card dada-stat-highlight">
						<span class="dada-stat-label">剩余金额</span>
						<strong class="dada-stat-value">¥{formatCny(balance?.remainingCny, 4)}</strong>
					</div>
				</div>

				<div class="dada-progress-track" aria-label="剩余额度比例">
					<div class="dada-progress-fill" style={`width: ${keyPercent}%`}></div>
				</div>

				<div class="dada-key-meta">
					<span>密钥：<code>•••• ···· {accessKey.length > 8 ? accessKey.slice(-4) : ""}</code></span>
					{#if balance?.note}
						<span class="dada-key-note">{balance.note}</span>
					{/if}
				</div>
			{:else}
				<div class="dada-free-card">
					<div class="dada-free-top">
						<span>今日剩余免费次数</span>
						<strong>
							{balance?.freeRemaining ?? 15} / {balance?.freeLimit ?? 15} 次
						</strong>
					</div>
					<div class="dada-progress-track" aria-label="今日免费剩余比例">
						<div class="dada-progress-fill" style={`width: ${freePercent}%`}></div>
					</div>
					<p class="dada-free-tip">按北京时间每日 00:00 自动重置，无需登录即可体验。</p>
				</div>
			{/if}

			<form class="dada-key-form" onsubmit={handleSubmit}>
				<label for="dada-key-input" class="dada-key-label">
					{isKeyMode ? "更换专属密钥" : "输入专属密钥"}
				</label>
				<div class="dada-key-input-row">
					<input
						bind:this={inputEl}
						bind:value={keyInput}
						id="dada-key-input"
						class="dada-key-input"
						type="password"
						placeholder="DADA-XXXX-XXXX"
						autocomplete="off"
						spellcheck="false"
					/>
					<button
						type="submit"
						class="dada-btn-primary"
						disabled={loading}
					>
						{loading ? "校验中…" : "验证启用"}
					</button>
				</div>
				{#if inputError}
					<p class="dada-alert dada-alert-error">{inputError}</p>
				{:else if balance?.error}
					<p class="dada-alert dada-alert-error">{balance.error}</p>
				{/if}
			</form>

			{#if accessKey}
				<div class="dada-modal-footer">
					<button
						type="button"
						class="dada-btn-ghost"
						onclick={onClearKey}
					>
						清除密钥，切回公益免费模式
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.dada-modal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 120;
		display: grid;
		place-items: center;
		padding: 16px;
		background: rgba(5, 6, 10, 0.72);
		backdrop-filter: blur(12px);
		-webkit-backdrop-filter: blur(12px);
		animation: dada-fade-in 0.16s ease-out;
	}

	.dada-modal {
		width: min(100%, 440px);
		border-radius: 22px;
		padding: 22px;
		background: linear-gradient(165deg, rgba(30, 31, 38, 0.96), rgba(14, 15, 19, 0.98));
		border: 1px solid rgba(255, 255, 255, 0.11);
		box-shadow: 0 24px 64px rgba(0, 0, 0, 0.58);
		color: #f4f4f6;
		display: grid;
		gap: 16px;
	}

	.dada-modal-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}

	.dada-modal-title {
		margin: 0;
		font-size: 1.15rem;
		font-weight: 680;
		letter-spacing: -0.01em;
		color: #fafbff;
	}

	.dada-modal-sub {
		margin: 4px 0 0;
		font-size: 0.84rem;
		color: rgba(235, 237, 245, 0.6);
		line-height: 1.45;
	}

	.dada-icon-btn {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		flex: none;
		border-radius: 10px;
		border: 1px solid transparent;
		background: transparent;
		color: rgba(255, 255, 255, 0.68);
		cursor: pointer;
		transition: background 0.15s, color 0.15s;
	}

	.dada-icon-btn:hover {
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}

	.dada-icon-btn svg {
		width: 17px;
		height: 17px;
	}

	.dada-mode-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.dada-mode-pill {
		display: inline-flex;
		align-items: center;
		padding: 4px 10px;
		border-radius: 999px;
		font-size: 0.76rem;
		font-weight: 600;
		color: rgba(255, 255, 255, 0.82);
		background: rgba(255, 255, 255, 0.08);
		border: 1px solid rgba(255, 255, 255, 0.1);
	}

	.dada-mode-pill-key {
		background: linear-gradient(170deg, #fff, #d3d3d9);
		color: #121211;
		border-color: transparent;
	}

	.dada-text-btn {
		border: 0;
		background: transparent;
		color: rgba(255, 255, 255, 0.65);
		font-size: 0.82rem;
		cursor: pointer;
		padding: 4px 8px;
		border-radius: 8px;
		transition: background 0.15s, color 0.15s;
	}

	.dada-text-btn:hover:not(:disabled) {
		background: rgba(255, 255, 255, 0.07);
		color: #fff;
	}

	.dada-text-btn:disabled {
		opacity: 0.5;
		cursor: wait;
	}

	.dada-stats-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 10px;
	}

	.dada-stat-card {
		display: grid;
		gap: 4px;
		padding: 12px;
		border-radius: 14px;
		background: rgba(255, 255, 255, 0.045);
		border: 1px solid rgba(255, 255, 255, 0.085);
	}

	.dada-stat-highlight {
		background: rgba(255, 255, 255, 0.09);
		border-color: rgba(255, 255, 255, 0.18);
	}

	.dada-stat-label {
		font-size: 0.74rem;
		color: rgba(235, 237, 245, 0.58);
	}

	.dada-stat-value {
		font-size: 1.05rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: #fff;
	}

	.dada-free-card {
		display: grid;
		gap: 10px;
		padding: 14px;
		border-radius: 14px;
		background: rgba(255, 255, 255, 0.045);
		border: 1px solid rgba(255, 255, 255, 0.085);
	}

	.dada-free-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-size: 0.88rem;
		color: rgba(255, 255, 255, 0.85);
	}

	.dada-free-top strong {
		font-variant-numeric: tabular-nums;
		color: #fff;
	}

	.dada-free-tip {
		margin: 0;
		font-size: 0.78rem;
		color: rgba(235, 237, 245, 0.55);
	}

	.dada-progress-track {
		height: 6px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.08);
		overflow: hidden;
	}

	.dada-progress-fill {
		height: 100%;
		border-radius: inherit;
		background: linear-gradient(90deg, rgba(255, 255, 255, 0.65), #ffffff);
		transition: width 0.35s ease;
	}

	.dada-key-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: 0.8rem;
		color: rgba(235, 237, 245, 0.6);
	}

	.dada-key-meta code {
		color: #f4f4f6;
		font-family: var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, monospace;
	}

	.dada-key-note {
		padding: 2px 8px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.06);
	}

	.dada-key-form {
		display: grid;
		gap: 8px;
	}

	.dada-key-label {
		font-size: 0.82rem;
		font-weight: 600;
		color: rgba(255, 255, 255, 0.82);
	}

	.dada-key-input-row {
		display: flex;
		gap: 8px;
	}

	.dada-key-input {
		flex: 1;
		min-width: 0;
		height: 40px;
		padding: 0 13px;
		border-radius: 12px;
		border: 1px solid rgba(255, 255, 255, 0.12);
		background: rgba(0, 0, 0, 0.35);
		color: #fff;
		font-family: var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, monospace;
		font-size: 0.9rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		outline: none;
		transition: border-color 0.15s;
	}

	.dada-key-input:focus {
		border-color: rgba(255, 255, 255, 0.42);
	}

	.dada-key-input::placeholder {
		color: rgba(255, 255, 255, 0.32);
	}

	.dada-btn-primary {
		flex: none;
		height: 40px;
		padding: 0 16px;
		border-radius: 12px;
		border: 0;
		background: linear-gradient(170deg, #fff, #d3d3d9);
		color: #121211;
		font-size: 0.86rem;
		font-weight: 650;
		cursor: pointer;
		transition: transform 0.15s, opacity 0.15s;
	}

	.dada-btn-primary:hover:not(:disabled) {
		transform: translateY(-1px);
	}

	.dada-btn-primary:disabled {
		opacity: 0.6;
		cursor: wait;
	}

	.dada-alert {
		margin: 0;
		padding: 10px 12px;
		border-radius: 11px;
		font-size: 0.8rem;
		line-height: 1.5;
	}

	.dada-alert code {
		font-family: var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, monospace;
		font-size: 0.78rem;
	}

	.dada-alert-warn {
		background: rgba(250, 204, 21, 0.1);
		border: 1px solid rgba(250, 204, 21, 0.28);
		color: #fde68a;
	}

	.dada-alert-error {
		background: rgba(248, 113, 113, 0.12);
		border: 1px solid rgba(248, 113, 113, 0.32);
		color: #fca5a5;
	}

	.dada-modal-footer {
		display: flex;
		justify-content: flex-end;
		border-top: 1px solid rgba(255, 255, 255, 0.08);
		padding-top: 12px;
	}

	.dada-btn-ghost {
		border: 1px solid rgba(255, 255, 255, 0.12);
		background: transparent;
		color: rgba(255, 255, 255, 0.72);
		font-size: 0.82rem;
		padding: 7px 12px;
		border-radius: 10px;
		cursor: pointer;
		transition: background 0.15s, color 0.15s, border-color 0.15s;
	}

	.dada-btn-ghost:hover {
		background: rgba(248, 113, 113, 0.12);
		border-color: rgba(248, 113, 113, 0.35);
		color: #fca5a5;
	}

	@keyframes dada-fade-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	@media (max-width: 859px) {
		.dada-key-input {
			font-size: 16px;
		}
	}

	@media (max-width: 480px) {
		.dada-stats-grid {
			grid-template-columns: 1fr;
		}
	}
</style>
