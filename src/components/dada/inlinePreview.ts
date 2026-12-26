import plotSetup from "./matplotlibPreview.py?raw";
import pythonWorker from "./python.worker.js?raw";

const cdn = "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/";
const deny =
	"default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none';";
const pythonDocument = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${deny} script-src 'unsafe-inline' 'unsafe-eval' blob: ${cdn}; worker-src blob:; connect-src ${cdn};">
<script>
addEventListener("message", function init(ev) {
 if (ev.source !== parent || !ev.ports[0]) return;
 removeEventListener("message", init);
 const port = ev.ports[0];
 const url = URL.createObjectURL(new Blob([ev.data.worker], {type:"text/javascript"}));
 const worker = new Worker(url);
 worker.onerror = () => port.postMessage({kind:"error",value:"Python 环境加载失败，请检查网络。"});
 worker.onmessage = event => port.postMessage(event.data);
 port.onmessage = ({data}) => {
   if (data?.font) worker.postMessage(data.font, [data.font]);
   else { worker.terminate(); URL.revokeObjectURL(url); }
 };
 worker.postMessage({source:ev.data.source, plotSetup:ev.data.plotSetup});
});
</script>`;

function createFrame(title: string) {
	const frame = document.createElement("iframe");
	frame.title = title;
	frame.setAttribute("sandbox", "allow-scripts");
	frame.setAttribute(
		"allow",
		"camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'",
	);
	frame.referrerPolicy = "no-referrer";
	frame.setAttribute("credentialless", "");
	return frame;
}

function htmlPreview(source: string, panel: HTMLElement) {
	const frame = createFrame("HTML 预览");
	frame.className = "dada-html-output";
	frame.srcdoc = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${deny} script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none';">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{overflow-wrap:anywhere}img,svg,canvas,video{max-width:100%}</style>
${source}`;
	panel.append(frame);
}

// Keep a reader who is already at the bottom with the new output.
// Never take someone away from an earlier part of the conversation.
function appendResult(panel: HTMLElement, child: HTMLElement) {
	const area = panel.closest<HTMLElement>(".dada-messages-scroll");
	const follow =
		area && area.scrollHeight - area.scrollTop - area.clientHeight < 90;
	panel.append(child);
	if (area && follow) area.scrollTop = area.scrollHeight;
}

// A fresh worker per block prevents one program from changing another's globals.
// The sandbox can request this fixed font only. It never supplies a URL.
function runPython(
	source: string,
	panel: HTMLElement,
	status: HTMLElement,
	signal: AbortSignal,
) {
	return new Promise<void>((resolve) => {
		if (signal.aborted) return resolve();
		const frame = createFrame("Python 沙箱");
		frame.hidden = true;
		const { port1, port2 } = new MessageChannel();
		const log = document.createElement("pre");
		log.className = "dada-output-text";
		let plots = 0;
		let closed = false;
		let ready = false;
		let fontRequested = false;
		let animated = false;
		const resources = new AbortController();
		function finish(label: string, error = false) {
			if (closed) return;
			closed = true;
			resources.abort();
			clearTimeout(timer);
			status.textContent = label;
			if (error) status.classList.add("dada-output-error");
			port1.postMessage("terminate");
			port1.close();
			frame.remove();
			resolve();
		}
		status.textContent = "正在加载 Python 环境…";
		let timer = setTimeout(
			() => finish("运行环境加载超时，请检查网络后刷新。", true),
			150000,
		);
		signal.addEventListener("abort", () => finish("已结束"), { once: true });
		port1.onmessage = async ({ data }) => {
			if (closed) return;
			const value = typeof data?.value === "string" ? data.value : "";
			switch (data?.kind) {
				case "packages":
					status.textContent = "正在加载科学计算库…";
					break;
				case "font": {
					if (fontRequested || ready) break;
					fontRequested = true;
					status.textContent = "正在加载中文绘图字体…";
					try {
						const response = await fetch("/dada/fonts/NotoSansSC-Regular.otf", {
							signal: resources.signal,
							credentials: "omit",
							redirect: "error",
							cache: "force-cache",
						});
						if (!response.ok) throw new Error();
						const font = await response.arrayBuffer();
						if (!closed) port1.postMessage({ font }, [font]);
					} catch {
						finish("中文绘图字体加载失败，请检查网络后刷新。", true);
					}
					break;
				}
				case "ready": {
					if (ready) break;
					ready = true;
					status.textContent = "Python 运行中…";
					clearTimeout(timer);
					const seconds = data.plotting ? 120 : 45;
					timer = setTimeout(
						() =>
							finish(
								`运行超过 ${seconds} 秒，已停止。请减少计算量或动画帧数。`,
								true,
							),
						seconds * 1000,
					);
					break;
				}
				case "frames":
					if (
						ready &&
						Number.isInteger(data.count) &&
						Number.isInteger(data.total)
					)
						status.textContent = `正在绘制动画… ${data.count} / ${data.total} 帧`;
					break;
				case "plot": {
					if (
						plots >= 4 ||
						value.length > (data.animated ? 16000000 : 6000000) ||
						!/^iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(value)
					)
						break;
					const image = new Image();
					image.className = "dada-output-image";
					animated ||= data.animated === true;
					plots++;
					image.alt = `Python ${data.animated ? "动画" : "绘图"} ${plots}`;
					// Wait for the final dimensions before following the bottom edge.
					image.onload = () => {
						if (!panel.isConnected) return;
						const zoom = document.createElement("button");
						zoom.type = "button";
						zoom.className = "dada-plot-zoom";
						zoom.setAttribute("aria-label", `放大查看${image.alt}`);
						zoom.append(image);
						appendResult(panel, zoom);
					};
					image.src = `data:image/png;base64,${value}`;
					break;
				}
				case "text":
				case "error":
					if ((log.textContent?.length ?? 0) < 32000)
						log.append(document.createTextNode(`${value.slice(0, 32000)}\n`));
					if (!log.isConnected) appendResult(panel, log);
					if (data.kind === "error")
						finish(ready ? "Python 运行出错" : "Python 环境加载失败", true);
					break;
				case "done":
					finish(
						animated
							? "Python 动画"
							: plots
								? "Python 绘图"
								: log.textContent
									? "Python 输出"
									: "运行完成，没有可显示的输出",
					);
					break;
			}
		};
		frame.onload = () => {
			if (!closed)
				frame.contentWindow?.postMessage(
					{ source, worker: pythonWorker, plotSetup },
					"*",
					[port2],
				);
		};
		frame.srcdoc = pythonDocument;
		panel.append(frame);
	});
}

let queue = Promise.resolve();
export function inlineResults(
	node: HTMLElement,
	initial: boolean,
): { update(next: boolean): void; destroy(): void } {
	let complete = initial;
	let abort = new AbortController();
	function scan() {
		if (!complete || abort.signal.aborted) return;
		for (const block of node.querySelectorAll<HTMLElement>(
			".dada-codeblock[data-preview]",
		)) {
			if (block.querySelector(".dada-output")) continue;
			const source = block.querySelector("code")?.textContent;
			if (!source?.trim()) continue;
			const panel = document.createElement("div");
			panel.className = "dada-output";
			const status = document.createElement("div");
			status.className = "dada-output-title";
			status.setAttribute("role", "status");
			panel.append(status);
			block.append(panel);
			if (source.length > 100000) {
				status.textContent = "代码超过 10 万字符，已跳过运行。";
				continue;
			}
			if (block.dataset.preview === "html") {
				status.textContent = "HTML 预览";
				htmlPreview(source, panel);
			} else {
				status.textContent = "等待运行 Python…";
				queue = queue
					.then(() =>
						panel.isConnected
							? runPython(source, panel, status, abort.signal)
							: undefined,
					)
					.catch(() => {
						status.textContent = "此浏览器无法启动 Python 环境。";
					});
			}
		}
	}
	// Svelte can replace the HTML after lazy-loaded KaTeX resolves.
	const changes = new MutationObserver(() => {
		if (!node.querySelector(".dada-output")) {
			// An iframe detached during package loading will never reply.
			abort.abort();
			abort = new AbortController();
		}
		scan();
	});
	changes.observe(node, { childList: true });
	queueMicrotask(scan);
	return {
		update(next: boolean) {
			complete = next;
			queueMicrotask(scan);
		},
		destroy() {
			changes.disconnect();
			abort.abort();
		},
	};
}
