// A prompt chooses a shape, never an unbounded pixel budget. The composer and
// the Worker both use these presets, including when retrying an earlier turn.
const square = [1, 1, 1024, 1024] as const;
const wide = [16, 9, 1536, 864] as const;
const formats = [
	square,
	wide,
	[4, 3, 1280, 960],
	[3, 2, 1536, 1024],
	[5, 4, 1280, 1024],
	[16, 10, 1280, 800],
	[2, 1, 1536, 768],
	[21, 9, 1792, 768],
	[3, 1, 1920, 640],
] as const;

export interface ImageSize {
	ratio: string;
	size: string;
}

function formatOf(
	format: (typeof formats)[number],
	portrait = false,
): ImageSize {
	const [a, b, w, h] = format;
	return {
		ratio: portrait ? `${b}:${a}` : `${a}:${b}`,
		size: portrait ? `${h}x${w}` : `${w}x${h}`,
	};
}

function numberOf(value: string): number {
	if (/^\d+$/.test(value)) return Number(value);
	const digit = (n: string) => "〇一二三四五六七八九".indexOf(n);
	const [tens, units] = value.split("十");
	if (units === undefined) return digit(tens);
	return (tens ? digit(tens) : 1) * 10 + (units ? digit(units) : 0);
}

export function resolveImageSize(
	prompt: string,
	referenceAspect?: number,
): ImageSize {
	// Ignore sample sizes, timestamps and ratios in appended document text.
	const text = prompt
		.slice(0, 4000)
		.split("\n\n【附件 ", 1)[0]
		.normalize("NFKC");
	const pattern =
		/(?<!\d)(?<!\d[.:])(\d{1,5}|[一二三四五六七八九十]{1,3})\s*([:∶比×x])\s*(\d{1,5}|[一二三四五六七八九十]{1,3})(?!\d|[.:]\d)/gi;
	let chosen: ImageSize | undefined;
	for (const match of text.matchAll(pattern)) {
		const [, left, separator, right] = match;
		if (
			separator === ":" &&
			(/^0/.test(right) ||
				/(?:上午|下午|晚上|时间|时钟|凌晨)\s*$/.test(
					text.slice(0, match.index),
				))
		)
			continue;
		const x = numberOf(left);
		const y = numberOf(right);
		if (x <= 0 || y <= 0) continue;
		const preset = formats.find(
			([a, b]) => Math.max(x, y) * b === Math.min(x, y) * a,
		);
		if (preset) chosen = formatOf(preset, x < y);
	}
	if (chosen) return chosen;
	if (/正方形|方图|方形构图/.test(text)) return formatOf(square);
	if (/竖[屏版图幅]|竖向构图|手机壁纸/.test(text)) return formatOf(wide, true);
	if (/横[屏版图幅]|横向构图|宽屏|电脑壁纸/.test(text)) return formatOf(wide);
	// Use the closest bounded preset for edits unless the user specified a shape.
	if (
		typeof referenceAspect === "number" &&
		Number.isFinite(referenceAspect) &&
		referenceAspect > 0
	) {
		const target = Math.max(referenceAspect, 1 / referenceAspect);
		const distance = ([a, b]: (typeof formats)[number]) =>
			Math.abs(Math.log(a / b / target));
		const nearest = formats.reduce((a, b) =>
			distance(a) <= distance(b) ? a : b,
		);
		return formatOf(nearest, referenceAspect < 1);
	}
	return formatOf(square);
}
