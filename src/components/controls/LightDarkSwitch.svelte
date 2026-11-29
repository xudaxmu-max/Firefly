<script lang="ts">
import { onMount } from "svelte";
import Icon from "@/components/common/Icon.svelte";
import { DARK_MODE, LIGHT_MODE, SYSTEM_MODE } from "@/constants/constants";
import type { LIGHT_DARK_MODE } from "@/types/config";
import { getDefaultTheme, getStoredTheme, setTheme } from "@/utils/setting-utils";

let { systemOnly = false }: { systemOnly?: boolean } = $props();
let mode: LIGHT_DARK_MODE = $state(getDefaultTheme());
let dark = $state(mode === DARK_MODE);

function sync() {
	mode = getStoredTheme();
	dark = document.documentElement.classList.contains("dark");
}

function choose(value: LIGHT_DARK_MODE) {
	setTheme(value);
	window.dispatchEvent(new Event("theme-change"));
}

onMount(() => {
	sync();
	const rootTheme = new MutationObserver(sync);
	rootTheme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
	window.addEventListener("theme-change", sync);
	window.addEventListener("pageshow", sync);
	return () => {
		rootTheme.disconnect();
		window.removeEventListener("theme-change", sync);
		window.removeEventListener("pageshow", sync);
	};
});
</script>

{#if systemOnly}
	<button type="button" class="system-theme" aria-pressed={mode === SYSTEM_MODE} onclick={() => choose(SYSTEM_MODE)}>
		跟随系统
	</button>
{:else}
	<button type="button" class="theme-toggle" aria-label={dark ? "切换到亮色" : "切换到暗色"}
		title={dark ? "切换到亮色" : "切换到暗色"} onclick={() => choose(dark ? LIGHT_MODE : DARK_MODE)}>
		<Icon icon={dark ? "material-symbols:wb-sunny-outline-rounded" : "material-symbols:dark-mode-outline-rounded"} class="text-xl" />
	</button>
{/if}

<style>
	button { cursor: pointer; color: #f6f4ef; }
	.theme-toggle {
		display: grid;
		place-items: center;
		width: var(--nav-height, 44px);
		height: var(--nav-height, 44px);
		border-radius: 50%;
		background: var(--nav-surface, #111112);
		box-shadow: var(--nav-shadow);
	}
	.system-theme { min-height: 2.25rem; padding-inline: 0.65rem; border-radius: 0.6rem; font-size: 0.75rem; }
	button:hover { background: #353533; }
	button:focus-visible { outline: 2px solid #d9b878; outline-offset: 2px; }
	.system-theme[aria-pressed="true"] { background: #faf9f5; color: #121211; }
	@media (max-width: 480px) { .theme-toggle { width: 38px; } }
</style>
