import { animateWave } from "./album-waveform";

type MusicState = ReturnType<NonNullable<Window["__fireflyMusic"]>["getState"]>;

// 给每首歌至多一个位置。歌单不足七首时，其余位置仅保留装饰性唱片内套。
function visibleTracks({ playlist, currentIndex }: MusicState) {
	return Array.from({ length: 7 }, (_, i) => {
		const offset = i - 3;
		const valid =
			offset >= -Math.floor((playlist.length - 1) / 2) &&
			offset <= Math.floor(playlist.length / 2);
		const index = valid
			? (currentIndex + offset + playlist.length) % playlist.length
			: -1;
		return { offset, index, track: playlist[index] };
	});
}

function arrange(cards: HTMLButtonElement[], state: MusicState) {
	const targets = visibleTracks(state);
	const focused = cards.some((card) => card === document.activeElement);
	// 重用相邻封面的节点，切歌时让同一张封面自然滑到新位置。
	const spare = cards.filter(
		(card) =>
			!targets.some(
				({ index }) => index >= 0 && String(index) === card.dataset.index,
			),
	);
	for (const { index, track, offset } of targets) {
		const card =
			cards.find(
				(item) => index >= 0 && item.dataset.index === String(index),
			) ?? spare.shift();
		if (!card) continue;
		card.dataset.offset = String(offset);
		card.dataset.index = String(index);
		card.disabled = !track;
		card.tabIndex = offset === 0 && track ? 0 : -1;
		card.setAttribute("aria-hidden", String(!track));
		if (track) {
			const label = [track.name, track.artist].filter(Boolean).join(" · ");
			card.setAttribute(
				"aria-label",
				`${offset === 0 && state.isPlaying ? "暂停" : "播放"}${label}`,
			);
			card.title = label;
		} else {
			card.removeAttribute("aria-label");
			card.removeAttribute("title");
		}
		const image = card.querySelector("img");
		if (!image || image.getAttribute("src") === (track?.pic || null)) continue;
		image.classList.remove("ready");
		if (track?.pic) image.src = track.pic;
		else image.removeAttribute("src");
	}
	if (focused)
		cards.find((card) => card.tabIndex === 0)?.focus({ preventScroll: true });
}

export class AlbumRail extends HTMLElement {
	private cleanup?: () => void;

	connectedCallback(): void {
		const manager = window.__fireflyMusic;
		const fan = this.querySelector<HTMLElement>(".fan");
		const title = this.querySelector("strong");
		const artist = this.querySelector<HTMLElement>(".caption span");
		const play = this.querySelector<HTMLButtonElement>(".play");
		const previous = this.querySelector<HTMLButtonElement>(".previous");
		const next = this.querySelector<HTMLButtonElement>(".next");
		const scrubber = this.querySelector<HTMLElement>(".scrubber");
		const seek = scrubber?.querySelector("input");
		const preview = scrubber?.querySelector<HTMLElement>(".preview");
		const [elapsed, duration] = this.querySelectorAll(".seek > span");
		if (!fan || !title || !artist || !play || !previous || !next) return;
		if (!scrubber || !seek || !preview) return;
		if (!manager) {
			title.textContent = "音乐播放器暂不可用";
			return;
		}

		const controller = new AbortController();
		const { signal } = controller;
		const cards = Array.from(fan.querySelectorAll("button"));
		const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
		const wave = scrubber.querySelector<SVGPathElement>("#album-rail-ticks");
		let stopWave: (() => void) | undefined;
		const syncWave = () => {
			const analyser = manager.getAnalyser();
			if (
				wave &&
				analyser &&
				!reducedMotion.matches &&
				!document.hidden &&
				this.hasAttribute("data-visible") &&
				this.hasAttribute("data-playing")
			) {
				stopWave ??= animateWave(wave, analyser);
			} else {
				stopWave?.();
				stopWave = undefined;
			}
		};
		window.addEventListener("fm:spectrum", syncWave, { signal });
		document.addEventListener("visibilitychange", syncWave, { signal });
		reducedMotion.addEventListener("change", syncWave, { signal });
		const visibility = new IntersectionObserver(([entry]) => {
			this.toggleAttribute("data-visible", entry.isIntersecting);
			syncWave();
		});
		visibility.observe(this);
		const previewTime = (time: number) => {
			const length = Number(seek.max);
			if (!length) return;
			const seconds = Math.max(
				0,
				Math.min(Math.floor(length), Math.round(time)),
			);
			const label = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
			if (preview.textContent !== label) preview.textContent = label;
			preview.style.left = `${(seconds / length) * 100}%`;
		};
		const pointerPreview = (event: PointerEvent) => {
			if (seek.disabled || !event.isPrimary || event.buttons) return;
			const rect = scrubber.getBoundingClientRect();
			if (rect.width)
				previewTime(
					((event.clientX - rect.left) / rect.width) * Number(seek.max),
				);
		};
		seek.addEventListener("pointerenter", pointerPreview, { signal });
		seek.addEventListener("pointermove", pointerPreview, { signal });
		const previewCurrent = () => previewTime(seek.valueAsNumber);
		seek.addEventListener("focus", previewCurrent, { signal });
		seek.addEventListener("pointerdown", previewCurrent, { signal });
		const syncTime = () => {
			const state = manager.getState();
			const length = Number.isFinite(state.duration) ? state.duration : 0;
			seek.disabled = length <= 0;
			if (Number(seek.max) !== length) preview.textContent = "";
			seek.max = String(length);
			seek.value = String(state.currentTime);
			scrubber.style.setProperty(
				"--fill",
				`${length ? (state.currentTime / length) * 100 : 0}%`,
			);
			if (seek.matches(":focus-visible:not(:hover)")) previewCurrent();
			seek.setAttribute(
				"aria-valuetext",
				`${state.currentTimeStr} / ${state.durationStr}`,
			);
			elapsed.textContent = state.currentTimeStr;
			duration.textContent = state.durationStr;
		};

		const sync = () => {
			const state = manager.getState();
			if (!state.initialized) return;
			arrange(cards, state);
			const name = state.track?.name || "暂无可播放曲目";
			const subtitle = state.error || state.track?.artist || "";
			if (title.textContent !== name) title.title = title.textContent = name;
			if (artist.textContent !== subtitle)
				artist.title = artist.textContent = subtitle;
			play.disabled = !state.track;
			previous.disabled = next.disabled = state.playlist.length < 2;
			this.toggleAttribute("data-playing", state.isPlaying);
			syncWave();
			play.setAttribute("aria-label", state.isPlaying ? "暂停" : "播放");
			syncTime();
		};

		let drag: { id: number; x: number; y: number } | undefined;
		let moved = false;
		for (const card of cards) {
			const image = card.querySelector("img");
			if (image) {
				const loaded = () =>
					image.classList.toggle("ready", image.naturalWidth > 0);
				image.addEventListener("load", loaded, { signal });
				image.addEventListener("error", loaded, { signal });
				if (image.complete) loaded();
			}
			card.addEventListener(
				"click",
				(event) => {
					if (moved && event.detail) return;
					if (card.dataset.offset === "0") manager.togglePlay();
					else manager.playTrackByIndex(Number(card.dataset.index));
				},
				{ signal },
			);
		}
		fan.addEventListener(
			"pointerdown",
			(event) => {
				if (!event.isPrimary || event.button !== 0) return;
				moved = false;
				drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
				if (event.target instanceof Element)
					event.target.setPointerCapture(event.pointerId);
			},
			{ signal },
		);
		fan.addEventListener(
			"pointermove",
			(event) => {
				if (event.pointerId !== drag?.id) return;
				const dx = event.clientX - drag.x;
				if (Math.abs(dx) < 6) return;
				moved = true;
				if (previous.disabled || reducedMotion.matches) return;
				fan.classList.add("dragging");
				fan.style.translate = `${Math.tanh(dx / 125) * 34}px 0`;
			},
			{ signal },
		);
		const release = (event: PointerEvent) => {
			if (event.pointerId !== drag?.id) return;
			const dx = event.clientX - drag.x;
			const dy = event.clientY - drag.y;
			drag = undefined;
			fan.classList.remove("dragging");
			fan.style.removeProperty("translate");
			if (
				event.type !== "pointerup" ||
				Math.abs(dx) < 38 ||
				Math.abs(dx) <= Math.abs(dy)
			)
				return;
			moved = true;
			if (previous.disabled) return;
			if (dx < 0) manager.playNext();
			else manager.playPrev();
		};
		fan.addEventListener("pointerup", release, { signal });
		fan.addEventListener("pointercancel", release, { signal });
		fan.addEventListener("lostpointercapture", release, { signal });

		fan.addEventListener(
			"keydown",
			(event) => {
				if (event.ctrlKey || event.metaKey || event.altKey || previous.disabled)
					return;
				if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
				event.preventDefault();
				if (event.key === "ArrowLeft") manager.playPrev();
				else manager.playNext();
			},
			{ signal },
		);
		play.addEventListener("click", () => manager.togglePlay(), { signal });
		previous.addEventListener("click", () => manager.playPrev(), { signal });
		next.addEventListener("click", () => manager.playNext(), { signal });
		seek.addEventListener(
			"input",
			() => {
				previewCurrent();
				manager.seekToTime(seek.valueAsNumber);
				syncTime();
			},
			{ signal },
		);

		for (const name of ["fm:init", "fm:track", "fm:play-state", "fm:error"]) {
			window.addEventListener(name, sync, { signal });
		}
		window.addEventListener("fm:time", syncTime, { signal });
		if (manager.getState().initialized) sync();
		else
			void manager.init().catch(() => {
				if (!signal.aborted) title.textContent = "歌单暂不可用";
			});
		this.cleanup = () => {
			controller.abort();
			visibility.disconnect();
			stopWave?.();
		};
	}

	disconnectedCallback(): void {
		this.cleanup?.();
		this.cleanup = undefined;
	}
}
