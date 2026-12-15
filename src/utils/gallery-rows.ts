// 输入已按时间倒序排列。每行只放同一天的照片，同一天内均分到足够的行。
type GalleryRow = { day: string; indices: number[] };

export function galleryRows(days: string[], capacity: number): GalleryRow[] {
	const rows: GalleryRow[] = [];
	for (let start = 0; start < days.length; ) {
		const day = days[start];
		let end = start + 1;
		while (end < days.length && days[end] === day) end++;
		const count = Math.ceil((end - start) / Math.max(1, capacity));
		for (let line = 0; line < count; line++) {
			const size = Math.ceil((end - start) / (count - line));
			const indices = Array.from({ length: size }, (_, i) => start + i);
			rows.push({ day, indices });
			start += size;
		}
	}
	return rows;
}
