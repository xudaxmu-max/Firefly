import type { SearchResult } from "@/global";
import { getPostUrlBySlug, url } from "@/utils/url-utils";

type PostMeta = {
	id: string;
	title: string;
	category: string;
	description: string;
};

let metadata: Promise<PostMeta[]> | undefined;
let pagefind: Promise<Window["pagefind"]> | undefined;

async function loadMetadata(): Promise<PostMeta[]> {
	const response = await fetch(url("/api/allPostMeta.json"));
	if (!response.ok) throw new Error("Article index unavailable");
	return response.json();
}

async function loadPagefind(): Promise<Window["pagefind"]> {
	const script = url("/pagefind/pagefind.js");
	const index = await import(/* @vite-ignore */ script);
	await index.options({ excerptLength: 20 });
	return index;
}

function normalize(value: string): string {
	return value.normalize("NFKC").trim().toLowerCase();
}

// 日历接口已按发布时间排序，匹配程度相同时保留新文章在前。
async function searchMetadata(query: string): Promise<SearchResult[]> {
	metadata ??= loadMetadata().catch((error) => {
		metadata = undefined;
		throw error;
	});
	const posts = await metadata;
	const words = query.split(/\s+/);
	return posts
		.map((post) => {
			const title = normalize(post.title);
			const fields = normalize(`${title} ${post.category} ${post.description}`);
			let score = 0;
			if (title === query) score = 5;
			else if (title.startsWith(query)) score = 4;
			else if (title.includes(query)) score = 3;
			else if (words.every((word) => title.includes(word))) score = 2;
			else if (words.every((word) => fields.includes(word))) score = 1;
			return { post, score };
		})
		.filter(({ score }) => score > 0)
		.sort((a, b) => b.score - a.score)
		.map(({ post }) => ({
			url: getPostUrlBySlug(post.id),
			meta: { title: post.title },
			excerpt: post.description,
		}));
}

async function searchBody(
	query: string,
	limit?: number,
): Promise<SearchResult[]> {
	pagefind ??= loadPagefind().catch((error) => {
		pagefind = undefined;
		throw error;
	});
	const index = await pagefind;
	const { results } = await index.search(query);
	const matches = await Promise.all(
		results.slice(0, limit).map((item) => item.data()),
	);
	return matches.map((item) => ({
		url: item.url,
		meta: item.meta,
		excerpt: item.excerpt.replace(/<\/?mark>/g, ""),
	}));
}

// 开发时和全文索引不可用时，仍可使用真实标题、分类及摘要。
async function searchPosts(
	query: string,
	limit?: number,
): Promise<SearchResult[]> {
	const sources = [searchMetadata(query)];
	if (import.meta.env.PROD) sources.push(searchBody(query, limit));
	const matches = new Map<string, SearchResult>();
	const responses = await Promise.allSettled(sources);
	if (responses.every((response) => response.status === "rejected")) {
		throw new Error("Search unavailable");
	}
	for (const response of responses) {
		if (response.status !== "fulfilled") continue;
		for (const result of response.value) {
			const path = new URL(result.url, location.origin).pathname.replace(
				/\/$/,
				"",
			);
			if (!matches.has(path)) matches.set(path, result);
		}
	}
	return Array.from(matches.values()).slice(0, limit);
}

// 两个搜索框分别防抖。清空输入或卸载组件时，之前的响应不能重新打开结果。
export function createPostSearch(
	show: (results: SearchResult[] | null) => void,
	limit?: number,
): (input: string) => void {
	let request = 0;
	let timer: number | undefined;
	return (input) => {
		const query = normalize(input);
		const current = ++request;
		window.clearTimeout(timer);
		if (!query) return;
		timer = window.setTimeout(async () => {
			const results = await searchPosts(query, limit).catch(() => null);
			if (current === request) show(results);
		}, 150);
	};
}
