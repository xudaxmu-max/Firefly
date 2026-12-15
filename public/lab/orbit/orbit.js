(() => {
	const canvas = document.querySelector("canvas");
	const ctx = canvas.getContext("2d", { alpha: false });
	if (!ctx) return;
	const motion = document.querySelector("#motion");
	const shape = document.querySelector("#shape");
	const controls = document.querySelector(".controls");
	const reduced = matchMedia("(prefers-reduced-motion: reduce)");
	const { sin, cos, min, max, PI } = Math;
	const forms = [
		// 扭转半圈数、起伏次数、起伏深度、半带宽、径向变化
		[3, 2, 0.23, 0.47, 0.035],
		[1, 2, 0.46, 0.66, 0.12],
		[4, 3, 0.35, 0.38, 0.18],
	];
	let form = 0;
	let time = 0;
	let running = !reduced.matches;
	let width;
	let height;
	let area;
	let lines;
	let samples;
	let points;
	let slices;
	let bands;
	let yaw = 0;
	let tilt = 0;
	let hoverX = 0;
	let hoverY = 0;
	let dx = 0;
	let dy = 0;
	let frame = 0;
	let previous = 0;
	let visible = true;
	let drag;

	const sections = 64;
	function resize() {
		width = canvas.clientWidth;
		height = canvas.clientHeight;
		area = max(height * 0.54, controls.offsetTop);
		const dpr = min(devicePixelRatio || 1, 2.5, 3000 / max(1, width, height));
		canvas.width = Math.round(width * dpr);
		canvas.height = Math.round(height * dpr);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.lineJoin = ctx.lineCap = "round";
		lines = max(24, min(70, Math.round(min(width, area * 1.55) / 13)));
		samples = max(3, min(8, Math.ceil(area / 120)));
		points = new Float32Array((sections * samples + 1) * lines * 2);
		slices = Array.from({ length: sections }, (_, index) => ({ index, z: 0 }));
		bands = [
			[0.03, "#e4dbff"],
			[0.22, "#bbaaff"],
			[0.48, "#e0e1fb"],
			[0.83, "#fafbff"],
			[0.94, "#adddff"],
			[1, "#f9fcff"],
		].map(([end, color]) => [Math.round(end * lines), color]);
		request();
	}

	// 以一条闭合空间曲线为轴，沿截面放置对称的细丝。奇数次半扭转时
	// 两侧刚好互换，首尾依然相接。投影后根据前后关系绘制带面。
	function draw() {
		if (!width || !area) return;
		const [turns, waves, depth, span, ripple] = forms[form];
		const a = tilt + dy - 0.92 + 0.1 * sin(time * 0.33);
		const b = yaw + dx - 0.2 + 0.18 * sin(time * 0.22);
		const roll = -0.24 + 0.1 * cos(time * 0.25);
		const ca = cos(a);
		const sa = sin(a);
		const cb = cos(b);
		const sb = sin(b);
		const cr = cos(roll);
		const sr = sin(roll);
		const length = samples * sections;
		let x0 = Number.POSITIVE_INFINITY;
		let y0 = Number.POSITIVE_INFINITY;
		let x1 = Number.NEGATIVE_INFINITY;
		let y1 = Number.NEGATIVE_INFINITY;
		let pos = 0;
		for (let i = 0; i <= length; i++) {
			const t = (2 * PI * i) / length;
			const phase = waves * t - 0.21 * time;
			const angle = (turns * t) / 2 + 0.135 * time + 0.3 * sin(phase) - 1.12;
			const radius = 1 + ripple * cos(phase);
			const z = depth * sin(phase + 0.7);
			const strip = span * (1 + 0.14 * cos(2 * t + time * 0.35));
			const ct = cos(t);
			const st = sin(t) * 0.91;
			const dr = strip * cos(angle);
			const dz = strip * sin(angle);
			if (i < length && i % samples === 0) {
				const slice = slices[i / samples];
				slice.index = i / samples;
				slice.z = (radius * st * sa + z * ca) * cb - radius * ct * sb;
			}
			for (let j = 0; j < lines; j++) {
				const u = (2 * j) / (lines - 1) - 1;
				const r = radius + u * dr;
				const h = z + u * dz;
				const v = r * st * sa + h * ca;
				const x = r * ct * cb + v * sb;
				const y = r * st * ca - h * sa;
				const k = 5 / (5 - v * cb + r * ct * sb);
				const px = (x * cr - y * sr) * k;
				const py = (x * sr + y * cr) * k;
				points[pos++] = px;
				points[pos++] = py;
				x0 = min(x0, px);
				x1 = max(x1, px);
				y0 = min(y0, py);
				y1 = max(y1, py);
			}
		}
		ctx.fillStyle = "#000";
		ctx.fillRect(0, 0, width, height);
		ctx.save();
		const stretch = max(0.8, min(1.2, (width / area) * 0.66));
		const scale = min(
			(width * 0.91) / (x1 - x0) / stretch,
			(area * 0.9) / (y1 - y0),
		);
		ctx.translate(width / 2, area / 2 + 3);
		ctx.scale(scale * stretch, scale);
		ctx.translate(-(x1 + x0) / 2, -(y1 + y0) / 2);
		ctx.lineWidth = max(0.79, min(1, area / 540)) / scale;

		const stride = lines * 2;
		slices.sort((a, b) => a.z - b.z);
		for (const { index, z } of slices) {
			const start = index * samples * stride;
			const end = start + samples * stride;
			ctx.beginPath();
			ctx.moveTo(points[start], points[start + 1]);
			for (let p = start + stride; p <= end; p += stride)
				ctx.lineTo(points[p], points[p + 1]);
			for (let p = end + stride - 2; p >= start; p -= stride)
				ctx.lineTo(points[p], points[p + 1]);
			ctx.globalAlpha = 0.47;
			ctx.fill();
			const light = cos((4 * PI * index) / sections - time * 0.55);
			ctx.globalAlpha = min(1, 0.85 + z * 0.16 + light * 0.13);
			let j = 0;
			for (const [limit, color] of bands) {
				ctx.beginPath();
				for (; j < limit; j++) {
					const first = start + j * 2;
					ctx.moveTo(points[first], points[first + 1]);
					for (let p = first + stride; p <= end + j * 2; p += stride)
						ctx.lineTo(points[p], points[p + 1]);
				}
				ctx.strokeStyle = color;
				ctx.stroke();
			}
		}
		ctx.restore();
	}

	function request() {
		if (!frame && visible && !document.hidden)
			frame = requestAnimationFrame(tick);
	}
	function tick(now) {
		frame = 0;
		const elapsed = previous ? min(60, now - previous) : 0;
		if (running && !drag && elapsed && elapsed < 29) return request();
		previous = now;
		if (running && !drag) time += elapsed / 1000;
		const ease = reduced.matches || !running ? 1 : 1 - Math.exp(-elapsed / 130);
		dx += (hoverX - dx) * ease;
		dy += (hoverY - dy) * ease;
		draw();
		if (running && !drag) request();
	}
	function updateMotion(value) {
		running = value;
		if (!running) {
			hoverX = dx;
			hoverY = dy;
		}
		previous = 0;
		motion.classList.toggle("paused", !running);
		motion.title = running ? "暂停" : "继续";
		motion.setAttribute("aria-label", motion.title);
		request();
	}
	function changeForm() {
		form = (form + 1) % forms.length;
		document.querySelector("output").textContent =
			`第 ${form + 1} 种形态，共 ${forms.length} 种`;
		request();
	}
	motion.onclick = () => updateMotion(!running);
	shape.onclick = changeForm;
	reduced.onchange = () => updateMotion(!reduced.matches);
	canvas.onpointerdown = (e) => {
		if (!e.isPrimary || e.button !== 0 || drag) return;
		canvas.setPointerCapture(e.pointerId);
		yaw += dx;
		tilt += dy;
		dx = dy = hoverX = hoverY = 0;
		drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw, tilt };
	};
	canvas.onpointermove = (e) => {
		if (drag && drag.id === e.pointerId) {
			const unit = PI / max(1, min(width, area));
			yaw = drag.yaw + (e.clientX - drag.x) * unit;
			tilt = drag.tilt - (e.clientY - drag.y) * unit;
			request();
		} else if (
			!drag &&
			running &&
			!reduced.matches &&
			e.pointerType === "mouse"
		) {
			hoverX = (e.clientX / width - 0.5) * 0.6;
			hoverY = (0.5 - e.clientY / height) * 0.48;
		}
	};
	canvas.onpointerleave = () => {
		if (running) hoverX = hoverY = 0;
	};
	canvas.onlostpointercapture = (e) => {
		if (drag?.id !== e.pointerId) return;
		drag = undefined;
		previous = 0;
		request();
	};
	canvas.onkeydown = (e) => {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		switch (e.key) {
			case "ArrowLeft":
				yaw -= 0.14;
				break;
			case "ArrowRight":
				yaw += 0.14;
				break;
			case "ArrowUp":
				tilt += 0.14;
				break;
			case "ArrowDown":
				tilt -= 0.14;
				break;
			case "Home":
				yaw = tilt = hoverX = hoverY = dx = dy = 0;
				break;
			case " ":
				if (!e.repeat) updateMotion(!running);
				break;
			case "Enter":
				if (!e.repeat) changeForm();
				break;
			default:
				return;
		}
		e.preventDefault();
		request();
	};
	function sync() {
		cancelAnimationFrame(frame);
		frame = previous = 0;
		request();
	}
	document.addEventListener("visibilitychange", sync);
	new IntersectionObserver(([entry]) => {
		visible = entry.isIntersecting;
		sync();
	}).observe(canvas);
	window.addEventListener("resize", resize);
	resize();
	updateMotion(running);
})();
