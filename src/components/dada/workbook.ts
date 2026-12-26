// Split only at row boundaries. Repeat the sheet and its first row so a
// selection remains readable even if the first row contains column headings.
export function splitWorkbook(text: string, limit: number): string[] {
	if (text.length <= limit) return [text];
	const pages: string[] = [];
	const budget = limit - 48;
	let page = "";
	for (const sheet of text.split(/\n(?=【工作表 )/)) {
		const [title, columns, first, ...rows] = sheet.split("\n");
		const header = [title, columns, first].join("\n");
		if (header.length > budget) throw Error("表头过长，请减少列数后再上传。");
		if (page && page.length + 1 + header.length > budget) {
			pages.push(page);
			page = "";
		}
		page += (page ? "\n" : "") + header;
		for (const row of rows) {
			if (page.length + 1 + row.length > budget) {
				if (header.length + 1 + row.length > budget)
					throw Error("一行数据超过发送上限，请减少列数后再上传。");
				pages.push(page);
				page = header;
			}
			page += "\n" + row;
		}
	}
	if (page) pages.push(page);
	return pages.map(
		(p, i) =>
			p +
			"\n【仅发送第 " +
			(i + 1) +
			" / " +
			pages.length +
			" 部分，保留各表首行】",
	);
}
