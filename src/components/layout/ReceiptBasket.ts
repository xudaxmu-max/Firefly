import { readJournal, renderJournal } from "@/utils/read-journal";
import { type Receipt, renderReceipt } from "@/utils/work-receipts";

type Slip = Receipt & { locked?: boolean };

function part<T extends HTMLElement = HTMLElement>(
	root: ParentNode,
	selector: string,
): T {
	const element = root.querySelector<T>(selector);
	if (!element) throw new Error(`Missing receipt element ${selector}`);
	return element;
}

export function mountReceiptBasket(
	host: HTMLElement,
	signal: AbortSignal,
	history: () => { entries: Receipt[]; before?: string },
	load: (before: string) => Promise<void>,
): void {
	const dialog = part<HTMLDialogElement>(host, "#receipt-history");
	const basket = part<HTMLButtonElement>(host, ".basket");
	const grid = part(dialog, ".slips");
	const roll = part(dialog, ".roll");
	const template = part<HTMLTemplateElement>(dialog, "template");
	const back = part<HTMLButtonElement>(dialog, ".back");
	const older = part<HTMLButtonElement>(dialog, ".older");
	const full = part(dialog, ".full");
	const lines = part(full, ".lines");
	const unlocked = part(full, ".unlocked");
	const form = part<HTMLFormElement>(full, "form");
	const input = part<HTMLInputElement>(form, "input");
	const submit = part<HTMLButtonElement>(form, "button");
	const message = part(form, "[role=alert]");
	const privateSlips: Slip[] = (dialog.dataset.dates || "")
		.split(",")
		.filter(Boolean)
		.map((date) => ({ date, locked: true, items: [] }));
	let request: AbortController | undefined;
	let selected: HTMLButtonElement | undefined;
	let scroll = 0;
	let slips: Slip[] = [];

	function showList() {
		const { entries, before } = history();
		// 撕下只是动画。无论是否撕过，已有的工作都会出现在列表里。
		const published = entries.filter(({ items }) => items.length);
		slips = [...published, ...privateSlips].sort((a, b) =>
			b.date.localeCompare(a.date),
		);
		older.hidden = !before;
		grid.replaceChildren(
			...slips.map((slip, index) => {
				const item = part(template.content, "button").cloneNode(
					true,
				) as HTMLButtonElement;
				item.dataset.index = String(index);
				const time = part<HTMLTimeElement>(item, "time");
				time.dateTime = time.textContent = slip.date;
				const summary = part(item, ".summary");
				if (!slip.locked) summary.querySelector("svg")?.remove();
				part(summary, "span").textContent = slip.locked
					? "加密日志"
					: slip.items.join(" · ");
				return item;
			}),
		);
		if (!slips.length) grid.textContent = "暂无历史小票";
	}

	function setBusy(busy: boolean) {
		input.disabled = submit.disabled = busy;
		submit.textContent = busy ? "解锁中…" : "解锁";
	}

	function clearDetail() {
		request?.abort();
		request = undefined;
		form.reset();
		form.hidden = true;
		setBusy(false);
		unlocked.hidden = true;
		message.textContent = "";
		lines.replaceChildren();
		back.hidden = full.hidden = true;
		roll.hidden = false;
	}

	function returnToList() {
		clearDetail();
		dialog.scrollTop = scroll;
		selected?.focus({ preventScroll: true });
	}

	basket.addEventListener(
		"click",
		() => {
			showList();
			dialog.showModal();
			dialog.scrollTop = 0;
		},
		{ signal },
	);
	part(dialog, ".close-history").addEventListener(
		"click",
		() => dialog.close(),
		{ signal },
	);
	dialog.addEventListener(
		"click",
		(event) => {
			if (event.target !== dialog) return;
			const { left, right, top, bottom } = dialog.getBoundingClientRect();
			if (
				event.clientX < left ||
				event.clientX > right ||
				event.clientY < top ||
				event.clientY > bottom
			)
				dialog.close();
		},
		{ signal },
	);
	back.addEventListener("click", returnToList, { signal });
	dialog.addEventListener(
		"cancel",
		(event) => {
			if (full.hidden) return;
			event.preventDefault();
			returnToList();
		},
		{ signal },
	);
	dialog.addEventListener("close", clearDetail, { signal });
	signal.addEventListener(
		"abort",
		() => {
			clearDetail();
			dialog.close();
		},
		{ once: true },
	);

	grid.addEventListener(
		"click",
		(event) => {
			if (!(event.target instanceof Element)) return;
			const ticket = event.target.closest<HTMLButtonElement>("[data-index]");
			if (!ticket) return;
			const slip = slips[Number(ticket.dataset.index)];
			selected = ticket;
			scroll = dialog.scrollTop;
			roll.hidden = true;
			back.hidden = full.hidden = false;
			dialog.scrollTop = 0;
			const time = part<HTMLTimeElement>(full, "time");
			time.dateTime = time.textContent = slip.date;
			if (slip.locked) {
				form.hidden = false;
				input.focus();
			} else {
				renderReceipt(lines, slip);
				lines.focus({ preventScroll: true });
			}
		},
		{ signal },
	);

	form.addEventListener(
		"submit",
		async (event) => {
			event.preventDefault();
			if (input.disabled || form.hidden) return;
			const date = part<HTMLTimeElement>(full, "time").dateTime;
			request = new AbortController();
			const current = request.signal;
			const timeout = AbortSignal.timeout(15000);
			const pending = AbortSignal.any([current, timeout]);
			setBusy(true);
			message.textContent = "";
			const reading = readJournal(date, input.value, pending);
			input.value = "";
			try {
				const doc = await reading;
				if (current.aborted || !dialog.open) return;
				renderJournal(doc, lines);
				form.hidden = true;
				unlocked.hidden = false;
				dialog.scrollTop = 0;
				lines.focus({ preventScroll: true });
			} catch (error) {
				if (current.aborted || !dialog.open) return;
				if (timeout.aborted) {
					message.textContent = "日志加载超时，请检查网络后重试。";
				} else if (
					error instanceof DOMException &&
					error.name === "OperationError"
				) {
					message.textContent = "密码错误或日志损坏，请重试。";
				} else if (!globalThis.crypto?.subtle) {
					message.textContent = "请通过 HTTPS 或本机预览打开此页。";
				} else {
					message.textContent = "暂时无法读取日志，请稍后重试。";
				}
				setBusy(false);
				input.focus();
			}
		},
		{ signal },
	);

	older.addEventListener(
		"click",
		async () => {
			const { before } = history();
			if (!before) return;
			older.disabled = true;
			older.textContent = "正在加载…";
			try {
				await load(before);
				if (signal.aborted) return;
				if (before === history().before) throw new Error("No progress");
				showList();
				older.textContent = "更早的小票";
			} catch {
				older.textContent = "加载失败，点击重试";
			} finally {
				older.disabled = false;
			}
		},
		{ signal },
	);
}
