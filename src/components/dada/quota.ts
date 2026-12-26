import type { DadaBalanceInfo } from "./types";

interface QuotaView {
	key: boolean;
	percent: number;
	ratio: string;
	amount: string;
	total: string;
	used: string;
	label: string;
}
export function quotaView(balance: DadaBalanceInfo | null): QuotaView | null {
	if (!balance?.valid || balance.unconfigured || balance.error) return null;
	const key = balance.mode === "key";
	const limit = key
		? (balance.budgetUsd ?? balance.budgetCny)
		: balance.freeLimit;
	const left = key
		? (balance.remainingUsd ?? balance.remainingCny)
		: balance.freeRemaining;
	if (
		limit == null ||
		left == null ||
		!Number.isFinite(left) ||
		!Number.isFinite(limit)
	)
		return null;
	const remaining = Math.max(0, left);
	const percent = limit > 0 ? Math.min(100, (remaining * 100) / limit) : 0;
	const symbol = balance.budgetUsd != null ? "$" : "¥";
	const money = (n: number) =>
		symbol +
		n.toLocaleString("en-US", {
			minimumFractionDigits: 2,
			maximumFractionDigits: n > 0 && n < 0.0001 ? 9 : 4,
		});
	const amount = key ? money(remaining) : `${remaining} 次`;
	const total = key ? money(limit) : `${limit} 次`;
	const ratio =
		percent > 0 && percent < 1
			? "<1%"
			: percent < 100 && percent > 99
				? ">99%"
				: `${Math.round(percent)}%`;
	return {
		key,
		percent,
		ratio,
		amount,
		total,
		used: money(balance.usedUsd ?? balance.usedCny ?? 0),
		label: `剩余 ${amount}，共 ${total}`,
	};
}
