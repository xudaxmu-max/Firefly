type GalleryFile = {
	name?: string;
	metadata?: { TimeStamp?: number | string; FileType?: string };
};

// 接口返回的是原始文件名。拒绝空段、路径穿越和二次解码可能产生的分隔符。
function validPath(path: string): boolean {
	return (
		!/[\\\p{Cc}\p{Cs}]|%(?:25|2e|2f|5c)/iu.test(path) &&
		path.split("/").every((part) => !/^\.{0,2}$/.test(part.trim()))
	);
}

export async function fetchGalleryPhotos(
	host: {
		origin: string;
		directory: string;
		limit: number;
		exclude?: string[];
	},
	signal: AbortSignal,
): Promise<{ src: string; time: number }[]> {
	const { origin, limit } = host;
	const directory = host.directory.replace(/^\/+|\/+$/g, "");
	if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(origin) || !validPath(directory))
		throw new Error("图库地址或目录无效");
	if (!Number.isSafeInteger(limit) || limit <= 0) return [];

	const endpoint = new URL("/api/public/list", origin);
	const photos = new Map<string, number>();
	let start = 0;
	while (start < limit) {
		const count = Math.min(100, limit - start);
		endpoint.search = new URLSearchParams({
			dir: directory,
			recursive: "true",
			type: "image",
			start: String(start),
			count: String(count),
		}).toString();
		const response = await fetch(endpoint.href, {
			signal,
			credentials: "omit",
			redirect: "error",
			referrerPolicy: "no-referrer",
			cache: "no-store",
		});
		if (!response.ok) throw new Error(`图库请求失败 (${response.status})`);
		const page: { files: GalleryFile[]; totalCount: number } =
			await response.json();
		if (
			!Array.isArray(page?.files) ||
			!Number.isSafeInteger(page.totalCount) ||
			page.totalCount < 0
		)
			throw new Error("图库列表格式无效");
		if (!page.files.length) break;
		for (const file of page.files.slice(0, count)) {
			const name = file?.name;
			const mime = file?.metadata?.FileType;
			if (
				typeof name !== "string" ||
				!name.startsWith(`${directory}/`) ||
				host.exclude?.includes(name) ||
				!validPath(name) ||
				!/\.(?:jpe?g|png|webp|avif|gif)$/i.test(name) ||
				(mime !== undefined &&
					(typeof mime !== "string" ||
						!/^image\/(?:jpe?g|png|webp|avif|gif)$/i.test(mime)))
			)
				continue;
			const path = name.split("/").map(encodeURIComponent).join("/");
			const src = `${endpoint.origin}/file/${path}`;
			const stamp = file.metadata?.TimeStamp;
			const time = typeof stamp === "string" ? Number(stamp) : stamp;
			const valid =
				typeof time === "number" && Number.isFinite(new Date(time).getTime());
			photos.set(src, Math.max(photos.get(src) ?? 0, valid ? time : 0));
		}
		// 分页游标按服务端返回的原始数量推进，避免短页漏图或无效条目导致重复请求。
		start += page.files.length;
		if (start >= page.totalCount) break;
	}
	return Array.from(photos, ([src, time]) => ({ src, time })).sort(
		(a, b) => b.time - a.time,
	);
}
