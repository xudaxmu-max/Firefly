<script lang="ts">
let { percent }: { percent: number | null } = $props();
</script>

<svg class="dada-quota-ring" class:unknown={percent===null} class:empty={percent===0}
 viewBox="0 0 32 32" fill="none" aria-hidden="true">
 <circle cx="16" cy="16" r="13.6" stroke="currentColor" opacity=".23" stroke-width="3"/>
 {#if percent != null && percent>0}
  <circle cx="16" cy="16" r="13.6" stroke="currentColor" stroke-width="3"
   pathLength="100" stroke-dasharray="100" stroke-dashoffset={100-percent}
   stroke-linecap="round" transform="rotate(-90 16 16)" />
 {/if}
 {#if percent===null}
  <path d="M10 16h.1m5.9 0h.1m5.9 0h.1" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
 {:else}
  <rect x="11.3" y="11.3" width="9.4" height="9.4" rx="1.7" transform="rotate(45 16 16)" fill="currentColor" opacity=".52"/>
 {/if}
</svg>
<style>
 .dada-quota-ring { display:block; flex:none; width:var(--quota-size,28px); height:var(--quota-size,28px); color:#d6d8dc; }
 .empty {color:#bfc2c9}
 .unknown {color:#a5a8ae}
 @media (prefers-reduced-motion:no-preference) {
  circle {transition:stroke-dashoffset .3s ease}
 }
</style>
