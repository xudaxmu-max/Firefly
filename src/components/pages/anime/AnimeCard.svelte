<script lang="ts">
import type { StandardizedAnime } from "@/types/anime";

interface Props {
	anime: StandardizedAnime;
	onclick: (anime: StandardizedAnime) => void;
}

let { anime, onclick }: Props = $props();
let failed = $state(false);
const detail = $derived(
	anime.epStatus || anime.date?.slice(0, 4) || anime.airing,
);
</script>

<button type="button" class="show" aria-haspopup="dialog" onclick={() => onclick(anime)}>
	<span class="poster">
		{#if anime.poster && !failed}
			<img src={anime.poster} alt="" loading="lazy" decoding="async" width="320" height="480"
				referrerpolicy="no-referrer" onerror={() => { failed = true; }} />
		{:else}
			<svg viewBox="0 0 24 24" aria-hidden="true">
				<rect x="3" y="4" width="18" height="16" rx="3" />
				<circle cx="9" cy="10" r="1.5" />
				<path d="m4 18 4-4 3 3 5-6 5 5" />
			</svg>
		{/if}
		{#if anime.rating > 0}
			<span class="score">
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3 6.5 7 1-5 5 .95 7L12 18.2 6.05 21.5 7 14.5l-5-5 7-1Z"/></svg>
				{anime.rating.toFixed(1)}
			</span>
		{/if}
	</span>
	<strong title={anime.title}>{anime.title}</strong>
	<span class="details">{anime.category}{#if detail} · {detail}{/if}</span>
</button>

<style>
	button.show {
		display: block;
		align-self: start;
		min-width: 0;
		width: 100%;
		text-align: left;
		color: inherit;
		background: transparent;
		cursor: pointer;
		border: none;
		padding: 0;
		border-radius: 1rem;
	}
	.poster {
		position: relative;
		display: grid;
		place-items: center;
		width: 100%;
		aspect-ratio: 2 / 3;
		overflow: hidden;
		border-radius: clamp(.75rem, 1.1vw, 1.15rem);
		background: var(--edge);
	}
	.poster > svg { width: 22%; fill: none; stroke: var(--sub); stroke-width: 1; }
	.poster img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.score {
		position: absolute;
		display: flex;
		align-items: center;
		gap: .22rem;
		bottom: .55rem;
		right: .55rem;
		padding: .23rem .5rem;
		color: white;
		background: #111115bd;
		border-radius: 999px;
		font-size: .76rem;
		font-weight: 600;
		line-height: 1.3;
		font-variant-numeric: tabular-nums;
	}
	.score svg { width: .75rem; fill: currentColor; }
	strong, .details {
		display: block;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		line-height: 1.45;
	}
	strong { font-size: clamp(.9rem, 1.12vw, 1.1rem); font-weight: 650; margin-top: .65rem; }
	.details { color: var(--sub); font-size: .8rem; margin-top: .18rem; }
	@media (hover: hover) and (prefers-reduced-motion: no-preference) {
		.poster { transition: transform .32s var(--spring), box-shadow .32s; }
		.show:is(:hover, :focus-visible) .poster {
			transform: translateY(-3px);
			box-shadow: 0 12px 24px -12px #0007;
		}
	}
</style>
