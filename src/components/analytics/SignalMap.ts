import type { VisitorStats } from "./visits";

const regions = new Intl.DisplayNames("zh-CN", { type: "region" });
const format = new Intl.NumberFormat("zh-CN").format;

// 与 signal-world.svg 一致，等距圆柱投影，北纬 85° 至南纬 60°。
function project({ lat, lon }: VisitorStats["places"][number]) {
	return { x: (180 + lon) * 4, y: Math.min(580, Math.max(0, (85 - lat) * 4)) };
}

export class SignalMap extends HTMLElement {
	declare stats?: VisitorStats | null;

	connectedCallback(): void {
		this.addEventListener("visitor-stats", this.render);
		this.render();
	}

	private render() {
		const world = this.querySelector(".world");
		const arcs = this.querySelector("svg");
		const label = this.querySelector("[data-location]");
		if (!world || !arcs || !label || this.stats === undefined) return;
		arcs.replaceChildren();
		for (const button of world.querySelectorAll("button")) button.remove();
		label.textContent = "";
		const data = this.stats;
		if (!data?.places.length) return;

		const origin = project(data.places[0]);
		let selected: HTMLButtonElement | undefined;
		for (const [index, place] of data.places.entries()) {
			const { x, y } = project(place);
			if (index > 0 && index <= 10) {
				const path = document.createElementNS(
					"http://www.w3.org/2000/svg",
					"path",
				);
				const lift = Math.min(Math.abs(origin.x - x) * 0.3, origin.y + y);
				path.setAttribute(
					"d",
					`M${origin.x},${origin.y} Q${(origin.x + x) / 2},${(origin.y + y) / 2 - lift} ${x},${y}`,
				);
				path.setAttribute("pathLength", "1");
				path.style.animationDelay = `${-index * 0.77}s`;
				arcs.append(path);
			}
			const marker = document.createElement("button");
			marker.type = "button";
			marker.style.left = `${x / 14.4}%`;
			marker.style.top = `${y / 5.8}%`;
			const description = `${place.city} · ${regions.of(place.country)} · ${format(place.visits)} 次`;
			marker.setAttribute("aria-label", description);
			marker.setAttribute("aria-pressed", "false");
			const select = () => {
				selected?.setAttribute("aria-pressed", "false");
				selected = marker;
				marker.setAttribute("aria-pressed", "true");
				label.textContent = description;
			};
			marker.onfocus = marker.onpointerenter = marker.onclick = select;
			world.append(marker);
			if (index === 0) select();
		}
	}
}
