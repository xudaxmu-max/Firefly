<script lang="ts">
import { onMount, tick } from "svelte";
import SessionIcon from "./SessionIcon.svelte";
import { type MenuPosition, type Operation, transcript } from "./sessionMenu";
import type { DadaSession } from "./types";

let {
	session,
	sessions,
	anchor,
	act,
	close,
}: {
	session: DadaSession;
	sessions: DadaSession[];
	anchor: MenuPosition;
	act: (op: Operation, value?: string) => void;
	close: () => void;
} = $props();

let panel: HTMLDialogElement;
type View = "main" | "copy" | "project" | "section" | "share" | "delete";
let view = $state<View>("main");
let name = $state("");
let shareError = $state("");
const groupNames = $derived([
	...new Set(
		sessions.flatMap((s) => (s.group?.kind === view ? [s.group.name] : [])),
	),
]);
const kind = $derived(view === "project" ? "项目" : "分区");
const systemShare = $derived(
	typeof navigator !== "undefined" && !!navigator.share,
);
type Item = {
	op: Operation | "share";
	label: string;
	icon?: string;
	divider?: boolean;
	sub?: boolean;
};
const items = $derived<Item[]>([
	{
		op: "pin",
		label: session.pinned ? "取消置顶" : "置顶",
		icon: session.pinned ? "unpin" : "pin",
	},
	{ op: "rename", label: "重命名" },
	{ op: "share", label: "分享" },
	{ op: "copy", label: "复制", sub: true },
	{
		op: "unread",
		label: session.unread ? "标记为已读" : "标记为未读",
		icon: session.unread ? "read" : "unread",
		divider: true,
	},
	{ op: "project", label: "移至项目", sub: true },
	{ op: "section", label: "移至分区", sub: true },
	{ op: "branch", label: "分叉", divider: true },
	{ op: "open", label: "在新窗口中打开" },
	{
		op: "archive",
		label: session.archived ? "取消归档" : "归档",
		icon: session.archived ? "restore" : "archive",
		divider: true,
	},
	{ op: "delete", label: "删除" },
]);
const lastReply = $derived(
	session.messages.findLast(
		(m) => m.role === "assistant" && m.content && !m.localFile,
	)?.content,
);
function position() {
	if (!panel?.open) return;
	const { width, height } = panel.getBoundingClientRect();
	panel.style.left =
		Math.max(8, Math.min(anchor.x, innerWidth - width - 8)) + "px";
	panel.style.top =
		Math.max(8, Math.min(anchor.y, innerHeight - height - 8)) + "px";
}

async function show(next: View) {
	view = next;
	shareError = "";
	await tick();
	if (!panel?.open) return;
	panel.scrollTop = 0;
	position();
	const target =
		panel.querySelector<HTMLElement>("input") ??
		panel.querySelector<HTMLElement>("button");
	target?.focus({ preventScroll: true });
}
function select(item: Item) {
	const op = item.op;
	if (
		op === "copy" ||
		op === "delete" ||
		op === "project" ||
		op === "section" ||
		op === "share"
	)
		void show(op);
	else act(op);
}
function keys(e: KeyboardEvent) {
	if (!panel?.open || e.isComposing || e.ctrlKey || e.altKey || e.metaKey)
		return;
	if (
		e.key === "Escape" ||
		(e.key === "ArrowLeft" &&
			view !== "main" &&
			!(e.target instanceof HTMLInputElement))
	) {
		e.preventDefault();
		e.stopPropagation();
		if (view === "main") close();
		else void show("main");
		return;
	}
	if (view === "main") {
		if (
			e.key === "ArrowRight" &&
			e.target instanceof HTMLButtonElement &&
			e.target.dataset.sub
		) {
			e.preventDefault();
			e.target.click();
			return;
		}
	}
	if (
		!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) ||
		e.target instanceof HTMLInputElement ||
		e.target instanceof HTMLTextAreaElement
	)
		return;
	const list = [...panel.querySelectorAll<HTMLButtonElement>("button:enabled")];
	const current = list.indexOf(document.activeElement as HTMLButtonElement);
	const next =
		e.key === "Home"
			? 0
			: e.key === "End"
				? list.length - 1
				: current + (e.key === "ArrowUp" ? -1 : 1);
	e.preventDefault();
	list[(next + list.length) % list.length]?.focus();
}
function move(value: string) {
	if (view === "project" || view === "section") act(view, value.trim());
}
function download() {
	const url = URL.createObjectURL(
		new Blob([transcript(session)], { type: "text/plain;charset=utf-8" }),
	);
	const a = document.createElement("a");
	a.download =
		"哒哒-" +
		session.title.replace(/[^\p{L}\p{N} _-]/gu, "_").slice(0, 60) +
		".txt";
	a.href = url;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 30000);
	close();
}
async function share() {
	try {
		await navigator.share({ title: session.title, text: transcript(session) });
		close();
	} catch (err) {
		if (!(err instanceof DOMException && err.name === "AbortError"))
			shareError = "无法打开系统分享，请复制正文或保存为文件。";
	}
}
onMount(() => {
	panel.showModal();
	position();
	const observer = new ResizeObserver(position);
	observer.observe(panel);
	return () => {
		observer.disconnect();
		panel.close();
	};
});
</script>
<svelte:window onresize={position} />
<!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_click_events_have_key_events -->
<dialog bind:this={panel} class="session-panel" class:wide={view==="share"} aria-label="会话操作"
 onkeydown={keys} oncancel={(e)=>{e.preventDefault();close()}}
 onclick={(e)=>{if(e.target===panel){
   const r=panel.getBoundingClientRect();
   if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();
 }}}>
 {#if view==="main"}
  <div role="menu" aria-label="会话操作">
   {#each items as item}
    {#if item.divider}<hr/>{/if}
    <button type="button" role="menuitem" class:danger={item.op==="delete"} data-sub={item.sub?"true":undefined} onclick={()=>select(item)}>
     <SessionIcon name={item.icon??item.op}/><span>{item.label}</span>
     {#if item.sub}<i><SessionIcon name="right"/></i>{/if}
    </button>
   {/each}
  </div>
 {:else}
  <button type="button" class="back" aria-label="返回会话菜单" onclick={()=>show("main")}>
   <SessionIcon name="back"/>{view==="copy"?"复制":view==="share"?"分享会话":view==="delete"?"删除会话":"移至"+kind}
  </button>
  <hr/>
  {#if view==="copy"}
   <button type="button" onclick={()=>act("copy",session.title)}><SessionIcon name="rename"/>会话标题</button>
   <button type="button" onclick={()=>act("copy",transcript(session))}><SessionIcon name="text"/>全部对话正文</button>
   {#if lastReply}<button type="button" onclick={()=>act("copy",lastReply)}><SessionIcon name="copy"/>最后一条回复</button>{/if}
  {:else if view==="share"}
   <p>仅分享标题和对话正文，不含附件和思考过程。</p>
   <textarea readonly spellcheck="false" aria-label="分享预览" value={transcript(session)}></textarea>
   {#if shareError}<p role="alert">{shareError}</p>{/if}
   <div class="panel-actions">
    <button type="button" onclick={download}>保存文本</button>
    <button type="button" class:primary={!systemShare} onclick={()=>act("copy",transcript(session))}>复制正文</button>
    {#if systemShare}<button type="button" class="primary" onclick={share}>系统分享</button>{/if}
   </div>
  {:else if view==="delete"}
   <p>确定删除「{session.title}」？删除后无法恢复。</p>
   <div class="panel-actions">
    <button type="button" onclick={close}>取消</button>
    <button type="button" class="remove" onclick={()=>act("delete")}>确认删除</button>
   </div>
  {:else}
   <form onsubmit={(e)=>{e.preventDefault();if(name.trim())move(name)}}>
    <input maxlength="32" bind:value={name} placeholder={"新建"+kind} aria-label={kind+"名称"}/>
    <button type="submit" aria-label={"创建并移至"+kind} disabled={!name.trim()}><SessionIcon name="plus"/></button>
   </form>
   {#if session.group}<button type="button" onclick={()=>move("")}><SessionIcon name="back"/>移回最近</button>{/if}
   {#each groupNames as label}
    <button type="button" onclick={()=>move(label)}>
     <SessionIcon name={view==="project"?"folder":"section"}/><span>{label}</span>
     {#if session.group?.kind===view && session.group.name===label}<SessionIcon name="read"/>{/if}
    </button>
   {/each}
  {/if}
 {/if}
</dialog>

<style>
 .session-panel{
  position:fixed;inset:auto;margin:0;box-sizing:border-box;
  font:500 clamp(15px, 9px + .47vw, 21px)/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  color:#f5f5f6;color-scheme:dark;
  width:min(14em,calc(100vw - 16px));max-width:none;max-height:calc(100dvh - 16px);
  padding:.42em;background:#2c2d30;
  border:1px solid rgb(255 255 255 / 9%);border-radius:1.04em;
  box-shadow:0 12px 40px #0005,0 2px 6px #0002;
  overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;
 }
 .session-panel.wide{width:min(24em,calc(100vw - 16px))}
 .session-panel::backdrop{background:transparent}
 button,textarea,input{font:inherit;color:inherit;}
 button{
  display:flex;align-items:center;width:100%;min-height:2.34em;gap:.58em;
  padding:.38em .52em;border:0;border-radius:.58em;background:transparent;text-align:left;cursor:pointer;
 }
 button span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 i{color:#a7a7ae;font:inherit;font-size:.84em;}
 button:hover:enabled,button:focus-visible{background:#ffffff12}
 button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #87baff;outline-offset:-2px;}
 button:disabled{color:#919197;cursor:default}
 .danger{color:#ff8282}
 .danger:hover:enabled{background:#ff696920}
 hr{border:0;border-top:1px solid #ffffff15;margin:.27em .48em}
 .back{font-weight:600}
 form{display:flex;align-items:center;background:#1d1e21;gap:.15em;border-radius:.55em;margin:.45em .25em;padding:.12em}
 form button{width:2.3em;justify-content:center}
 input{min-width:0;flex:1;background:transparent;padding:.35em;border-radius:.44em}
 p{font-size:.9em;line-height:1.6;margin:.75em .55em;overflow-wrap:anywhere;color:#e0e0e4}
 textarea{width:100%;height:min(34dvh,18em);resize:none;background:#1d1e21;border-radius:.55em;padding:.8em;font-size:.9em;line-height:1.65}
 .panel-actions{display:flex;flex-wrap:wrap;gap:.45em;padding:.25em}
 .panel-actions button{flex:1 0 auto;width:auto;justify-content:center;font-size:.92em;background:#ffffff10;}
 .panel-actions button.primary{color:#1d1e20;background:#f3f3f5}
 .panel-actions button.remove{background:#b4313a;color:white}
 .panel-actions button:hover:enabled{filter:brightness(1.12)}
 @media (hover:none),(max-width:859px){button{min-height:44px}}
</style>
