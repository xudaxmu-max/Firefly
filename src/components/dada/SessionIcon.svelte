<script lang="ts">
let { name }: { name: string } = $props();
const paths: Record<string, string> = {
	pin: "M14 3l7 7-2 1-2-1-4 5v4l-1 1-8-8 1-1h4l5-4-1-2zM8 16l-5 5",
	unpin:
		"M10 10l4-3-1-2 1-2 7 7-2 1-2-1-2 3m-2 3v3l-1 1-8-8 1-1h3m0 5-5 5M3 3l18 18",
	rename: "M4 16 16 4a2.85 2.85 0 0 1 4 4L8 20l-5 1zM14 6l4 4",
	share: "M12 15V3m-5 5 5-5 5 5M3 13v5a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3v-5",
	copy: "M9 8h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM4 16a2 2 0 0 1-2-2V7a4 4 0 0 1 4-4h8a2 2 0 0 1 2 2",
	unread:
		"M2 12q4-8 10-8t10 8q-4 8-10 8T2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
	read: "m4 12 5 5L20 6",
	project:
		"M21 10V8a2 2 0 0 0-2-2h-8L9 4H5a3 3 0 0 0-3 3v11a2 2 0 0 0 2 2h7M3 10h13m-2 6h8m-4-4 4 4-4 4",
	section: "M3 6h18M3 12h8M3 18h8m3-3h8m-4-4 4 4-4 4",
	branch: "M6 3v3q0 5 6 6t6 6v3M18 3v3q0 5-6 6t-6 6v3M3 18l3 3 3-3m6 0 3 3 3-3",
	open: "M12 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6M15 3h6v6m0-6L10 14",
	archive:
		"M4 8v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V8M4 3h16a2 2 0 0 1 2 2v3H2V5a2 2 0 0 1 2-2ZM9 12h6",
	restore:
		"M4 8v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V8M2 3h20v5H2zM12 18v-7m-3 3 3-3 3 3",
	delete: "M3 6h18M9 6V3h6v3M5 6l1 13q.1 2 2 2h8q1.9 0 2-2l1-13M10 10v7m4-7v7",
	right: "m9 6 6 6-6 6",
	back: "m15 6-6 6 6 6",
	down: "m6 9 6 6 6-6",
	folder: "M3 10h18v8q0 2-2 2H5q-2 0-2-2V6q0-2 2-2h4l2 2h8q2 0 2 2v2",
	plus: "M12 4v16M4 12h16",
	text: "M4 5h16M4 10h16M4 15h16M4 20h10",
	more: "M5 12h.01M12 12h.01M19 12h.01",
};
</script>
<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width={name==="more"?3.3:1.75} stroke-linejoin="round" stroke-linecap="round">
 <path d={paths[name]}/>
</svg>
<style>svg{width:1.1em;height:1.1em;flex:none;display:block}</style>
