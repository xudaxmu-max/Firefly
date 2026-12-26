import { read, utils } from "xlsx";

// Read cached values only. Sparse cell addresses preserve gaps without expanding
// large sheet dimensions into a mostly empty rectangle.
self.onmessage = ({
	data,
}: MessageEvent<{ buffer: ArrayBuffer; limit: number }>) => {
	try {
		const book = read(data.buffer, {
			type: "array",
			cellStyles: true,
			cellHTML: false,
			bookVBA: false,
			sheetRows: data.limit + 1,
		});
		let text = "";
		for (const [i, name] of book.SheetNames.entries()) {
			if (book.Workbook?.Sheets?.[i]?.Hidden) continue;
			const sheet = book.Sheets[name];
			if (!sheet) continue;
			if (
				sheet["!fullref"] &&
				utils.decode_range(sheet["!fullref"]).e.r > data.limit
			) {
				throw new RangeError();
			}
			let previous = -1;
			for (const key of Object.keys(sheet)) {
				if (!/^[A-Z]{1,3}\d+$/.test(key)) continue;
				const { r, c } = utils.decode_cell(key);
				if (sheet["!rows"]?.[r]?.hidden || sheet["!cols"]?.[c]?.hidden)
					continue;
				const cell = sheet[key];
				if (cell.t === "z") continue;
				const value = String(
					cell.w ?? cell.v ?? (cell.f ? `=${cell.f}` : ""),
				).trim();
				if (!value) continue;
				if (previous < 0) text += `【工作表 ${name}】\n`;
				else text += previous === r ? "\t" : "\n";
				text += `${key}=${value.replace(/[\n\r\t]+/g, " ")}`;
				previous = r;
				if (text.length > data.limit) throw new RangeError();
			}
			if (previous >= 0) text += "\n";
		}
		self.postMessage({ text: text.trim() });
	} catch (error) {
		self.postMessage({
			error:
				error instanceof RangeError
					? "工作簿过大，请只保留需要分析的行列或分表上传"
					: "无法读取工作簿，请解除加密或另存为 XLSX 后再试",
		});
	}
};
