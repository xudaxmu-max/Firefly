"use strict";
(() => {
	const root = document.documentElement;
	const themeMedia = matchMedia("(prefers-color-scheme: dark)");
	const syncTheme = () => {
		let stored;
		try { stored = localStorage.getItem("theme"); } catch {}
		root.dataset.theme = stored === "dark" || (stored !== "light" && themeMedia.matches) ? "dark" : "light";
	};
	syncTheme();
	themeMedia.addEventListener("change", syncTheme);
	window.addEventListener("pageshow", syncTheme);
	window.addEventListener("storage", (event) => {
		if (event.key === "theme" || event.key === null) syncTheme();
	});

	const brand = document.querySelector(".journal-nav .brand").textContent.trim();
	const host = document.querySelector("main[data-date]");
	const rail = document.querySelector(".date-window");
	const links = Array.from(rail.querySelectorAll("a[data-date]"));
	const dates = links.map((link) => link.dataset.date);
	const previous = document.getElementById("previous-day");
	const next = document.getElementById("next-day");
	const dateLabel = document.querySelector("#journal-date time");
	const year = document.querySelector(".rail-year time");
	const count = document.getElementById("entry-count");
	const menu = document.getElementById("journal-menu");
	const reduced = matchMedia("(prefers-reduced-motion: reduce)");
	let current = dates.indexOf(host.dataset.date);

	const center = () => {
		const active = links[current];
		if (!active) return;
		const linkRect = active.getBoundingClientRect();
		const railRect = rail.getBoundingClientRect();
		if (matchMedia("(max-width: 820px)").matches) {
			rail.scrollLeft += linkRect.left - railRect.left - (rail.clientWidth - active.offsetWidth) / 2;
		} else {
			rail.scrollTop += linkRect.top - railRect.top - (rail.clientHeight - active.offsetHeight) / 2;
		}
	};

	const select = (index, push = false) => {
		if (index < 0 || index >= dates.length) return;
		const changed = current !== index;
		const date = dates[index];
		current = index;
		host.dataset.date = date;
		if (changed) document.dispatchEvent(new Event("worklog:date-change"));
		links.forEach((link, i) => {
			link.tabIndex = i === current ? 0 : -1;
			if (i === current) link.setAttribute("aria-current", "date");
			else link.removeAttribute("aria-current");
		});
		dateLabel.dateTime = date;
		dateLabel.textContent = date;
		year.dateTime = date.slice(0, 4);
		year.textContent = date.slice(0, 4);
		previous.disabled = index === 0;
		next.disabled = index === dates.length - 1;
		count.textContent = `${index + 1} / ${dates.length} 篇记录`;
		document.title = `${date} 工作日志 · ${brand}`;
		center();
		if (push && changed) history.pushState({ date }, "", links[index].href);
		if (changed) window.scrollTo({ top: 0, behavior: "instant" });
		if (changed && !reduced.matches) document.querySelector(".journal-page").animate(
			[{ opacity: 0.45 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
	};
	rail.addEventListener("click", (event) => {
		const link = event.target.closest("a[data-date]");
		if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		select(dates.indexOf(link.dataset.date), true);
	});
	previous.addEventListener("click", () => select(current - 1, true));
	next.addEventListener("click", () => select(current + 1, true));
	rail.addEventListener("keydown", (event) => {
		const offsets = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };
		let index = current;
		if (event.key in offsets) index += offsets[event.key];
		else if (event.key === "Home") index = 0;
		else if (event.key === "End") index = dates.length - 1;
		else return;
		event.preventDefault();
		select(index, true);
		links[current]?.focus({ preventScroll: true });
	});
	window.addEventListener("popstate", () => {
		const date = location.pathname.match(/\d{4}-\d{2}-\d{2}/)?.[0] || dates.at(-1);
		select(dates.indexOf(date));
	});
	new ResizeObserver(center).observe(rail);
	select(current);
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && menu.open) {
			menu.open = false;
			menu.querySelector("summary").focus();
		}
	});
	document.addEventListener("click", (event) => {
		if (!menu.contains(event.target)) menu.open = false;
	});
})();
