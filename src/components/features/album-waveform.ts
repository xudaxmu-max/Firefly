const ticks = [
	2, 4, 6, 3, 5, 9, 12, 8, 5, 7, 4, 2, 4, 6, 9, 6, 10, 14, 9, 5, 8, 6, 3, 5, 8,
	4, 2, 4, 7, 11, 8, 5, 9, 13, 10, 6, 4, 7, 5, 3, 5, 9, 12, 8, 10, 6, 4, 2, 4,
	6, 5, 8, 12, 9, 5, 7, 10, 7, 4, 2, 4, 6, 4, 2,
];

function wavePath(heights: number[]) {
	return heights.map((h, i) => `M${i * 4 + 2} ${12 - h / 2}v${h}`).join("");
}

export const idleWave: string = wavePath(ticks);
export const waveWidth: number = ticks.length * 4;

// 低频居中，向两侧逐步展开至高频。每个频带取峰值，鼓点快速抬升、缓慢回落。
export function animateWave(
	path: SVGPathElement,
	analyser: AnalyserNode,
): () => void {
	const bins = new Uint8Array(analyser.frequencyBinCount);
	const hz = analyser.context.sampleRate / analyser.fftSize;
	const half = ticks.length / 2;
	const edges = Array.from({ length: half + 1 }, (_, i) =>
		Math.min(bins.length, Math.round((42 * 270 ** (i / half)) / hz)),
	);
	const heights = [...ticks];
	let frame = 0;
	let previous = 0;
	const draw = (now: number) => {
		frame = requestAnimationFrame(draw);
		if (now - previous < 1000 / 30) return;
		previous = now;
		analyser.getByteFrequencyData(bins);
		for (let i = 0; i < half; i++) {
			let peak = bins[edges[i]] ?? 0;
			for (let j = edges[i] + 1; j < edges[i + 1]; j++) {
				peak = Math.max(peak, bins[j]);
			}
			const level = Math.min(1, Math.max(0, (peak - 18) / 190));
			const target = 2 + 18 * level ** 1.25;
			const last = heights[half + i];
			const height = last + (target - last) * (target > last ? 0.85 : 0.34);
			heights[half + i] = heights[half - 1 - i] = Math.round(height * 4) / 4;
		}
		const d = wavePath(heights);
		if (path.getAttribute("d") !== d) path.setAttribute("d", d);
	};
	frame = requestAnimationFrame(draw);
	return () => {
		cancelAnimationFrame(frame);
		path.setAttribute("d", idleWave);
	};
}
