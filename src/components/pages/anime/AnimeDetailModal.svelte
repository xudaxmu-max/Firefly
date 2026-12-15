<script lang="ts">
import I18nKey from "@/i18n/i18nKey";
import { i18n } from "@/i18n/translation";
import type { StandardizedAnime } from "@/types/anime";

interface Props {
	anime: StandardizedAnime | null;
	onclose: () => void;
}

let { anime, onclose }: Props = $props();
let failedPoster = $state<string | null>(null);
const year = $derived(anime?.date?.match(/^\d{4}(?=-|$)/)?.[0]);

function present(dialog: HTMLDialogElement) {
	const opener = document.activeElement;
	const close = () => dialog.close();
	const notify = () => onclose();
	let outside = false;
	const start = (event: PointerEvent) => {
		outside = event.target === dialog;
	};
	const dismiss = (event: MouseEvent) => {
		if (outside && event.target === dialog) close();
	};
	dialog.addEventListener("pointerdown", start);
	dialog.addEventListener("click", dismiss);
	dialog.addEventListener("close", notify);
	document.addEventListener("swup:visit:start", close);
	dialog.showModal();

	return {
		destroy() {
			document.removeEventListener("swup:visit:start", close);
			dialog.removeEventListener("pointerdown", start);
			dialog.removeEventListener("click", dismiss);
			dialog.removeEventListener("close", notify);
			if (dialog.open) dialog.close();
			if (
				opener instanceof HTMLElement &&
				opener.isConnected &&
				document.activeElement === document.body
			) {
				opener.focus({ preventScroll: true });
			}
		},
	};
}
</script>

{#if anime}
	<dialog use:present class="anime-detail" aria-label={anime.title}>
		<article>
			<form method="dialog">
				<button type="submit" aria-label={i18n(I18nKey.animeClose)}>
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path d="M5 5l14 14M19 5 5 19" />
					</svg>
				</button>
			</form>
			<div class="poster" aria-hidden="true">
				{#if anime.poster && failedPoster !== anime.poster}
					<img src={anime.poster} alt="" referrerpolicy="no-referrer"
						onerror={(event) => { failedPoster = event.currentTarget.getAttribute("src"); }}
					/>
				{:else}
					<svg viewBox="0 0 24 24">
						<rect x="3" y="4" width="18" height="16" rx="3" />
						<circle cx="9" cy="10" r="1.5" />
						<path d="m4 18 4-4 3 3 5-6 5 5" />
					</svg>
				{/if}
			</div>
			<header>
				<p class="meta">
					{anime.category}{#if year} · <time datetime={year}>{year}</time>{/if}
				</p>
				<h2>{anime.title}</h2>
				{#if anime.originalTitle && anime.originalTitle !== anime.title}
					<p class="original">{anime.originalTitle}</p>
				{/if}
				{#if anime.rating > 0 || anime.epStatus}
					<p class="facts">
						{#if anime.rating > 0}
							<span>
								<svg viewBox="0 0 24 24" aria-hidden="true">
									<path d="m12 2 3 6.5 7 1-5 5 .95 7L12 18.2 6.05 21.5 7 14.5l-5-5 7-1Z" />
								</svg>
								<strong>{anime.rating.toFixed(1)}</strong> / 10
							</span>
						{/if}
						{#if anime.epStatus}<span>{anime.epStatus}</span>{/if}
					</p>
				{/if}
			</header>
			<div class="copy">
				{#if anime.overview}
					<h3>{i18n(I18nKey.animeSynopsis)}</h3>
					<p>{anime.overview}</p>
				{/if}
				{#if anime.link}
					<a href={anime.link} target="_blank" rel="noopener noreferrer" data-no-swup>
						{anime.source === "bilibili" ? "在 B 站观看" : i18n(I18nKey.animeViewTmdb)}
						<svg viewBox="0 0 24 24" aria-hidden="true">
							<path d="M6 18 18 6M7 6h11v11" />
						</svg>
					</a>
				{/if}
			</div>
		</article>
	</dialog>
{/if}

<style>
	:global(html:has(dialog.anime-detail[open])),
	:global(body:has(dialog.anime-detail[open])) { overflow: hidden; }

	dialog {
		--pad: clamp(1.25rem, 3.6vw, 2.4rem);
		margin: auto;
		width: min(52rem, 100% - 2rem);
		max-width: none;
		max-height: calc(100dvh - 2rem);
		padding: 0;
		color: inherit;
		font: inherit;
		border: 1px solid var(--edge);
		border-radius: 1.65rem;
		background: linear-gradient(var(--paper), var(--paper)), var(--rail);
		box-shadow: 0 2rem 6rem #0004;
		overflow: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}
	dialog::backdrop { background: #08080b99; backdrop-filter: blur(6px); }
	article {
		display: grid;
		grid-template-columns: 36% minmax(0, 1fr);
		grid-template-rows: auto 1fr;
		align-items: start;
		gap: 1.4rem var(--pad);
		padding: var(--pad);
		overflow-wrap: anywhere;
	}
	form {
		position: sticky;
		top: .75rem;
		grid-area: 1 / 2 / -1;
		justify-self: end;
		margin: -.55rem -.55rem 0 0;
		z-index: 1;
	}
	button, a {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: var(--rail);
		color: inherit;
		border: 1px solid var(--edge);
		border-radius: 999px;
		cursor: pointer;
	}
	button { width: 2.5rem; height: 2.5rem; }
	svg {
		width: 1.1rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.7;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.poster {
		grid-area: 1 / 1 / -1;
		position: relative;
		aspect-ratio: 2 / 3;
		width: 100%;
		border-radius: 1rem;
		display: grid;
		place-items: center;
		overflow: hidden;
		background: var(--edge);
		color: var(--sub);
	}
	.poster img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
	.poster svg { width: 22%; stroke-width: 1; }
	header { grid-area: 1 / 2; min-width: 0; }
	h2, h3, p { margin: 0; }
	.meta, .original, .facts {
		font-size: .85rem;
		color: var(--sub);
		line-height: 1.55;
		font-variant-numeric: tabular-nums;
	}
	.meta { padding-right: 2.5rem; min-height: 1.6rem; }
	h2 {
		font-size: clamp(1.65rem, 3vw, 2.25rem);
		line-height: 1.22;
		letter-spacing: -.025em;
		font-weight: 700;
		margin-top: .6rem;
		text-wrap: balance;
	}
	.original { margin-top: .5rem; }
	.facts, .facts span { display: flex; align-items: center; }
	.facts { margin-top: 1rem; flex-wrap: wrap; gap: .5rem 1.2rem; }
	.facts span { gap: .35rem; }
	.facts svg { fill: currentColor; stroke: none; }
	.facts strong { font-size: 1.15rem; }
	.copy { grid-area: 2 / 2; border-top: 1px solid var(--edge); padding-top: 1.2rem; }
	h3 { font-size: .85rem; font-weight: 650; }
	.copy p { margin-top: .5rem; font-size: .95rem; line-height: 1.85; white-space: pre-line; }
	a {
		min-height: 2.8rem;
		padding: .65rem 1.1rem;
		font-size: .9rem;
		font-weight: 600;
		text-decoration: none;
		gap: .55rem;
	}
	p + a { margin-top: 1.6rem; }
	button:hover, a:hover { border-color: var(--sub); }
	:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
	@media (max-width: 42rem) {
		dialog { width: calc(100% - 1.25rem); border-radius: 1.25rem; }
		article { grid-template-columns: min(30%, 8rem) minmax(0, 1fr); gap: 1.2rem 1rem; }
		.poster { grid-area: 1 / 1; border-radius: .7rem; }
		h2 { font-size: clamp(1.2rem, 5vw, 1.6rem); }
		.meta, .facts, .original { font-size: .8rem; }
		.facts { gap: .3rem .65rem; margin-top: .6rem; }
		.copy { grid-column: 1 / -1; }
		a { width: 100%; }
	}
</style>
