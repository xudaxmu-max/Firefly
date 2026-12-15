<script lang="ts">
import { onMount, tick } from "svelte";
import I18nKey from "@/i18n/i18nKey";
import { i18n } from "@/i18n/translation";
import type { StandardizedAnime } from "@/types/anime";
import AnimeCard from "./AnimeCard.svelte";
import AnimeDetailModal from "./AnimeDetailModal.svelte";

interface Props {
	items: StandardizedAnime[];
	isConfigured: boolean;
}

let { items, isConfigured }: Props = $props();
const pageSize = 12;
let grid: HTMLDivElement;
let shelf = $state<HTMLElement | null>(null);
let search = $state("");
let category = $state("");
let sort = $state("rating-desc");
let page = $state(1);
let selected = $state<StandardizedAnime | null>(null);
const normalize = (text: string) => text.normalize("NFKC").trim().toLowerCase();

const results = $derived.by(() => {
	const query = normalize(search);
	const filtered = items.filter(
		(item) =>
			(!category || item.category === category) &&
			(!query ||
				normalize(item.title).includes(query) ||
				normalize(item.originalTitle).includes(query)),
	);
	const direction = sort.endsWith("asc") ? 1 : -1;
	return filtered.sort((a, b) => {
		// 缺少评分或日期时，升降序都排在已知值之后。
		if (sort.startsWith("date")) {
			if (!a.date || !b.date) return Number(!a.date) - Number(!b.date);
			return direction * a.date.localeCompare(b.date);
		}
		if (!a.rating || !b.rating) return Number(!a.rating) - Number(!b.rating);
		return direction * (a.rating - b.rating);
	});
});
const pages = $derived(Math.ceil(results.length / pageSize));
const visible = $derived(results.slice((page - 1) * pageSize, page * pageSize));

onMount(() => {
	const host = grid.closest<HTMLElement>("[data-anime-shelf]");
	if (!host) return;
	shelf = host;
	const controller = new AbortController();
	const { signal } = controller;
	const input = host.querySelector<HTMLInputElement>('input[type="search"]');
	const type = host.querySelector<HTMLSelectElement>("[data-anime-category]");
	const order = host.querySelector<HTMLSelectElement>("[data-anime-sort]");
	function filter() {
		search = input?.value ?? "";
		category = type?.value ?? "";
		sort = order?.value || "rating-desc";
		page = 1;
	}
	filter();
	input?.addEventListener("input", filter, { signal });
	type?.addEventListener("change", filter, { signal });
	order?.addEventListener("change", filter, { signal });
	host.dataset.ready = "";
	return () => controller.abort();
});

$effect(() => {
	const count = shelf?.querySelector(".shelf-count");
	if (count) count.textContent = `${results.length} 部`;
});

async function changePage(next: number) {
	page = next;
	await tick();
	if (grid.getBoundingClientRect().top < 0) {
		grid.scrollIntoView({ block: "start", behavior: "instant" });
		grid.querySelector("button")?.focus({ preventScroll: true });
	}
}
</script>

<div class="shows" bind:this={grid}>
	{#each visible as anime (anime.link)}
		<AnimeCard {anime} onclick={(item) => { selected = item; }} />
	{:else}
		<p class="empty">{i18n(isConfigured ? I18nKey.animeNoResults : I18nKey.animeNotConfigured)}</p>
	{/each}
</div>

{#if pages > 1}
	<nav class="show-pages" aria-label="番剧分页">
		<button type="button" disabled={page === 1} onclick={() => changePage(page - 1)}>上一页</button>
		<select value={page} aria-label="选择页码" onchange={(event) => changePage(Number(event.currentTarget.value))}>
			{#each Array(pages) as _, i}
				<option value={i + 1}>{i + 1} / {pages}</option>
			{/each}
		</select>
		<button type="button" disabled={page === pages} onclick={() => changePage(page + 1)}>下一页</button>
	</nav>
{/if}

<AnimeDetailModal anime={selected} onclose={() => { selected = null; }} />

<style>
	.shows {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		gap: clamp(1.25rem, 2vw, 2rem) clamp(.75rem, 1.25vw, 1.5rem);
		margin-top: clamp(1.25rem, 1.8vw, 2rem);
		scroll-margin-top: 6rem;
	}
	.empty { grid-column: 1 / -1; color: var(--sub); padding: 5rem 0; text-align: center; }
	.show-pages {
		display: flex;
		justify-content: center;
		align-items: center;
		gap: .5rem;
		margin-top: 1.75rem;
	}
	.show-pages :is(button, select) {
		font-size: .85rem;
		font-variant-numeric: tabular-nums;
		color: inherit;
		background: var(--rail);
		border: 1px solid var(--edge);
		border-radius: 99px;
		padding-inline: .85rem;
		height: 2.55rem;
		cursor: pointer;
	}
	.show-pages button:disabled { cursor: default; opacity: .5; }
	.show-pages :is(button:enabled, select):hover { border-color: var(--sub); }
	@container (max-width: 58rem) { .shows { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
	@container (max-width: 38rem) { .shows { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
	@container (max-width: 29rem) {
		.shows { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.show-pages :is(button, select) { padding-inline: .65rem; font-size: .78rem; }
	}
</style>
