<script lang="ts">
import QuotaRing from "./QuotaRing.svelte";
import { quotaView } from "./quota";
import type { DadaBalanceInfo } from "./types";

interface Props {
	open: boolean;
	accessKey: string;
	balance: DadaBalanceInfo | null;
	loading: boolean;
	onClose: () => void;
	onApplyKey: (newKey: string) => Promise<void>;
	onClearKey: () => void;
}

let {
	open,
	accessKey,
	balance,
	loading,
	onClose,
	onApplyKey,
	onClearKey,
}: Props = $props();

let keyInput = $state("");
let inputError = $state("");
let inputEl = $state<HTMLInputElement | null>(null);

$effect(() => {
	keyInput = "";
	inputError = "";
	if (!open) return;
	const frame = requestAnimationFrame(() =>
		inputEl?.focus({ preventScroll: true }),
	);
	return () => cancelAnimationFrame(frame);
});

const quota = $derived(quotaView(balance));

async function handleSubmit(event: Event) {
	event.preventDefault();
	const cleaned = keyInput.trim().toUpperCase();
	if (!cleaned) {
		inputError = "请输入专属密钥";
		return;
	}
	inputError = "";
	await onApplyKey(cleaned);
	keyInput = "";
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
				<h2 id="dada-modal-title" class="dada-modal-title">额度管理</h2>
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

			{#if quota}
				<div class="dada-quota-summary" aria-live="polite">
					<div class="dada-quota-row">
						<span>{quota.key ? "专属额度" : "每日限额"}</span>
						<div class="dada-quota-value">
							<QuotaRing percent={quota.percent} />
							剩余 {quota.ratio}
						</div>
					</div>
					<div class="dada-quota-row">
						<span>{quota.key ? "可用余额" : "今日可用"}</span>
						<strong>{quota.amount}</strong>
					</div>
					<div class="dada-quota-row">
						<span>{quota.key ? "总额度" : "每日总次数"}</span>
						<span>{quota.total}</span>
					</div>
					{#if quota.key}
						<div class="dada-quota-row">
							<span>已用金额</span>
							<span>{quota.used}</span>
						</div>
						{#if balance?.unlimitedDeepSeek}
							<div class="dada-quota-row">
								<span>校内 DeepSeek</span>
								<strong>不限次，不扣余额</strong>
							</div>
						{/if}
					{/if}
				</div>
			{:else if loading}
				<p class="dada-loading" role="status">正在查询额度…</p>
			{/if}

			<form class="dada-key-form" onsubmit={handleSubmit}>
				<label for="dada-key-input" class="dada-key-label">
					{accessKey ? "更换专属密钥" : "输入专属密钥"}
				</label>
				<div class="dada-key-input-row">
					<input
						bind:this={inputEl}
						bind:value={keyInput}
						id="dada-key-input"
						class="dada-key-input"
						type="password"
						autocomplete="off"
						autocapitalize="none"
						autocorrect="off"
						oninput={() => { inputError = ""; }}
						spellcheck="false"
					/>
					<button
						type="submit"
						class="dada-btn-primary"
						disabled={loading}
					>
						{loading && keyInput.trim() ? "启用中…" : "启用"}
					</button>
				</div>
				{#if inputError}
					<p role="alert" class="dada-alert dada-alert-error">{inputError}</p>
				{:else if balance?.error}
					<p role="alert" class="dada-alert dada-alert-error">{balance.error}</p>
				{/if}
			</form>

			{#if accessKey}
				<div class="dada-modal-footer">
					<button
						type="button"
						class="dada-btn-ghost"
						onclick={onClearKey}
					>
						清除密钥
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
		min-width: 0;
		grid-template-columns: minmax(0, 1fr);
		border-radius: 22px;
		padding: 22px;
		background: #252628;
		max-height: 90dvh;
		overflow-y: auto;
		border: 1px solid rgba(255, 255, 255, 0.11);
		box-shadow: 0 24px 64px rgba(0, 0, 0, 0.58);
		color: #f4f4f6;
		display: grid;
		gap: 16px;
	}

	.dada-modal-header {
		display: flex;
		align-items: center;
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

	.dada-quota-summary {
		display: grid;
		gap: 13px;
		padding: 17px 0;
		border-block: 1px solid #ffffff1a;
		font-size: .94rem;
		font-variant-numeric: tabular-nums;
	}
	.dada-quota-row, .dada-quota-value {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
	}
	.dada-quota-row > span:first-child, .dada-loading {
		color: #d1d1d4;
		font-size: .92rem;
	}
	.dada-quota-row strong { font-weight: 550; }
	.dada-quota-value { --quota-size: 24px; font-weight: 550; }

	.dada-key-form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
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
		outline: none;
		transition: border-color 0.15s;
	}

	.dada-key-input:focus {
		border-color: rgba(255, 255, 255, 0.42);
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

	@media (max-width: 400px) {
		.dada-modal { padding: 18px; }
		.dada-btn-primary { padding-inline: 12px; }
	}
</style>
