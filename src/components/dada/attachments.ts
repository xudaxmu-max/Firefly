export type Attachment = {
	name: string;
	text?: string;
	image?: string;
	aspect?: number;
	workbook?: boolean;
};
export const fileTypes =
	".txt,.csv,.tsv,.md,.log,.json,.xml,.yaml,.yml,.js,.ts,.css,.py,.html,.htm,.pptx,.ppt,.docx,.xlsx,.xls,.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";
const decoder = new TextDecoder();
const limit = 15000;

function check(condition: unknown): asserts condition {
	if (!condition) throw Error("文件内容不完整、已加密或过大，请另存后再试");
}

function officeEntries(bytes: Uint8Array, select: (name: string) => boolean) {
	const view = new DataView(bytes.buffer);
	const u16 = (i: number) => view.getUint16(i, true);
	const u32 = (i: number) => view.getUint32(i, true);
	let offset = bytes.length - 22;
	while (
		offset >= 0 &&
		u32(offset) !== 0x06054b50 &&
		offset > bytes.length - 65600
	)
		offset--;
	check(offset >= 0 && u32(offset) === 0x06054b50);
	const count = u16(offset + 10);
	check(count <= 8192);
	let at = u32(offset + 16);
	const entries = new Map<
		string,
		{ start: number; method: number; length: number; size: number }
	>();
	let inflated = 0;
	for (let i = 0; i < count; i++) {
		check(u32(at) === 0x02014b50);
		const n = u16(at + 28);
		const name = decoder.decode(bytes.subarray(at + 46, at + 46 + n));
		if (select(name)) {
			inflated += u32(at + 24);
			check(inflated <= 48 * 1024 * 1024);
			check(!(u16(at + 8) & 1));
			const local = u32(at + 42);
			check(u32(local) === 0x04034b50);
			const start = local + 30 + u16(local + 26) + u16(local + 28);
			entries.set(name, {
				start,
				length: u32(at + 20),
				size: u32(at + 24),
				method: u16(at + 10),
			});
		}
		at += 46 + n + u16(at + 30) + u16(at + 32);
	}
	return entries;
}

async function readWorkbook(file: File, modern: boolean) {
	const buffer = await file.arrayBuffer();
	if (modern) {
		const entries = officeEntries(new Uint8Array(buffer), () => true);
		check(entries.has("xl/workbook.xml"));
	} else {
		check(new DataView(buffer).getUint32(0, true) === 0xe011cfd0);
	}
	// Only load the spreadsheet parser when an Excel attachment is selected.
	const worker = new Worker(new URL("./sheets.worker.ts", import.meta.url), {
		type: "module",
	});
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await new Promise<string>((resolve, reject) => {
			timer = setTimeout(
				() => reject(Error("表格读取超时，请拆分工作簿后再试")),
				15000,
			);
			worker.onerror = () => reject(Error("表格解析器加载失败，请刷新后再试"));
			worker.onmessage = ({ data }) => {
				if (data.error) reject(Error(data.error));
				else resolve(data.text);
			};
			worker.postMessage({ buffer }, [buffer]);
		});
	} finally {
		clearTimeout(timer);
		worker.terminate();
	}
}

async function readOffice(file: File, slides: boolean): Promise<string> {
	// Read only the text-bearing ZIP entries. Bound output while decompressing.
	const entries = officeEntries(
		new Uint8Array(await file.arrayBuffer()),
		(name) =>
			slides
				? /^ppt\/(slides\/slide\d+\.xml|presentation\.xml|_rels\/presentation\.xml\.rels)$/.test(
						name,
					)
				: name === "word/document.xml",
	);
	let budget = 16 * 1024 * 1024;
	async function parse(name: string) {
		const e = entries.get(name);
		check(
			e &&
				e.start + e.length <= file.size &&
				e.size <= budget &&
				[0, 8].includes(e.method),
		);
		const part = file.slice(e.start, e.start + e.length);
		const stream = e.method
			? part.stream().pipeThrough(new DecompressionStream("deflate-raw"))
			: part.stream();
		const reader = stream.getReader();
		let xml = "";
		const utf8 = new TextDecoder();
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			budget -= value.length;
			if (budget < 0) {
				await reader.cancel();
				throw Error("文稿解压后过大，请拆分后再试");
			}
			xml += utf8.decode(value, { stream: true });
		}
		xml += utf8.decode();
		check(!/<!DOCTYPE|<!ENTITY/i.test(xml));
		const doc = new DOMParser().parseFromString(xml, "application/xml");
		check(!doc.querySelector("parsererror"));
		return doc;
	}
	const nodes = (root: Document | Element, tag: string) =>
		Array.from(root.getElementsByTagNameNS("*", tag));
	const paragraphs = (doc: Document) =>
		nodes(doc, "p")
			.map((p) =>
				nodes(p, "t")
					.map((t) => t.textContent)
					.join(""),
			)
			.filter(Boolean)
			.join("\n");
	if (!slides) return paragraphs(await parse("word/document.xml"));
	const order = await parse("ppt/presentation.xml");
	const rels = await parse("ppt/_rels/presentation.xml.rels");
	const names = new Map(
		nodes(rels, "Relationship").map((r) => [
			r.getAttribute("Id"),
			r.getAttribute("Target"),
		]),
	);
	let text = "";
	const list = nodes(order, "sldId");
	check(list.length <= 400);
	for (const [i, id] of list.entries()) {
		const ref = Array.from(id.attributes).find(
			(a) => a.localName === "id" && a.prefix,
		)?.value;
		const target = names.get(ref || "");
		check(target && /^(?:\/ppt\/)?slides\/slide\d+\.xml$/.test(target));
		const page = await parse(
			target.startsWith("/") ? target.slice(1) : "ppt/" + target,
		);
		if (
			["0", "false", "off"].includes(
				page.documentElement.getAttribute("show") ?? "",
			)
		)
			continue;
		const content = paragraphs(page);
		if (content) text += "第 " + (i + 1) + " 页\n" + content + "\n";
		if (text.length > limit) break;
	}
	return text;
}

// Extract text atoms from a legacy PowerPoint OLE stream, never macros or embedded objects.
function legacySlides(buf: ArrayBuffer): string {
	const bytes = new Uint8Array(buf);
	const view = new DataView(buf);
	const u = (i: number) => view.getUint32(i, true);
	check(u(0) === 0xe011cfd0 && u(4) === 0xe11ab1a1);
	const size = 2 ** view.getUint16(30, true);
	check((size === 512 || size === 4096) && u(44) <= 109);
	const sector = (n: number) => {
		const i = (n + 1) * size;
		check(i + size <= bytes.length);
		return i;
	};
	const fat: number[] = [];
	for (let i = 0; i < u(44); i++) {
		const p = sector(u(76 + i * 4));
		for (let j = 0; j < size; j += 4) fat.push(u(p + j));
	}
	function chain(start: number) {
		let id = start;
		const seen = new Set<number>();
		const blocks = [];
		while (id !== 0xfffffffe) {
			check(!seen.has(id));
			seen.add(id);
			const p = sector(id);
			blocks.push(bytes.subarray(p, p + size));
			id = fat[id];
		}
		const out = new Uint8Array(blocks.length * size);
		blocks.forEach((b, i) => {
			out.set(b, i * size);
		});
		return out;
	}
	const dir = chain(u(48));
	const dv = new DataView(dir.buffer);
	const utf16 = new TextDecoder("utf-16le");
	let content = "";
	for (let at = 0; at + 128 <= dir.length; at += 128) {
		if (utf16.decode(dir.subarray(at, at + 38)) !== "PowerPoint Document")
			continue;
		const length = dv.getUint32(at + 120, true);
		check(length >= 4096);
		const stream = chain(dv.getUint32(at + 116, true)).subarray(0, length);
		const data = new DataView(stream.buffer, 0, stream.length);
		function walk(start: number, end: number, depth: number, slide: boolean) {
			let i = start;
			check(depth < 40);
			while (i + 8 <= end && content.length <= limit) {
				const type = data.getUint16(i + 2, true);
				const count = data.getUint32(i + 4, true);
				const next = i + 8 + count;
				check(next <= end);
				if ((data.getUint16(i, true) & 15) === 15) {
					if (
						![1008, 1016, 1033, 4113].includes(type) &&
						!(type === 4080 && data.getUint16(i, true) >> 4 !== 0)
					)
						walk(
							i + 8,
							next,
							depth + 1,
							slide || type === 1006 || type === 4080,
						);
				} else if (slide && (type === 4000 || type === 4008)) {
					const str = (type === 4000 ? utf16 : new TextDecoder("windows-1252"))
						.decode(stream.subarray(i + 8, next))
						.trim();
					if (str) content += str + "\n";
				}
				i = next;
			}
		}
		check(stream.length === length);
		walk(0, length, 0, false);
		break;
	}
	return content;
}
async function photo(file: File): Promise<Attachment> {
	const image = await createImageBitmap(file);
	try {
		const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(image.width * scale));
		canvas.height = Math.max(1, Math.round(image.height * scale));
		const ctx = canvas.getContext("2d");
		check(ctx);
		ctx.fillStyle = "#fff";
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
		for (const quality of [0.88, 0.72, 0.5]) {
			const url = canvas.toDataURL("image/jpeg", quality);
			if (url.length <= 1500000)
				return {
					name: file.name.slice(-120),
					image: url,
					aspect: image.width / image.height,
				};
		}
		throw Error("图片过大，请裁剪后再试");
	} finally {
		image.close();
	}
}
export async function readAttachment(file: File): Promise<Attachment> {
	const name = file.name.slice(-120);
	const ext = name.split(".").pop()?.toLowerCase() ?? "";
	if (!file.size) throw Error("文件为空");
	if (file.size > 24 * 1024 * 1024) throw Error("单个文件不能超过 24 MB");
	if (
		["jpg", "jpeg", "png", "webp"].includes(ext) ||
		/^image\/(png|jpeg|webp)$/.test(file.type)
	) {
		return photo(file);
	}
	let text = "";
	if (ext === "pptx" || ext === "docx")
		text = await readOffice(file, ext === "pptx");
	else if (ext === "ppt") text = legacySlides(await file.arrayBuffer());
	else if (ext === "xlsx" || ext === "xls") {
		text = await readWorkbook(file, ext === "xlsx");
		if (!text) throw Error("没有可读取的可见单元格");
		return { name, text, workbook: true };
	} else if (
		file.type.startsWith("text/") ||
		fileTypes.split(",").includes("." + ext)
	) {
		if (file.size > limit * 4) throw Error("文本过长，请拆分或摘取关键段落");
		const bytes = await file.arrayBuffer();
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			text = new TextDecoder("gb18030").decode(bytes);
		}
		check(!text.includes("\0"));
	} else
		throw Error("请选择文本、Excel、PPT、PPTX、DOCX、PNG、JPEG 或 WebP 文件");
	if (!text.trim()) throw Error("未提取到文字，请将需要查看的页面作为图片添加");
	if (text.length > limit) throw Error("附件文字超过 15000 字，请拆分后再试");
	return { name, text: text.trim() };
}
