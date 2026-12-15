// 文章月份和实验室分类共用同一套拖动、方向键和点击逻辑。
export function bindShelfRail(
	host: HTMLElement,
	signal: AbortSignal,
	initial: number,
	change: (index: number) => void,
): ((index: number) => void) | undefined {
	const rail = host.querySelector<HTMLElement>(".rail");
	const track = rail?.querySelector<HTMLElement>(".track");
	if (!rail || !track) return;
	const buttons = Array.from(
		track.querySelectorAll<HTMLButtonElement>("button:not([hidden])"),
	);
	let current = -1;
	const select = (index: number) => {
		if (!buttons[index] || current === index) return;
		current = index;
		track.style.setProperty("--index", String(index));
		buttons.forEach((button, i) => {
			button.setAttribute("aria-pressed", String(i === index));
			button.tabIndex = i === index ? 0 : -1;
		});
		change(index);
	};
	select(initial);
	host.setAttribute("data-ready", "");
	rail.addEventListener(
		"keydown",
		(event) => {
			if (event.altKey || event.metaKey || event.ctrlKey) return;
			switch (event.key) {
				case "ArrowUp":
				case "ArrowLeft":
					select(current - 1);
					break;
				case "ArrowDown":
				case "ArrowRight":
					select(current + 1);
					break;
				case "Home":
					select(0);
					break;
				case "End":
					select(buttons.length - 1);
					break;
				default:
					return;
			}
			event.preventDefault();
			buttons[current].focus({ preventScroll: true });
		},
		{ signal },
	);

	if (buttons.length === 1) return select;
	let step = 0;
	let axis: "clientX" | "clientY" = "clientY";
	let drag: { origin: number; id: number; start: number } | undefined;
	let moved = false;
	buttons.forEach((button, index) => {
		button.addEventListener(
			"click",
			(event) => {
				if (!moved || event.detail === 0) select(index);
			},
			{ signal },
		);
	});
	rail.addEventListener(
		"pointerdown",
		(event) => {
			if (!event.isPrimary || event.button !== 0) return;
			const styles = getComputedStyle(rail);
			step = Number.parseFloat(styles.getPropertyValue("--step"));
			axis =
				styles.getPropertyValue("--horizontal").trim() === "1"
					? "clientX"
					: "clientY";
			moved = false;
			drag = {
				origin: event[axis],
				id: event.pointerId,
				start: event.timeStamp,
			};
		},
		{ signal },
	);
	rail.addEventListener(
		"pointermove",
		(event) => {
			if (drag?.id !== event.pointerId) return;
			const offset = event[axis] - drag.origin;
			if (!moved && Math.abs(offset) < 4) return;
			if (!moved) {
				moved = true;
				rail.setPointerCapture(event.pointerId);
				rail.setAttribute("data-dragging", "");
			}
			const distance = Math.min(
				current * step + 12,
				Math.max((current - buttons.length + 1) * step - 12, offset),
			);
			track.style.setProperty("--drag", `${distance}px`);
		},
		{ signal },
	);
	const finish = (event: PointerEvent) => {
		if (drag?.id !== event.pointerId) return;
		const offset = drag.origin - event[axis];
		const velocity =
			Math.abs(offset) / Math.max(1, event.timeStamp - drag.start);
		drag = undefined;
		rail.removeAttribute("data-dragging");
		track.style.removeProperty("--drag");
		if (!moved || event.type !== "pointerup") return;
		const steps = Math.max(
			Math.round(Math.abs(offset) / step),
			velocity > 0.2 ? 1 : 0,
		);
		select(
			Math.max(
				0,
				Math.min(buttons.length - 1, current + Math.sign(offset) * steps),
			),
		);
	};
	rail.addEventListener("pointerup", finish, { signal });
	rail.addEventListener("pointercancel", finish, { signal });
	rail.addEventListener(
		"lostpointercapture",
		(event) => {
			if (event.target === rail) finish(event);
		},
		{ signal },
	);
	rail.addEventListener(
		"pointerleave",
		(event) => {
			if (!moved) finish(event);
		},
		{ signal },
	);
	return select;
}
