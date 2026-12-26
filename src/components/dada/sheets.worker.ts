import { read, utils } from "xlsx";

// Preserve original row/column identities but send each column label only once.
// Never expand !ref: formatting alone can extend a sheet to row 1,048,576.
const maxText = 1500000;
const tooLarge = new Error("工作表提取后超过 150 万字符，请分表上传");
self.onmessage = ({ data }: MessageEvent<{ buffer: ArrayBuffer }>) => {
	try {
		const book = read(data.buffer, {
			type: "array",
			cellStyles: true,
			cellHTML: false,
			bookVBA: false,
		});
		const lines: string[] = [];
		let size = 0;
		function append(line: string) {
			size += line.length + 1;
			if (size > maxText) throw tooLarge;
			lines.push(line);
		}
		for (const [i, name] of book.SheetNames.entries()) {
			if (book.Workbook?.Sheets?.[i]?.Hidden) continue;
			const sheet = book.Sheets[name];
			if (!sheet) continue;
			const rows = new Map<number, Map<number, string>>();
			const columns = new Set<number>();
			let valuesSize = 0;
			for (const key of Object.keys(sheet)) {
				if (!/^[A-Z]{1,3}\d+$/.test(key)) continue;
				const { r, c } = utils.decode_cell(key);
				if (sheet["!rows"]?.[r]?.hidden || sheet["!cols"]?.[c]?.hidden)
					continue;
				const cell = sheet[key];
				const value = String(cell.w ?? cell.v ?? (cell.f ? `=${cell.f}` : ""))
					.replace(/[\n\r\t]+/g, " ")
					.trim();
				if (!value) continue;
				valuesSize += value.length + 1;
				if (size + valuesSize > maxText) throw tooLarge;
				const row = rows.get(r) ?? new Map<number, string>();
				row.set(c, value);
				rows.set(r, row);
				columns.add(c);
			}
			if (!rows.size) continue;
			const cols = [...columns].sort((a, b) => a - b);
			// For very sparse grids, explicit field names are smaller than empty columns.
			const sparse = cols.length * rows.size > valuesSize * 2;
			append(`【工作表 ${JSON.stringify(name)}】`);
			append(
				sparse
					? "行号\t列=值"
					: `行号\t${cols.map((c) => utils.encode_col(c)).join("\t")}`,
			);
			for (const r of [...rows.keys()].sort((a, b) => a - b)) {
				const row = rows.get(r);
				if (!row) continue;
				const fields = sparse
					? Array.from(row, ([c, v]) => `${utils.encode_col(c)}=${v}`)
					: cols.map((c) => row.get(c) ?? "");
				append(`${r + 1}\t${fields.join("\t").trimEnd()}`);
			}
		}
		self.postMessage({ text: lines.join("\n") });
	} catch (error) {
		self.postMessage({
			error:
				error === tooLarge
					? tooLarge.message
					: "无法读取工作簿，请解除加密或另存为 XLSX 后再试",
		});
	}
};
