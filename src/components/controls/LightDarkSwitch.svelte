<script lang="ts">
import Icon from "@/components/common/Icon.svelte";
import { DARK_MODE, LIGHT_MODE } from "@/constants/constants";
import { setTheme } from "@/utils/setting-utils";

function toggle() {
	setTheme(
		document.documentElement.classList.contains("dark")
			? LIGHT_MODE
			: DARK_MODE,
	);
}
</script>

<button type="button" class="btn-plain scale-animation rounded-full h-11 w-11" onclick={toggle}>
	<span class="light"><span class="sr-only">切换到深色模式</span><Icon icon="material-symbols:wb-sunny-outline-rounded" class="text-[1.25rem]" /></span>
	<span class="night"><span class="sr-only">切换到浅色模式</span><Icon icon="material-symbols:dark-mode-outline-rounded" class="text-[1.25rem]" /></span>
</button>

<style>
	button { display: grid; place-content: center; color: var(--ink); }
	.night, :global(html.dark) .light { display: none; }
	:global(html.dark) .night { display: block; }
</style>
