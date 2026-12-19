// 用球面的切平面投影照片。拖动时后退到广角视图，停下后最近的节点转到正面。
const pitch = 0.235;
const rowHeight = Math.sqrt(3) / 2;
const stagger = (row: number) => (row & 1) / 2;
const wrap = (i: number, count: number) => ((i % count) + count) % count;

export function mountInfiniteMenu(
	host: HTMLElement,
	stage: HTMLElement,
	photos: HTMLAnchorElement[],
	options: {
		initial?: HTMLAnchorElement;
		onSelect?: (photo: HTMLAnchorElement) => void;
	} = {},
): () => void {
	const controller = new AbortController();
	const { signal } = controller;
	const reduced = matchMedia("(prefers-reduced-motion: reduce)");
	const tiles = new Map<string, HTMLSpanElement>();
	const stride = Math.min(5, Math.max(1, Math.floor(photos.length / 2.5)));
	const indexOf = (column: number, row: number) =>
		wrap(row * stride + column, photos.length);
	const width = host.clientWidth;
	const height = host.clientHeight;
	const side = Math.min(width * 0.34, height * 0.57);
	let current = options.initial
		? Math.max(0, photos.indexOf(options.initial))
		: 0;
	let x = current;
	let y = 0;
	let zoom = 1;
	let targetX = x;
	let targetY = 0;
	let frame = 0;
	let previous = 0;
	let drag:
		| {
				id: number;
				left: number;
				top: number;
				startX: number;
				startY: number;
				time: number;
				vx: number;
				vy: number;
				tile?: HTMLSpanElement;
		  }
		| undefined;
	let dragging = false;

	host.setAttribute("sphere", "");
	host.tabIndex = 0;
	host.setAttribute("role", "group");
	host.setAttribute("aria-roledescription", "相册");
	host.setAttribute("aria-description", "方向键切换照片，回车查看原图");
	host.setAttribute("aria-label", photos[current].ariaLabel || "相册");
	stage.style.setProperty("--side", `${side}px`);

	// 行错开半格，在六角格上寻找释放点附近距离最小的照片。
	function nearest(u: number, v: number) {
		let best = Number.POSITIVE_INFINITY;
		let column = 0;
		let row = 0;
		const floor = Math.floor(v / rowHeight);
		for (let j = floor; j <= floor + 1; j++) {
			const i = Math.round(u - stagger(j));
			const distance = (u - i - stagger(j)) ** 2 + (v - j * rowHeight) ** 2;
			if (distance < best) {
				best = distance;
				column = i;
				row = j;
			}
		}
		return { column, row };
	}

	function render() {
		const radius = side / (0.74 * pitch);
		const camera = 1.45 * radius;
		const retreat = camera * (1 / zoom - 1);
		const seen = new Set<string>();
		const center = nearest(x, y);
		const mid = Math.round(y / rowHeight);
		// 只投影相机前方的可见区域，节点数与相册总量无关。
		for (let row = mid - 6; row <= mid + 6; row++) {
			const v = (row * rowHeight - y) * pitch;
			const start = Math.round(x - stagger(row));
			for (let col = start - 5; col <= start + 5; col++) {
				const u = (col + stagger(row) - x) * pitch;
				const arc = Math.hypot(u, v);
				if (arc > 1.27) continue;
				const distance = radius * (1 - Math.cos(arc)) + retreat;
				const scale = camera / (camera + distance);
				const k = arc ? (radius * Math.sin(arc)) / arc : 0;
				const dx = k * u;
				const dy = k * v;
				if (
					(Math.abs(dx) - side * 0.75) * scale > width / 2 ||
					(Math.abs(dy) - side * 0.75) * scale > height / 2
				)
					continue;

				const key = `${col}/${row}`;
				seen.add(key);
				let tile = tiles.get(key);
				if (!tile) {
					tile = document.createElement("span");
					tile.className = "photo-tile";
					const image = new Image();
					image.alt = "";
					image.draggable = false;
					image.decoding = "async";
					tile.dataset.col = String(col);
					tile.dataset.row = String(row);
					image.src = photos[indexOf(col, row)].href;
					tile.append(image);
					tiles.set(key, tile);
					stage.append(tile);
				}
				const tilt = arc ? `rotate3d(${-v},${u},0,${arc}rad)` : "";
				tile.style.transform = `translate3d(${dx}px,${dy}px,-${distance}px) ${tilt}`;
				tile.style.opacity = String(
					Math.max(0, Math.min(1, (1.24 - arc) * 4.8)) *
						(1 - Math.min(0.58, arc * 0.66)),
				);
				tile.toggleAttribute(
					"center",
					col === center.column && row === center.row,
				);
			}
		}
		stage.style.perspective = `${camera}px`;
		for (const [key, tile] of tiles) {
			if (seen.has(key)) continue;
			tile.remove();
			tiles.delete(key);
		}
	}

	function request() {
		if (!frame) frame = requestAnimationFrame(update);
	}
	function update(now: number) {
		frame = 0;
		const dt = Math.min(38, now - previous);
		previous = now;
		const far = dragging && !reduced.matches ? 0.4 : 1;
		const ease = reduced.matches ? 1 : 1 - Math.exp(-dt / (dragging ? 34 : 96));
		x += (targetX - x) * ease;
		y += (targetY - y) * ease;
		zoom += (far - zoom) * (reduced.matches ? 1 : 1 - Math.exp(-dt / 120));
		if (
			Math.abs(x - targetX) + Math.abs(y - targetY) + Math.abs(zoom - far) >
			0.001
		) {
			request();
		} else {
			x = targetX;
			y = targetY;
			zoom = far;
		}
		render();
	}
	function select(column: number, row: number) {
		targetX = column + stagger(row);
		targetY = row * rowHeight;
		current = indexOf(column, row);
		options.onSelect?.(photos[current]);
		host.setAttribute("aria-label", photos[current].ariaLabel || "相册");
		request();
	}
	function openCurrent() {
		options.onSelect?.(photos[current]);
		photos[current].click();
	}

	stage.addEventListener(
		"pointerdown",
		(e) => {
			if (!e.isPrimary || e.button || drag) return;
			stage.setPointerCapture(e.pointerId);
			drag = {
				id: e.pointerId,
				left: e.clientX,
				top: e.clientY,
				startX: x,
				startY: y,
				time: e.timeStamp,
				vx: 0,
				vy: 0,
				tile: e.target instanceof HTMLSpanElement ? e.target : undefined,
			};
		},
		{ signal },
	);

	stage.addEventListener(
		"pointermove",
		(e) => {
			if (!drag || e.pointerId !== drag.id) return;
			const dx = e.clientX - drag.left;
			const dy = e.clientY - drag.top;
			if (!dragging && Math.hypot(dx, dy) < 5) return;
			dragging = true;
			host.setAttribute("dragging", "");
			const unit = side * (reduced.matches ? 1 : 0.61);
			const dt = Math.max(10, e.timeStamp - drag.time);
			const nextX = drag.startX - dx / unit;
			const nextY = drag.startY - dy / unit;
			drag.vx = 0.6 * drag.vx + (0.4 * (nextX - targetX)) / dt;
			drag.vy = 0.6 * drag.vy + (0.4 * (nextY - targetY)) / dt;
			drag.time = e.timeStamp;
			targetX = nextX;
			targetY = nextY;
			request();
		},
		{ signal },
	);

	function release(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.id) return;
		const { tile, vx, vy, time } = drag;
		drag = undefined;
		if (dragging) {
			dragging = false;
			host.removeAttribute("dragging");
			const inertia =
				reduced.matches || e.timeStamp - time > 90
					? 0
					: Math.min(115, 1.6 / Math.hypot(vx, vy));
			const { column, row } = nearest(
				targetX + vx * inertia,
				targetY + vy * inertia,
			);
			select(column, row);
		} else if (tile && e.type === "pointerup") {
			const col = Number(tile.dataset.col);
			const row = Number(tile.dataset.row);
			if (tile.hasAttribute("center") && current === indexOf(col, row)) {
				openCurrent();
			} else select(col, row);
		}
	}
	stage.addEventListener("pointerup", release, { signal });
	stage.addEventListener("lostpointercapture", release, { signal });
	host.addEventListener(
		"keydown",
		(e) => {
			if (drag || e.altKey || e.metaKey || e.ctrlKey) return;
			const { column, row } = nearest(targetX, targetY);
			switch (e.key) {
				case "ArrowRight":
					select(column + 1, row);
					break;
				case "ArrowLeft":
					select(column - 1, row);
					break;
				case "ArrowDown":
					select(column, row + 1);
					break;
				case "ArrowUp":
					select(column, row - 1);
					break;
				case "Home":
					select(0, 0);
					break;
				case "End":
					select(-1, 0);
					break;
				case "Enter":
				case " ":
					if (!e.repeat) openCurrent();
					break;
				default:
					return;
			}
			e.preventDefault();
		},
		{ signal },
	);
	render();

	return () => {
		controller.abort();
		cancelAnimationFrame(frame);
		stage.replaceChildren();
		stage.removeAttribute("style");
		for (const key of [
			"sphere",
			"dragging",
			"tabindex",
			"role",
			"aria-label",
			"aria-description",
			"aria-roledescription",
		])
			host.removeAttribute(key);
	};
}
