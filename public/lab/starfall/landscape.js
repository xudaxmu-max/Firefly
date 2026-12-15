// 以 256 像素高的画布构图。地形跟随宽度，月亮、房屋和树木保持比例。
const HEIGHT = 256;
const SHORE = 194;
const moonX = (w) => Math.round(w * 0.76);
const clamp = (n) => Math.max(0, Math.min(1, n));
const twinkles = [
	[0.055, 47],
	[0.183, 26],
	[0.39, 41],
	[0.485, 14],
	[0.56, 65],
	[0.619, 33],
	[0.739, 19],
	[0.853, 37],
	[0.951, 65],
	[0.89, 107],
];

function mix(a, b, t) {
	if (t <= 0) return a;
	if (t >= 1) return b;
	const u = 1 - t;
	return (
		(((a >> 16) * u + (b >> 16) * t + 0.5) << 16) |
		((((a >> 8) & 255) * u + ((b >> 8) & 255) * t + 0.5) << 8) |
		(((a & 255) * u + (b & 255) * t + 0.5) | 0)
	);
}

// 分段色阶与起伏的山脊共用相邻控制点插值。
function sample(points, x, interpolate = (a, b, t) => a + (b - a) * t) {
	let i = 1;
	while (i < points.length - 1 && x > points[i][0]) i++;
	const [from, a] = points[i - 1];
	const [to, b] = points[i];
	return interpolate(a, b, clamp((x - from) / (to - from)));
}

function randomSequence(initialSeed) {
	let seed = initialSeed;
	return () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 4294967296;
	};
}

// 离屏逐像素合成，湖面可以直接采样上方的山、灯火和树影。
export function paintLandscape(ctx, width, height) {
	const w = Math.max(1, Math.round((width * HEIGHT) / height));
	const pixels = new Uint32Array(w * HEIGHT);
	const rand = randomSequence(713);
	const between = (a, b) => a + Math.floor(rand() * (b - a + 1));
	const moon = moonX(w);
	const cabin = Math.round(w * 0.245);

	function dot(x, y, color, opacity = 1) {
		if (x < 0 || y < 0 || x >= w || y >= HEIGHT) return;
		const i = y * w + x;
		pixels[i] = mix(pixels[i], color, opacity);
	}
	function bar(x, y, length, color, opacity = 1) {
		for (let i = 0; i < length; i++) dot(x + i, y, color, opacity);
	}
	function line(x, y, dx, dy, color, opacity = 1) {
		const steps = Math.max(1, Math.abs(dx), Math.abs(dy));
		for (let i = 0; i <= steps; i++) {
			dot(
				x + Math.round((dx * i) / steps),
				y + Math.round((dy * i) / steps),
				color,
				opacity,
			);
		}
	}
	function glow(cx, cy, rx, ry, color, opacity) {
		for (let y = -ry; y <= ry; y++) {
			for (let x = -rx; x <= rx; x++) {
				const light = 1 - (x * x) / (rx * rx) - (y * y) / (ry * ry);
				if (light > 0) dot(cx + x, cy + y, color, opacity * light ** 3);
			}
		}
	}

	// 斜穿夜空的光尘，山谷的粉金色天光集中在月亮下方。
	const sky = [
		[0, 0x101337],
		[39, 0x1d2258],
		[78, 0x34327c],
		[107, 0x514597],
		[130, 0x865da9],
		[148, 0xe383b3],
		[162, 0xffb491],
		[180, 0xffcc9f],
	];
	const dustX = (y) => w * (0.64 - y / 285) + 6 * Math.sin(y * 0.075);
	for (let y = 0; y < SHORE; y++) {
		const base = sample(sky, y - (y % 2), mix);
		const belt = dustX(y);
		for (let x = 0; x < w; x++) {
			const d = Math.abs(x - belt);
			const haze = clamp(1 - d / 64) * clamp(1 - y / 128);
			const grain =
				haze > 0
					? Math.sin(x * 0.19 + y * 0.34) + Math.cos(y * 0.13 - x * 0.055)
					: 0;
			let color = mix(
				base,
				0x8e76d6,
				haze * (0.16 + grain * 0.045 + rand() * 0.12),
			);
			const light =
				clamp(1 - Math.abs(x - moon) / (w * 0.64)) * clamp((y - 76) / 74);
			color = mix(color, 0xffbeaa, light * light * 0.53);
			dot(x, y, color);
		}
	}
	for (let i = 0; i < 52; i++) {
		const y = between(0, 94);
		glow(
			Math.round(dustX(y)) + between(-22, 22),
			y,
			between(5, 28),
			between(4, 16),
			i % 3 ? 0x8677e2 : 0x85d6ff,
			rand() * 0.1,
		);
	}
	for (let i = 0; i < w * 3.4; i++) {
		const y = between(0, 144);
		const x =
			i < w ? Math.round(dustX(y)) + between(-40, 40) : between(0, w - 1);
		const fade = clamp((146 - y) / 65) * (x < w * 0.49 && y > 50 ? 0.45 : 1);
		const color = [0x98caff, 0xfecfff, 0xfff7f1, 0xb8aeff][i % 4];
		const light = (0.13 + rand() ** 3 * 0.8) * fade;
		if (light > 0.8 && rand() < 0.4) {
			glow(x, y, 4, 4, color, 0.16);
			bar(x - 1, y, 3, color, 0.26);
			line(x, y - 1, 0, 2, color, 0.26);
		}
		dot(x, y, color, light);
	}
	for (const [u, y] of twinkles) {
		const x = Math.round(u * w);
		glow(x, y, 5, 5, 0xa2d9ff, 0.35);
		dot(x, y, 0xfff9fa);
	}

	// 三层月晕、亮边以及偏暖的月海。
	glow(moon, 74, 94, 94, 0xada4ff, 0.33);
	glow(moon, 74, 58, 58, 0xffbbce, 0.55);
	glow(moon, 74, 41, 41, 0xffdf92, 0.94);
	for (let y = -26; y <= 26; y++) {
		for (let x = -26; x <= 26; x++) {
			const radius = Math.hypot(x, y);
			if (radius > 26) continue;
			let color = mix(0xfffee6, 0xffe7ad, (y + 23) / 49);
			if (radius >= 23.8) color = 0xfffce0;
			dot(moon + x, 74 + y, color, radius <= 25 ? 1 : 0.38);
		}
	}
	for (const [dx, dy, r] of [
		[-16, -8, 5],
		[-10, -10, 5],
		[-4, -7, 3],
		[-15, 0, 3],
		[-12, 5, 5],
		[-7, 10, 3],
		[10, -10, 4],
		[15, -6, 3],
		[13, 7, 4],
		[8, 11, 5],
		[2, 15, 3],
		[7, 18, 2],
	]) {
		for (let y = -r; y <= r; y++) {
			const a = Math.round(Math.sqrt(r * r - y * y));
			bar(
				moon + dx - a + between(-1, 1),
				74 + dy + y,
				2 * a + between(-1, 1),
				0xf6b575,
				0.24,
			);
		}
	}

	// 云层以水平短笔触叠加。留出画面左中部的深色空间。
	function cloud(u, y, size, depth, shade, rim) {
		const cx = Math.round(u * w);
		const span = Math.round(size * w);
		for (let i = 0; i < span; i++) {
			const x = (i / span - 0.5) * 2;
			const top =
				(1 - x * x) * (0.64 + 0.19 * Math.cos(x * 9) + 0.14 * Math.sin(x * 17));
			const h = Math.round(top * depth + rand());
			const left = cx + i - (span >> 1);
			for (let j = 0; j < h; j++) {
				const color = mix(rim, shade, clamp((j + 0.2) / (depth * 0.46)));
				dot(left, y - j, color, 0.8);
			}
		}
		for (let i = 0; i < 10; i++) {
			const x = cx + between(-Math.round(span * 0.78), span >> 1);
			const length = between(3, Math.max(4, span >> 1));
			bar(x, y + between(-2, 4), length, i % 3 ? rim : shade, 0.46);
		}
	}
	cloud(1, 83, 0.25, 8, 0x66589e, 0xc69ac4);
	cloud(0.663, 94, 0.21, 5, 0xb283b4, 0xffc9bb);
	cloud(0.88, 102, 0.18, 4, 0x9d799f, 0xe7a9b7);
	cloud(0.04, 124, 0.32, 9, 0x504182, 0xd283b8);
	cloud(0.99, 130, 0.44, 18, 0x64518e, 0xff9eae);
	cloud(0.57, 134, 0.17, 5, 0x98609f, 0xffa9ad);
	cloud(0.32, 143, 0.34, 8, 0x825395, 0xff9dac);
	cloud(0.76, 148, 0.23, 4, 0xe988ae, 0xffc6ac);

	// 远山的迎光坡用细碎的斜面，山脚逐渐隐入薄霭。
	function mountains(points, shadow, face, mist) {
		const ridge = [];
		let jitter = 0;
		for (let x = 0; x < w; x++) {
			jitter = jitter * 0.76 + (rand() - 0.5) * 2.4;
			ridge.push(Math.round(sample(points, x / w) + jitter));
		}
		for (let x = 0; x < w; x++) {
			const y = ridge[x];
			const dir = x < moon ? 1 : -1;
			const glint = clamp(1 - Math.abs(moon - x) / (w * 0.48));
			const tilt = 0.61 + Math.sin(x * 0.16) * 0.19;
			for (let j = 0; j < SHORE - y; j++) {
				const k = Math.max(0, Math.min(w - 1, x + dir * Math.round(j * tilt)));
				const slope = ridge[Math.min(w - 1, k + 3)] - ridge[Math.max(0, k - 2)];
				const lit = clamp((slope * dir - 0.25) / 4);
				let color = mix(shadow, mist, Math.round(j / 3) * 0.048 + glint * 0.22);
				color = mix(
					color,
					face,
					lit * clamp(1 - j / 19) * (0.56 + rand() * 0.45),
				);
				dot(x, y + j, color);
			}
		}
	}
	mountains(
		[
			[0, 145],
			[0.09, 132],
			[0.16, 147],
			[0.22, 140],
			[0.29, 151],
			[0.4, 158],
			[0.46, 149],
			[0.51, 153],
			[0.591, 130],
			[0.615, 136],
			[0.63, 134],
			[0.7, 151],
			[0.76, 158],
			[0.815, 148],
			[0.86, 151],
			[0.936, 129],
			[1, 148],
		],
		0x735192,
		0xffaaac,
		0xe787a9,
	);
	mountains(
		[
			[0, 147],
			[0.13, 158],
			[0.205, 154],
			[0.29, 167],
			[0.39, 151],
			[0.43, 155],
			[0.57, 172],
			[0.66, 155],
			[0.73, 164],
			[0.79, 168],
			[0.89, 149],
			[0.94, 154],
			[1, 130],
		],
		0x464184,
		0x9561a2,
		0xab6ca6,
	);
	mountains(
		[
			[0, 139],
			[0.11, 158],
			[0.26, 169],
			[0.35, 166],
			[0.44, 171],
			[0.54, 163],
			[0.59, 168],
			[0.705, 182],
			[0.789, 177],
			[0.89, 159],
			[1, 153],
		],
		0x30346e,
		0x625198,
		0x8c66a8,
	);

	function pine(x, bottom, height, color) {
		const tip = bottom - height;
		line(x, tip, 0, height, color);
		for (let j = 2; j < height * 0.93; j++) {
			const reach = j * 0.2 * (0.72 + 0.32 * Math.sin(j * 1.27));
			for (const side of [-1, 1]) {
				const dx = Math.round(side * reach * (0.62 + rand() * 0.54));
				line(x, tip + j, dx, Math.round(Math.abs(dx) * 0.58), color);
			}
		}
	}
	for (let layer = 0; layer < 3; layer++) {
		const color = [0x35316b, 0x202451, 0x101835][layer];
		for (let x = 0; x < w; x++) {
			const u = x / w;
			const edge = Math.abs(u - 0.56) * 2;
			const trees = clamp(edge - layer * 0.24 + 0.09 * Math.sin(u * 27));
			const height =
				Math.round(trees * 22) +
				between(1, 4) +
				(Math.sin(x * 23.4) > 0.91 ? 2 : 0);
			const bottom = SHORE - 5 + layer * 2;
			if (!layer || trees > 0) {
				pine(x, bottom, height, color);
				line(x, bottom, 0, SHORE - bottom, color);
			}
		}
	}
	for (const side of [-1, 1]) {
		for (let i = 0; i < 22; i++) {
			const inset = between(0, Math.round(w * 0.18));
			const height = Math.round((1 - inset / (w * 0.2)) * between(27, 67));
			pine(
				side < 0 ? inset : w - inset,
				SHORE - 1,
				height,
				i % 2 ? 0x101734 : 0x0b1129,
			);
		}
	}

	// 湖畔小屋与对岸的零星灯火。
	for (let i = 0; i < 11; i++) {
		const x = Math.round([0.32, 0.38, 0.71, 0.84][i % 4] * w) + between(-7, 7);
		const y = between(188, 192);
		glow(x, y, 4, 3, 0xff9171, 0.39);
		bar(x, y, between(1, 2), 0xffcd85, 0.85);
	}
	for (let i = 0; i < 9; i++) bar(cabin - 10, 184 + i, 23, 0x34223f);
	for (let i = 0; i < 9; i++) bar(cabin + 5, 175 + i, 3, 0x141631);
	for (let i = 0; i < 8; i++) {
		bar(cabin - 5 - i, 177 + i, 14 + i * 2, 0x121831);
		bar(cabin - 5 - i, 177 + i, 1 + 2 * i, 0x49314b);
		bar(cabin - 5 + i, 177 + i, 2, 0xae6a85);
	}
	bar(cabin - 5, 177, 14, 0xbc7792);
	line(cabin - 6, 177, -7, 7, 0x14132b);
	line(cabin + 9, 177, 7, 7, 0x6f587a);
	line(cabin + 1, 179, 4, 4, 0x29223e);
	line(cabin + 4, 179, 4, 4, 0x29223e);
	bar(cabin + 2, 185, 12, 0x6f3b59);
	for (const i of [-8, -4, 4, 9]) {
		glow(cabin + i, 188, 7, 7, 0xff722b, 0.6);
		for (let j = 0; j < 4; j++)
			bar(cabin + i, 187 + j, 2, j < 3 ? 0xffe69c : 0xffad55);
	}
	bar(cabin - 6, 181, 2, 0xffdc85);
	bar(cabin - 6, 182, 2, 0xffac64);
	bar(cabin - 11, 192, 33, 0x231830);
	bar(cabin + 7, 193, 16, 0x8f5163);
	for (const i of [14, 21]) line(cabin + i, 190, 0, 3, 0x12132c);
	for (let i = 0; i < 14; i++) {
		bar(
			cabin + 6 - Math.round(i * 0.5) + between(-1, 1),
			174 - i,
			between(1, 3),
			0xeeaec7,
			(14 - i) / 48,
		);
	}

	// 水面越近，倒影碎片越宽。留出中部平静的水域。
	const water = [
		[0, 0xc780aa],
		[6, 0x7060ae],
		[15, 0x4c4c9b],
		[33, 0x323a81],
		[62, 0x141d49],
	];
	for (let y = SHORE; y < HEIGHT; y++) {
		const depth = y - SHORE;
		const base = sample(water, depth, mix);
		const reflected = SHORE - 1 - Math.floor(depth * 0.68) + between(-1, 0);
		const dx = between(-4, 4);
		for (let x = 0; x < w; x++) {
			const sx = Math.max(0, Math.min(w - 1, x + dx + between(-1, 1)));
			const edge = Math.abs(x / w - 0.5) * 2;
			const mirror = (0.81 - depth / 65) * (0.4 + edge * 0.77);
			let color = mix(base, pixels[reflected * w + sx], mirror);
			const aura = clamp(1 - Math.abs(x - moon) / (44 + depth * 0.65));
			color = mix(color, 0xff8bb8, aura * aura * (0.55 - depth * 0.004));
			dot(x, y, color);
		}
		for (let i = 0; i < w / 11; i++) {
			const length = between(1, 7 + (depth >> 3));
			bar(between(0, w), y, length, i % 2 ? 0xb6a4ef : 0x0a1241, rand() * 0.23);
		}
		if (depth < 21 && rand() < 0.8) {
			bar(
				cabin + between(-9, 6),
				y,
				between(2, 7),
				0xffaa67,
				(21 - depth) * 0.034,
			);
		}
		for (let i = 0; i < 4; i++) {
			const size = 7 + (depth >> 2);
			const offset = between(-size, size) + dx;
			const length = between(2, 10 + (depth >> 3));
			const glint = (1 - Math.abs(offset) / (size + 6)) * (1 - depth / 96);
			bar(
				moon + offset - (length >> 1),
				y,
				length,
				i % 2 ? 0xffdeab : 0xffaeb2,
				rand() * glint,
			);
		}
		if (rand() < 0.53)
			bar(moon + dx - 4, y, between(3, 12), 0xfff7c7, 0.97 - depth / 103);
	}

	// 前景岸边的石块、芦苇和细叶。
	for (const side of [-1, 1]) {
		const edge = side === 1 ? 0 : w - 1;
		const span = Math.min(64, Math.round(w * 0.19));
		const reed = edge + 8 * side;
		line(reed, 246, 3 * side, -19, 0x0b1128);
		line(reed + 3 * side, 227, 0, -5, 0x1e1936);
		line(reed + 4 * side, 226, 0, -4, 0x5a4270);
		line(reed, 245, -5 * side, -12, 0x090e24);
		line(reed, 245, 9 * side, -10, 0x090e24);
		for (let i = 0; i < span; i++) {
			const x = edge + i * side;
			const y =
				241 +
				Math.round((i / span) * 16 + Math.sin(i * 0.31) * 1.6) +
				between(-1, 1);
			line(x, y, 0, HEIGHT - y, 0x0b1128);
			if (rand() < 0.6) dot(x, y, 0x454371);
			if (rand() < 0.36) {
				const height = Math.round((1 - i / span) * between(4, 24)) + 3;
				const lean = between(-6, 8);
				line(x, y, lean, -height, 0x090e24);
				if (height > 14 && rand() > 0.52) {
					line(x + lean, y - height, 0, -4, 0x100f2a);
					line(x + lean + 1, y - height, 0, -3, 0x291f41);
				}
			}
		}
	}
	const image = ctx.createImageData(width, height);
	for (let y = 0; y < height; y++) {
		const row = Math.floor((y * HEIGHT) / height) * w;
		for (let x = 0; x < width; x++) {
			const rgb = pixels[row + Math.floor((x * w) / width)];
			const p = (y * width + x) * 4;
			image.data[p] = rgb >> 16;
			image.data[p + 1] = (rgb >> 8) & 255;
			image.data[p + 2] = rgb & 255;
			image.data[p + 3] = 255;
		}
	}
	ctx.imageSmoothingEnabled = false;
	ctx.putImageData(image, 0, 0);
}

// 叠在缓存的背景上即可。时间单位为秒，逐帧只增加少量整数矩形。
export function paintRipples(ctx, w, h, t) {
	ctx.save();
	ctx.fillStyle = "#fffaee";
	for (let i = 0; i < twinkles.length; i++) {
		const [u, row] = twinkles[i];
		const x = Math.round(w * u);
		const y = Math.round((h * row) / HEIGHT);
		const light = Math.max(0, Math.sin(t * (1.2 + i * 0.08) + i * 2.3)) ** 4;
		if (light < 0.08) continue;
		ctx.globalAlpha = light * 0.77;
		ctx.fillRect(x - 1, y, 3, 1);
		ctx.fillRect(x, y - 1, 1, 3);
	}
	for (let i = 0; i < 31; i++) {
		const phase = t * (1.25 + (i % 5) * 0.19) + i * 3.8;
		const light = Math.max(0, Math.sin(phase));
		if (light < 0.08) continue;
		const y = (i * 17) % 55;
		const x =
			moonX(w) + Math.sin(i * 3.3) * (5 + y / 3) + Math.sin(phase * 0.4) * 4;
		ctx.globalAlpha = light * (0.68 - y * 0.006);
		ctx.fillRect(
			Math.round(x),
			Math.round(((SHORE + y) * h) / HEIGHT),
			Math.round(light * 5 + 1),
			1,
		);
	}
	ctx.restore();
}
