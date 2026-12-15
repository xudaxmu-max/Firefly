<script lang="ts">
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import { onMount } from "svelte";
import type { SearchResult } from "@/global";
import { createPostSearch } from "@/utils/post-search";

export let title = i18n(I18nKey.search);

let keyword = "";
let results: SearchResult[] | null = [];
let isSearching = false;
const search = createPostSearch((matches) => {
	results = matches;
	isSearching = false;
});

function update(value: string) {
	keyword = value;
	results = [];
	isSearching = Boolean(value.trim());
	search(value);
}

onMount(() => {
	update(new URLSearchParams(location.search).get("q") ?? "");
	return () => search("");
});
</script>

<section aria-label={title}>
	<input
		type="search"
		aria-label={title}
		placeholder="搜索文章"
		value={keyword}
		on:input={(event) => update(event.currentTarget.value)}
	/>
	<div role="status">
		{#if keyword.trim()}
			{#if isSearching}
				<p>{i18n(I18nKey.searchLoading)}</p>
			{:else if !results}
				<p>搜索暂时不可用</p>
			{:else if !results.length}
				<p>{i18n(I18nKey.searchNoResults)}</p>
			{:else}
				<span class="sr-only">找到 {results.length} 条匹配结果</span>
			{/if}
		{/if}
	</div>
	{#if results?.length}
		<ul>
			{#each results as result (result.url)}
				<li>
					<a href={result.url}>
						<h2>{result.meta.title}</h2>
						{#if result.excerpt}<p>{result.excerpt}</p>{/if}
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	section {
		max-width: 48rem;
		margin-inline: auto;
	}
	input {
		margin-bottom: 1.5rem;
		padding: 0.9rem 1.4rem;
		font-size: 1rem;
		color: inherit;
		background: transparent;
		width: 100%;
		border: 1px solid color-mix(in srgb, currentColor 45%, transparent);
		border-radius: 999px;
	}
	input::placeholder {
		color: inherit;
		opacity: 0.8;
	}
	a {
		display: block;
		padding-block: 1.5rem;
		border-bottom: 1px solid color-mix(in srgb, currentColor 20%, transparent);
		color: inherit;
		overflow-wrap: anywhere;
	}
	a:hover h2 {
		text-decoration: underline;
		text-underline-offset: 0.25em;
	}
	:is(a, input):focus-visible {
		outline: 2px solid currentColor;
		outline-offset: 4px;
	}
	h2 {
		font-size: 1.25rem;
		font-weight: 650;
	}
	p {
		margin-top: 0.5rem;
		line-height: 1.8;
	}
</style>
