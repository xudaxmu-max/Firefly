export type VisitorStats = {
	total: number;
	devices: {
		day: string;
		device: "desktop" | "mobile" | "tablet" | "other";
		visits: number;
	}[];
	places: {
		city: string;
		country: string;
		lat: number;
		lon: number;
		visits: number;
	}[];
	today: string;
	daily: { day: string; visits: number }[];
};

async function recordView() {
	const widgets = document.querySelectorAll("signal-map, particle-chart");
	const readOnly =
		navigator.doNotTrack === "1" ||
		("globalPrivacyControl" in navigator &&
			navigator.globalPrivacyControl === true);
	if (readOnly && !widgets.length) return;

	let stats: VisitorStats | null = null;
	try {
		const response = await fetch("/api/visits/", {
			method: readOnly ? "GET" : "POST",
			headers: readOnly ? {} : { "X-Signal-Visit": "1" },
			credentials: "omit",
			referrerPolicy: "no-referrer",
			cache: "no-store",
			signal: AbortSignal.timeout(8000),
		});
		if (
			response.ok &&
			response.headers.get("content-type")?.includes("application/json")
		) {
			const result: VisitorStats = await response.json();
			if (
				Number.isSafeInteger(result?.total) &&
				Array.isArray(result.places) &&
				Array.isArray(result.daily)
			)
				stats = result;
		}
	} catch {
		// 静态托管或离线时，不把不可用的统计显示成零访问。
	}
	for (const widget of widgets) {
		if (!widget.isConnected) continue;
		// 在 Swup 首次引入组件脚本之前，数据可能已到达。
		Object.assign(widget, { stats });
		widget.dispatchEvent(new CustomEvent("visitor-stats", { detail: stats }));
	}
}

void recordView();
document.addEventListener("swup:content:replace", recordView);
