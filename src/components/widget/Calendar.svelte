<script lang="ts">
import { onMount, type Snippet } from "svelte";

interface Props {
	compact?: boolean;
	posts: { date: string; title: string; href: string }[];
	initialDate: string;
	timeZone?: string;
	showTitle: boolean;
	showHeatmap: boolean;
	children?: Snippet;
}

const {
	compact = false,
	posts,
	initialDate,
	timeZone,
	showTitle,
	showHeatmap,
	children,
}: Props = $props();

let liveDate = $state<string>();
let period = $state<string>();
let selected = $state("");
const today = $derived(liveDate ?? initialDate);
const monthKey = $derived(period ?? today.slice(0, 7));
const year = $derived(Number(monthKey.slice(0, 4)));
const month = $derived(Number(monthKey.slice(5)));
const years = $derived(
	[
		...new Set([
			year,
			Number(today.slice(0, 4)),
			...posts.map((post) => Number(post.date.slice(0, 4))),
		]),
	].sort((a, b) => b - a),
);

const monthName = new Intl.DateTimeFormat("en-US", {
	month: "short",
	timeZone: "UTC",
});

function postCount(count: number) {
	return count === 1 ? "1 post" : `${count} posts`;
}

const counts = $derived.by(() => {
	const map = new Map<string, number>();
	for (const { date } of posts) map.set(date, (map.get(date) ?? 0) + 1);
	return map;
});

// 首页从站点当前月回推五个月，选中旧月份不改变这段时间。
const months = $derived.by(() => {
	const startYear = compact ? Number(today.slice(0, 4)) : year;
	const startMonth = compact ? Number(today.slice(5, 7)) - 6 : 0;
	return Array.from({ length: compact ? 6 : 12 }, (_, index) => {
		const first = new Date(Date.UTC(startYear, startMonth + index, 1));
		const offset = first.getUTCDay();
		const length = new Date(
			Date.UTC(startYear, startMonth + index + 1, 0),
		).getUTCDate();
		const key = first.toISOString().slice(0, 7);
		const days = Array.from({ length }, (_, i) => {
			const date = `${key}-${String(i + 1).padStart(2, "0")}`;
			return { date, day: i + 1, count: counts.get(date) ?? 0 };
		});
		return {
			key,
			label: monthName.format(first),
			year: first.getUTCFullYear(),
			month: first.getUTCMonth() + 1,
			days,
			offset,
			count: days.reduce((sum, day) => sum + day.count, 0),
			// 月末和下月月初共用同一列，列宽始终与其他周一致。
			weeks: Math.floor((offset + length) / 7),
		};
	});
});
const groups = $derived(
	compact
		? [months.slice(0, 3), months.slice(3)]
		: [months.slice(0, 6), months.slice(6)],
);
const current = $derived(
	months.find((item) => item.key === monthKey) ?? months[months.length - 1],
);
const total = $derived(months.reduce((sum, item) => sum + item.count, 0));
const caption = $derived(`${month} 月 · ${current.count} 篇`);
function weekCount(group: typeof months) {
	return Math.ceil(
		(group[0].offset + group.reduce((sum, item) => sum + item.days.length, 0)) /
			7,
	);
}

const visiblePosts = $derived(
	posts.filter(({ date }) => date.startsWith(selected || monthKey)),
);

function jump(y: number, m: number) {
	period = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 7);
	selected = "";
}

function reset() {
	liveDate = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date());
	period = undefined;
	selected = "";
}

onMount(reset);
</script>

<div class="activity" class:compact>
	<div class="history">
		{#if showHeatmap}
			<section class="activity-map" lang={compact ? "en" : undefined} aria-label={compact ? "Publishing activity" : "文章活跃度"}>
				{#if !compact}
					<div class="heading">
						{#if showTitle}<h2>活跃度</h2>{/if}
						<span aria-live="polite" aria-atomic="true">{year} 年 · {total} 篇</span>
					</div>
				{/if}
				<div class="heatmap" style:--weeks={weekCount(months)}>
					{#each groups as half}
						<div class="half" style:--weeks={weekCount(half)}>
							{#if compact}
								<div class="week-axis" aria-hidden="true">
									<span>Mon</span><span>Wed</span><span>Fri</span>
								</div>
							{/if}
							{#each half as item}
								<button
									type="button"
									class="month"
									style:--span={item.weeks}
									aria-pressed={monthKey === item.key}
									aria-label={compact ? `${item.label} ${item.year}, ${postCount(item.count)}` : `${item.year}年${item.month}月，${item.count} 篇文章`}
									onclick={() => jump(item.year, item.month)}
								>
									<span>{compact ? item.label : `${item.month}月`}</span>
									<span class="squares" aria-hidden="true">
										{#each item.days as day}
											<span
												class="cell level-{Math.min(day.count, 4)}"
												style:grid-row={day.day === 1 ? item.offset + 1 : undefined}
												title={compact ? `${item.label} ${day.day}, ${item.year} · ${postCount(day.count)}` : `${day.date} · ${day.count} 篇文章`}
											></span>
										{/each}
									</span>
								</button>
							{/each}
						</div>
					{/each}
				</div>
				{#if !compact}
					<div class="summary">
						<span aria-live="polite" aria-atomic="true">{caption}</span>
						<span class="legend" aria-hidden="true">
							少
							{#each [0, 1, 2, 3, 4] as level}
								<span class="cell level-{level}"></span>
							{/each}
							多
						</span>
					</div>
				{/if}
			</section>
		{/if}
		{@render children?.()}
	</div>

	{#if !compact}
		<section
			class="calendar"
			aria-label="文章日历"
			style:--rows={Math.ceil((current.offset + current.days.length) / 7)}
		>
			<div class="heading">
				<div class="period">
					<select aria-label="年份" value={year} onchange={(event) => jump(Number(event.currentTarget.value), month)}>
						{#each years as y}
							<option value={y}>{y}年</option>
						{/each}
					</select>
					<select aria-label="月份" value={month} onchange={(event) => jump(year, Number(event.currentTarget.value))}>
						{#each months as item}
							<option value={item.month}>{item.month}月</option>
						{/each}
					</select>
				</div>
				<div class="controls">
					<button type="button" aria-label="上个月" onclick={() => jump(year, month - 1)}>
						<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m15 6-6 6 6 6" /></svg>
					</button>
					<button type="button" aria-label="回到今天" onclick={reset}>今天</button>
					<button type="button" aria-label="下个月" onclick={() => jump(year, month + 1)}>
						<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
					</button>
				</div>
			</div>
			<div class="days">
				{#each "日一二三四五六" as name}
					<span class="weekday">{name}</span>
				{/each}
				{#each current.days as day}
					<div style:grid-column={day.day === 1 ? current.offset + 1 : undefined}>
						{#if day.count}
							<button
								type="button"
								aria-label="{day.date}，{day.count} 篇文章"
								aria-current={today === day.date ? "date" : undefined}
								aria-pressed={selected === day.date}
								onclick={() => selected = selected === day.date ? "" : day.date}
							>{day.day}</button>
						{:else}
							<time datetime={day.date} aria-current={today === day.date ? "date" : undefined}>{day.day}</time>
						{/if}
					</div>
				{/each}
			</div>
			{#if visiblePosts.length}
				{#key selected || monthKey}
					<div class="links" aria-live="polite">
						{#each visiblePosts as post}
							<a href={post.href}>
								<time datetime={post.date}>{post.date.slice(5)}</time>
								<span>{post.title}</span>
							</a>
						{/each}
					</div>
				{/key}
			{/if}
		</section>
	{/if}
</div>

<style>
	.activity {
		display: grid;
		grid-template-columns: clamp(17rem, 31%, 385px) minmax(0, 1fr);
		gap: clamp(2rem, 6vw, 6rem);
		color: var(--ink);
		font-variant-numeric: tabular-nums;
	}
	.heading, .period, .controls, .summary, .legend {
		display: flex;
		align-items: center;
	}
	.heading, .summary {
		justify-content: space-between;
		flex-wrap: wrap;
		gap: .5rem;
	}
	.heading {
		min-height: 2.25rem;
		margin-bottom: 1rem;
	}
	h2, select {
		font-size: 1.25rem;
		font-weight: 650;
		color: var(--ink);
	}
	select, button {
		cursor: pointer;
		border-radius: .6rem;
		background: transparent;
		padding: 0;
	}
	select {
		color-scheme: light;
		min-height: 2.25rem;
	}
	:global(html.dark) select {
		color-scheme: dark;
	}
	.controls button {
		display: grid;
		place-items: center;
		min-width: 2.125rem;
		height: 2.25rem;
		padding: 0 .25rem;
		font-size: .875rem;
	}
	.controls svg {
		width: 1.125rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.controls button:hover, select:hover {
		background: var(--hairline);
	}
	.days {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: .25rem 0;
		text-align: center;
		font-size: .925rem;
	}
	.weekday, .heading > span, .summary {
		font-size: .825rem;
		color: var(--muted);
	}
	.weekday {
		padding-block: .25rem .5rem;
	}
	.days button, .days time {
		display: grid;
		place-items: center;
		position: relative;
		width: min(100%, 2.25rem);
		aspect-ratio: 1;
		border-radius: 50%;
		margin: auto;
	}
	.days [aria-current] {
		border: 1px solid var(--accent);
	}
	.days button {
		color: var(--accent);
		font-weight: 650;
	}
	.days button::after {
		content: "";
		position: absolute;
		bottom: .15rem;
		width: .25rem;
		height: .25rem;
		border-radius: 50%;
		background: currentColor;
	}
	.days button:hover, .days button[aria-pressed="true"] {
		color: var(--page-bg);
		background: var(--accent);
	}
	.links {
		margin-top: 1rem;
		max-height: 9rem;
		overflow-y: auto;
	}
	.links a {
		display: flex;
		gap: .8rem;
		align-items: center;
		padding: .375rem;
		font-size: .875rem;
	}
	.links a:focus-visible {
		outline-offset: -2px;
	}
	.links time {
		color: var(--muted);
		white-space: nowrap;
	}
	.links span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.links a:hover {
		color: var(--accent);
	}
	.history {
		display: grid;
		order: 1;
		align-content: start;
		gap: clamp(1.5rem, 2vw, 2rem);
		min-width: 0;
	}
	.activity-map {
		container-type: inline-size;
	}
	.heatmap, .half {
		--gap: clamp(2px, .38cqi, 4px);
		display: grid;
		grid-template-columns: repeat(var(--weeks), minmax(0, 1fr));
		gap: var(--gap);
	}
	.half {
		display: contents;
	}
	.month {
		display: grid;
		grid-column: span var(--span);
		grid-template-columns: minmax(0, 1fr);
		text-align: left;
		color: var(--muted);
		gap: .625rem;
		font-size: .75rem;
		overflow: visible;
	}
	.month:hover, .month[aria-pressed="true"] {
		color: var(--accent);
		font-weight: 650;
	}
	.squares {
		display: grid;
		grid-template-rows: repeat(7, 1fr);
		grid-auto-flow: column;
		grid-auto-columns: calc((100% + var(--gap)) / var(--span) - var(--gap));
		gap: var(--gap);
	}
	.cell {
		position: relative;
		width: 100%;
		aspect-ratio: 1;
		background: color-mix(in srgb, var(--ink) 15%, transparent);
		border-radius: 22%;
	}
	.level-1 { background: color-mix(in srgb, var(--accent) 63%, transparent); }
	.level-2 { background: color-mix(in srgb, var(--accent) 80%, transparent); }
	.level-3 { background: var(--accent); }
	.level-4 { background: color-mix(in srgb, var(--accent), var(--ink) 45%); }
	.summary {
		margin-top: .85rem;
	}
	.legend {
		gap: .25rem;
		font-size: .75rem;
	}
	.legend .cell {
		width: .75rem;
	}
	@media (prefers-reduced-motion: no-preference) {
		.month .cell, .days button {
			transition: transform .22s cubic-bezier(.2, 1.3, .35, 1);
		}
		.activity:not(.compact) .month:is(:hover, :focus-visible) .cell, .days button:hover {
			transform: scale(1.08);
		}
	}
	@container (max-width: 33rem) {
		.activity:not(.compact) .heatmap {
			display: flex;
			flex-direction: column;
			gap: 1rem;
		}
		.activity:not(.compact) .half {
			display: grid;
			grid-template-columns: repeat(var(--weeks), minmax(0, 1fr));
		}
	}
	@media (max-width: 48rem) {
		.activity {
			grid-template-columns: minmax(0, 1fr);
		}
		.calendar {
			width: min(100%, 385px);
			margin-inline: auto;
		}
	}
	.compact {
		display: block;
		--accent: #116329;
		--empty: #e5e9ed;
		--one: #73cb87;
		--two: #39ae5c;
		--three: #21853e;
		--four: #116329;
	}
	:global(html.dark) .compact {
		--accent: #56d364;
		--empty: #30353b;
		--one: #299a48;
		--two: #35b851;
		--three: #4bce5d;
		--four: #65e676;
	}
	.compact .heatmap {
		--size: clamp(9px, 3cqi, 15.5px);
		--row-gap: clamp(2.5px, .76cqi, 4px);
		--axis: clamp(2rem, 10.5cqi, 3.5rem);
		grid-template-columns: minmax(0, 1fr);
		gap: clamp(1rem, 4cqi, 1.5rem);
		color: var(--ink);
		font-size: clamp(.75rem, 3.1cqi, 1rem);
		font-weight: 550;
		line-height: 1.25;
		text-shadow: 0 1px 4px var(--page-bg), 0 0 12px var(--page-bg);
	}
	/* 两排各三个月，按实际周数均分横向间距，保持每天的格子为正方形。 */
	.compact .half {
		--gap: calc((100cqi - var(--axis) - var(--weeks) * var(--size)) / (var(--weeks) - 1));
		display: grid;
		grid-template-columns: repeat(var(--weeks), var(--size));
		position: relative;
		padding-left: var(--axis);
	}
	.week-axis, .compact .squares {
		grid-template-rows: repeat(7, var(--size));
		row-gap: var(--row-gap);
	}
	.week-axis {
		position: absolute;
		left: 0;
		bottom: 0;
		display: grid;
		align-items: center;
		font-size: .9em;
	}
	.week-axis span:first-child { grid-row: 2; }
	.week-axis span:nth-child(2) { grid-row: 4; }
	.week-axis span:last-child { grid-row: 6; }
	.compact .month {
		font: inherit;
		text-shadow: inherit;
		gap: .5rem;
		color: inherit;
		border-radius: .15rem;
	}
	.compact .month:is(:hover, [aria-pressed="true"]) {
		color: var(--accent);
		font-weight: 700;
	}
	.compact .squares {
		grid-auto-columns: var(--size);
	}
	.compact .cell {
		width: var(--size);
		height: var(--size);
		border-radius: 18%;
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 13%, transparent), 0 1px 2px #0002;
	}
	.compact .cell:hover {
		outline: 1px solid var(--ink);
		outline-offset: 1px;
		z-index: 1;
	}
	.compact .level-0 { background: var(--empty); }
	.compact .level-1 { background: var(--one); }
	.compact .level-2 { background: var(--two); }
	.compact .level-3 { background: var(--three); }
	.compact .level-4 { background: var(--four); }
</style>
