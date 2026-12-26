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

const adjacent = $derived.by(() => {
	const start = Math.max(1, Math.min(page - 2, pages - 4));
	return Array.from({ length: Math.min(5, pages) }, (_, i) => start + i);
});

async function changePage(next: number) {
	if (next < 1 || next > pages || page === next) return;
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
        <button type="button" disabled={page === 1} aria-label="上一页" onclick={() => changePage(page - 1)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 5-5 5 5 5"/></svg></button>
        {#each adjacent as n}
          <button class="number" type="button" aria-label={"第 "+n+" 页"} aria-current={page===n?"page":undefined} onclick={()=>changePage(n)}>{n}</button>
        {/each}
        <button type="button" disabled={page === pages} aria-label="下一页" onclick={() => changePage(page + 1)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg></button>
        <label class="jump">
          <span aria-live="polite">第 {page} 页，共 {pages} 页</span>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 8 5 5 5-5"/></svg>
          <select value={page} aria-label="选择页码" onchange={(event) => changePage(Number(event.currentTarget.value))}>
           {#each Array(pages) as _, i}
            <option value={i + 1}>第 {i+1} 页</option>
           {/each}
          </select>
        </label>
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
	.show-pages {display:flex;align-items:center;justify-content:center;gap:.24rem;margin:2.1rem auto 0;font-size:.9rem;font-weight:550;font-variant-numeric:tabular-nums;}
 .show-pages button,.jump {height:2.55rem;border-radius:2rem;display:inline-flex;justify-content:center;align-items:center;color:inherit;cursor:pointer;}
 .show-pages button {min-width:2.55rem;}
 .show-pages button:not(.number),.jump {background:var(--rail);border:1px solid var(--edge);}
 .show-pages button:enabled:hover,.jump:hover {background:var(--active);}
 .show-pages button:disabled {opacity:.4;cursor:default;}
 .show-pages button.number[aria-current] {background:#242427;color:white;}
 :global(html.dark) .show-pages button.number[aria-current] {background:#f5f5f7;color:#1a1a1c;}
 .show-pages svg {width:1.17rem;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;}
 .jump {position:relative;margin-left:.6rem;gap:.5rem;padding-inline:1rem .7rem;font-size:.85rem;}
 .jump select {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;}
 .jump:focus-within {outline:2px solid currentColor;outline-offset:2px;}
 @container (max-width: 35rem) { .show-pages button.number {display:none;} .jump {order:1;margin:0 .35rem;} .show-pages button:last-of-type {order:2;} }
 @container (max-width: 58rem) { .shows { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
	@container (max-width: 38rem) { .shows { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
	@container (max-width: 29rem) {
		.shows { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	}
</style>
