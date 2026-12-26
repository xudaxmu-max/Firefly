import type { GalleryConfig } from "@/types/galleryConfig";

export const galleryConfig: GalleryConfig = {
	host: {
		origin: "https://tu.87651818.xyz",
		directory: "pic/blog",
		limit: 120,
		exclude: ["pic/blog/1785867728995_9f879ffd4de964bf7bf9c53d0c1b3bd6.jpg"],
	},
	albums: [
		{
			id: "winter-snapshots",
			name: "冬日随拍",
			description: "圣诞灯、雨夜，还有冬天的几个日常片段。",
			tags: ["日常", "冬日"],
		},
		{
			id: "daily-snapshots",
			name: "日常随拍",
			description: "校园的云、路过的楼，还有一顿饭。",
			date: "2026-12-18",
			tags: ["校园", "日常"],
		},
		{
			id: "blog-art",
			name: "博客画廊",
			description: "曾在首页轮播的两幅油画。",
			date: "2026-11-20",
			tags: ["油画", "博客"],
		},
		{
			id: "workbench",
			name: "电子工作台",
			description: "来自 PCB 焊接笔记和原型机部件清单的配图。",
			tags: ["PCB", "原型机"],
		},
	],
	columnWidth: 240,
};
