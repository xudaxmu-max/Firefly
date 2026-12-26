<script lang="ts">
import { tick } from "svelte";
import {
	type DadaModelOption,
	effortLabels,
	type ReasoningEffort,
} from "./types";

let {
	models,
	selected,
	defaultId,
	effort,
	onSelect,
	onEffort,
}: {
	models: DadaModelOption[];
	selected: string;
	defaultId?: string;
	effort?: ReasoningEffort;
	onSelect: (id: string) => void;
	onEffort: (value?: ReasoningEffort) => void;
} = $props();
let trigger: HTMLButtonElement;
let panel: HTMLDivElement;
let expanded = $state(false);
let listing = $state(false);
const current = $derived(models.find((m) => m.id === selected));
const levels = $derived(current?.efforts ?? []);
const index = $derived(
	effort
		? levels.indexOf(effort)
		: levels.includes("none") && selected.startsWith("gpt-5.4")
			? 0
			: Math.max(0, levels.indexOf("medium")),
);
const strength = $derived(effort ? effortLabels[effort] : "默认");

function place() {
	if (!expanded) return;
	const rect = trigger.getBoundingClientRect();
	const below = innerHeight - rect.bottom;
	const above = rect.top >= Math.min(listing ? 420 : 160, below);
	const space = (above ? rect.top : below) - 18;
	panel.style.maxHeight = `${Math.max(80, Math.min(listing ? 376 : 160, space))}px`;
	panel.style.left = `${Math.max(10, Math.min(innerWidth - panel.offsetWidth - 10, rect.right - panel.offsetWidth))}px`;
	panel.style.top = `${above ? Math.max(8, rect.top - panel.offsetHeight - 8) : rect.bottom + 8}px`;
}
async function open(list: boolean) {
	listing = list;
	await tick();
	if (!panel.matches(":popover-open")) panel.showPopover();
	expanded = true;
	place();
	panel
		.querySelector<HTMLElement>(list ? '[aria-checked="true"]' : "input")
		?.focus({ preventScroll: true });
	if (list)
		panel
			.querySelector('[aria-checked="true"]')
			?.scrollIntoView({ block: "nearest" });
}
function choose(id: string) {
	onSelect(id);
	panel.hidePopover();
	trigger.focus({ preventScroll: true });
}
function keys(e: KeyboardEvent) {
	if (!expanded || !listing || !["ArrowUp", "ArrowDown"].includes(e.key))
		return;
	e.preventDefault();
	const buttons = Array.from(
		panel.querySelectorAll<HTMLButtonElement>("button"),
	);
	const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
	buttons[
		(i + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length
	]?.focus();
}
</script>

<svelte:window onresize={place} onkeydown={keys}/>
<button type="button" class="picker" aria-expanded={expanded} aria-label={"选择模型，"+(current?.label??selected)} bind:this={trigger} onclick={()=>expanded?panel.hidePopover():open(!levels.length)}>
 <span>{current?.label??selected}</span>
 {#if levels.length}<small>{strength}</small>{:else}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>{/if}
</button>
<div class="popup" popover="auto" bind:this={panel} ontoggle={()=>{expanded=panel.matches(":popover-open")}}>
 {#if listing || !levels.length}
  <div role="menu" aria-label="选择模型">
   <header>选择模型</header>
   {#if defaultId}
    <button type="button" class="entry" role="menuitem" onclick={()=>choose(defaultId)}><span>默认<small>推荐模型集</small></span></button>
   {/if}
   {#each models as m (m.id)}
    <button type="button" class="entry" role="menuitemradio" aria-checked={m.id===selected} onclick={()=>choose(m.id)}>
     {m.label}
     {#if m.id===selected}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 13 5 5 11-13"/></svg>{/if}
    </button>
   {/each}
  </div>
 {:else}
 <div class="settings">
  <div class="row">
   <button type="button" aria-label="最低思考强度" title="最低思考强度" onclick={()=>onEffort(levels[0])}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 3 14h8l-1 8 11-13h-9z"/></svg></button>
   <strong>{strength}</strong>
   <button type="button" title="恢复模型默认设置" aria-label="恢复默认" onclick={()=>onEffort(undefined)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v6h6M3 10a9 9 0 1 1 2 8"/></svg></button>
  </div>
  <button type="button" class="switch" onclick={()=>open(true)}>{current?.label}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>
  <div class="bar" class:automatic={!effort} style:--amount={index/(levels.length-1)*100+"%"}>
    {#each levels as level (level)}<i></i>{/each}
    <input type="range" aria-label="思考强度" aria-valuetext={strength} min="0" max={levels.length-1} step="1" value={index} oninput={(e)=>onEffort(levels[e.currentTarget.valueAsNumber])} onpointerup={(e)=>onEffort(levels[e.currentTarget.valueAsNumber])} />
  </div>
 </div>
 {/if}
</div>
<style>
 button {font:inherit;color:inherit;cursor:pointer;background:transparent;border:none;display:flex;align-items:center;}
 button:hover {background:#ffffff14}
 button:focus-visible, input:focus-visible {outline:2px solid #90beff;outline-offset:-2px}
 svg {width:1.13em;height:1.13em;fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:1.75;flex:none}
 .picker{gap:.3em;font-size:.91em;min-width:0;line-height:1.4;padding:.4em .7em;border-radius:2em;font-weight:500}
 .picker[aria-expanded="true"]{background:#ffffff14}
 .picker span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 small,.picker svg {color:#aaaeb4;font-size:1em;flex:none}
 .popup{position:fixed;inset:auto;margin:0;box-sizing:border-box;width:min(304px,100vw - 20px);padding:4px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#ffffff42 transparent;background:#2b2c2e;color:#f5f5f5;font-size:16px;border:1px solid #ffffff12;border-radius:20px;box-shadow:0 10px 30px #0004;line-height:1.4}
 header{color:#aaa;font-size:.95em;padding:6px 11px;}
 .entry{justify-content:space-between;text-align:left;width:100%;padding:7px 11px;min-height:37px;border-radius:14px;}
 .entry small {display:block;font-size:.88em;margin-top:2px}
 .settings{padding:2px 2px 10px}
 .row{display:flex;align-items:center;justify-content:space-between;color:#9ccaFF;font-size:1.1em}
 .row button{height:34px;width:34px;justify-content:center;color:#a7a8ab;border-radius:50%}
 .switch{margin:-4px auto 16px;justify-content:center;font-size:.94em;color:#c0c2c6;padding:3px 8px;border-radius:10px}
 .switch svg{width:14px}
 .bar{position:relative;display:flex;align-items:center;justify-content:space-between;border-radius:28px;height:30px;margin:0 9px;padding:0 14px;background:linear-gradient(to right,#4786fe 16px,#444547 0)}
 .bar::before{content:"";position:absolute;left:16px;right:16px;inset-block:0;background:linear-gradient(to right,#4786fe var(--amount),transparent var(--amount))}
 i{z-index:1;background:#ffffff50;width:4px;height:4px;border-radius:50%;pointer-events:none}
 input{z-index:2;margin:0;position:absolute;left:0;top:-2px;width:100%;height:34px;appearance:none;cursor:pointer;background:transparent;border-radius:24px;}
 input::-webkit-slider-thumb{appearance:none;width:34px;height:34px;border-radius:50%;background:#fff;box-shadow:0 2px 7px #0002}
 input::-moz-range-thumb{width:34px;height:34px;border:none;border-radius:50%;background:white}
 .bar.automatic,.bar.automatic::before {background:#494b51}
</style>
