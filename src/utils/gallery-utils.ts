import fs from "node:fs";
import path from "node:path";
import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import { galleryConfig, siteConfig } from "@/config";
import type { GalleryAlbum } from "@/types/config";
import { url } from "@/utils/url-utils";

dayjs.extend(utc);
dayjs.extend(timezone);

function withBase(assetPath: string): string {
	if (!assetPath) return "";
	if (/^(https?:)?\/\//i.test(assetPath) || /^(data|blob):/i.test(assetPath)) {
		return assetPath;
	}
	const normalizedPath = assetPath.startsWith("/")
		? assetPath
		: `/${assetPath}`;
	const base = import.meta.env.BASE_URL || "/";
	if (base !== "/" && normalizedPath.startsWith(base)) {
		return normalizedPath;
	}
	return url(normalizedPath);
}

/**
 * 扫描相册目录中的所有图片文件
 */
export function scanAlbumPhotos(albumId: string): string[] {
	const dir = path.join(process.cwd(), "public", "gallery", albumId);
	if (!fs.existsSync(dir)) return [];
	const files = fs
		.readdirSync(dir)
		.filter((f) => /\.(jpe?g|png|webp|avif|gif)$/i.test(f))
		.sort();
	// 将 cover.* 排到第一位
	const coverIdx = files.findIndex((f) => /^cover\./i.test(f));
	if (coverIdx > 0) {
		const [coverFile] = files.splice(coverIdx, 1);
		files.unshift(coverFile);
	}
	const localPhotos = files.map((f) => withBase(`/gallery/${albumId}/${f}`));

	// 读取 urls.txt 中的远程图片 URL
	const urlsFile = path.join(dir, "urls.txt");
	let remotePhotos: string[] = [];
	if (fs.existsSync(urlsFile)) {
		remotePhotos = fs
			.readFileSync(urlsFile, "utf-8")
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line && !line.startsWith("#"));
	}

	return [...localPhotos, ...remotePhotos];
}

/**
 * 获取相册封面图
 * 优先级：手动指定 > cover.* 文件 > 第一张图片
 */
export function getAlbumCover(album: GalleryAlbum, photos: string[]): string {
	if (album.cover) return withBase(album.cover);
	const coverFile = photos.find((p) => /\/cover\./i.test(p));
	return coverFile || photos[0] || "";
}

const zone = siteConfig.timezone || dayjs.tz.guess();

function photoDate(value?: string) {
	if (
		!value ||
		!/^\d{4}-\d{2}-\d{2}(?:[T ](?:[01]\d|2[0-3]):\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(
			value,
		)
	)
		return;
	// 避免日期解析器将 2 月 30 日等无效输入自动滚进下个月。
	const day = value.slice(0, 10);
	if (
		!Number.isFinite(Date.parse(value)) ||
		new Date(day).toISOString().slice(0, 10) !== day
	)
		return;
	const date = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value)
		? dayjs(value).tz(zone)
		: dayjs.tz(value, zone);
	return { day: date.format("YYYY-MM-DD"), time: date.valueOf() };
}

// 支持 YYYY-MM-DD、YYYY-MM-DD_HH-mm-ss 和 ISO 时间前缀。
function filenameDate(file: string) {
	const match = file.match(
		/^(\d{4}-\d{2}-\d{2})(?!\d)(?:[T_ -](\d{2})[:-]?(\d{2})(?:[:-]?(\d{2}(?:\.\d+)?))?(Z|[+-]\d{2}:?\d{2})?(?!\d))?/,
	);
	if (!match) return;
	const [, day, hour, minute, second = "00", offset = ""] = match;
	return photoDate(hour ? `${day}T${hour}:${minute}:${second}${offset}` : day);
}

/** 显式日期优先，未标日期的照片保留原顺序排在最后。 */
export function getDatedPhotos(
	album: GalleryAlbum,
	photos: string[],
): { src: string; day: string; time: number }[] {
	const dates = album.photoDates ?? {};
	const fallback = photoDate(album.date) ?? { day: "", time: 0 };
	return photos
		.map((src) => {
			const pathname = src.split(/[?#]/, 1)[0];
			const file = path.basename(pathname);
			const date =
				photoDate(dates[src] ?? dates[pathname] ?? dates[file]) ??
				filenameDate(file.replace(/%20/g, " ").replace(/%3A/gi, ":")) ??
				fallback;
			return { src, ...date };
		})
		.sort((a, b) => b.day.localeCompare(a.day) || b.time - a.time);
}

type AlbumPhotos = { album: GalleryAlbum; photos: string[] };

// 首页和相册索引共享公开范围，受保护的相册仅由单独的相册页读取。
export function getPublicAlbums(): AlbumPhotos[] {
	if (!siteConfig.pages.gallery) return [];
	return galleryConfig.albums
		.filter((album) => !album.password)
		.map((album) => ({ album, photos: scanAlbumPhotos(album.id) }));
}

export function getGalleryPhotos(
	albums: AlbumPhotos[],
): { src: string; day: string; time: number; alt: string }[] {
	return albums
		.flatMap(({ album, photos }) =>
			getDatedPhotos(album, photos).map((photo) => ({
				...photo,
				alt: [album.name, photo.day].filter(Boolean).join(" · "),
			})),
		)
		.sort((a, b) => b.day.localeCompare(a.day) || b.time - a.time);
}
