// Orthographic rounded die. Draw on demand so an idle page never animates the canvas.
export function drawDie(
	canvas: HTMLCanvasElement,
	yaw: number,
	pitch: number,
	spin: number,
	moving = false,
): void {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	const size = moving ? 108 : 288;
	const output = moving
		? size
		: Math.min(size, Math.round(72 * devicePixelRatio));
	if (canvas.width !== output) canvas.width = canvas.height = output;
	const img = ctx.createImageData(size, size);
	const pixels = img.data;
	const sy = Math.sin(yaw);
	const cy = Math.cos(yaw);
	const sx = Math.sin(pitch);
	const cx = Math.cos(pitch);
	const sz = Math.sin(spin);
	const cz = Math.cos(spin);
	const scale = 3.65 / size;
	const round = 0.265;
	const core = 1 - round;
	for (let row = 0; row < size; row++) {
		const v = (row + 0.5) * scale - 1.825;
		for (let col = 0; col < size; col++) {
			const u = (col + 0.5) * scale - 1.825;
			if (u * u + v * v > 2.55) continue;
			let z = 1.66;
			let x = 0;
			let y = 0;
			let w = 0;
			let dx = 0;
			let dy = 0;
			let dw = 0;
			let distance = 1;
			for (let step = 0; step < 16; step++) {
				const depth = cx * z - sx * v;
				const horizontal = cy * u - sy * depth;
				const vertical = cx * v + sx * z;
				x = cz * horizontal + sz * vertical;
				y = cz * vertical - sz * horizontal;
				w = sy * u + cy * depth;
				dx = x - Math.max(-core, Math.min(core, x));
				dy = y - Math.max(-core, Math.min(core, y));
				dw = w - Math.max(-core, Math.min(core, w));
				distance = Math.sqrt(dx * dx + dy * dy + dw * dw) - round;
				if (distance < 0.001 || z < -1.65) break;
				z -= distance;
			}
			if (distance > 0.006) continue;
			const inv = 1 / (round + distance);
			const ex = cz * dx - sz * dy;
			const ey = sz * dx + cz * dy;
			const nx = (cy * ex + sy * dw) * inv;
			const ny = (cx * ey - sx * (cy * dw - sy * ex)) * inv;
			const nz = (sx * ey + cx * (cy * dw - sy * ex)) * inv;
			const spec = Math.max(0, -0.36 * nx - 0.81 * ny + 0.46 * nz);
			const light = Math.max(0, -0.58 * nx - 0.72 * ny + 0.38 * nz);
			const rim = Math.pow(Math.max(0, 1 - nz), 3);
			const strip = Math.max(0, 0.51 * nx - 0.32 * ny + 0.797 * nz);
			let value =
				23 +
				43 * light -
				v * 7 -
				u * 3 +
				58 * rim +
				103 * Math.pow(spec, 46) +
				33 * Math.pow(strip, 55);
			// Opposite faces add up to seven. Recesses have a dark upper lip and a pale lower edge.
			let face: number;
			let a: number;
			let b: number;
			if (Math.abs(y) > Math.max(Math.abs(x), Math.abs(w))) {
				face = y < 0 ? 1 : 6;
				a = x;
				b = w;
			} else if (Math.abs(w) > Math.abs(x)) {
				face = w > 0 ? 3 : 4;
				a = x;
				b = y;
			} else {
				face = x > 0 ? 5 : 2;
				a = w;
				b = y;
			}
			let dot = face % 2 ? a * a + b * b : 9;
			const ax = Math.abs(a) - 0.51;
			const by = Math.abs(b) - 0.51;
			if (face >= 4 || (face > 1 && a * b < 0))
				dot = Math.min(dot, ax * ax + by * by);
			if (face === 6) dot = Math.min(dot, ax * ax + b * b);
			let cream = 0;
			if (dot < 0.05) {
				const d = Math.sqrt(dot) / (face === 1 ? 0.2 : 0.16);
				const inset = Math.max(
					-1,
					Math.min(1, (b - Math.round(b / 0.51) * 0.51) * 6),
				);
				if (d < 1) {
					value = 247 - 39 * d * d + 12 * inset;
					cream = 1;
				} else if (d < 1.22) value = 15 + 42 * Math.max(0, inset);
			}
			const p = (row * size + col) * 4;
			pixels[p] = value;
			pixels[p + 1] = value + 1 - 4 * cream;
			pixels[p + 2] = value + 6 - 18 * cream;
			pixels[p + 3] = 255;
		}
	}
	if (size === output) ctx.putImageData(img, 0, 0);
	else {
		const buffer = document.createElement("canvas");
		buffer.width = buffer.height = size;
		buffer.getContext("2d")!.putImageData(img, 0, 0);
		ctx.clearRect(0, 0, output, output);
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(buffer, 0, 0, output, output);
	}
}
