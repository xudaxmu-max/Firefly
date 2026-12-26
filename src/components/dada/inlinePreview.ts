import plotSetup from "./matplotlibPreview.py?raw";
import {
	appendResult,
	createDownloads,
	filePattern,
	setupViews,
} from "./previewControls";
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
 worker.onmessage = event => {
   const data = event.data;
   port.postMessage(data, data?.bytes?.buffer instanceof ArrayBuffer ? [data.bytes.buffer] : []);
 };
 port.onmessage = ({data}) => {
   if (data?.font) worker.postMessage(data.font, [data.font]);
   else { worker.terminate(); URL.revokeObjectURL(url); }
 };
 const {source, plotSetup, extensions, office} = ev.data;
 worker.postMessage({source, plotSetup, extensions, office}, office.wheels);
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

function htmlPreview(source: string) {
	const frame = createFrame("HTML 预览");
	frame.className = "dada-html-output";
	frame.srcdoc = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${deny} script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none';">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{overflow-wrap:anywhere}img,svg,canvas,video{max-width:100%}</style>
${source}`;
	return frame;
}

function openPreview(source: string, status: HTMLElement) {
	const tab = window.open("about:blank", "_blank");
	if (!tab) {
		status.textContent = "请允许此站点打开新窗口。";
		status.hidden = false;
		return;
	}
	// Never navigate to an HTML blob at the blog's origin. Both views keep
	// user code inside the same opaque, offline frame.
	tab.opener = null;
	tab.document.title = "网页预览 · 哒哒";
	tab.document.body.style.margin = "0";
	const frame = htmlPreview(source);
	frame.style.cssText = "display:block;width:100%;height:100dvh;border:0";
	tab.document.body.replaceChildren(frame);
	status.hidden = true;
}

function showPlot(
	panel: HTMLElement,
	src: string,
	alt: string,
	signal: AbortSignal,
) {
	const image = new Image();
	image.className = "dada-output-image";
	image.alt = alt;
	image.onload = () => {
		if (signal.aborted || !panel.isConnected) return;
		const zoom = document.createElement("button");
		zoom.type = "button";
		zoom.className = "dada-plot-zoom";
		zoom.setAttribute("aria-label", `放大查看${image.alt}`);
		zoom.append(image);
		appendResult(panel, zoom);
	};
	image.src = src;
}

// Pyodide 0.27.7 lacks these pure-Python libraries. The page chooses fixed
// same-site wheels before execution; neither generated code nor the frame can
// request arbitrary files. Wheels are unmodified PyPI releases with licenses.
async function officeLibraries(source: string, signal: AbortSignal) {
	const files: string[] = [];
	const slides = /\bpptx\b/.test(source);
	const docs = /\bdocx\b/.test(source);
	if (/\bopenpyxl\b|\.(?:read_excel|to_excel|ExcelWriter)\s*\(/.test(source)) {
		files.push(
			"et_xmlfile-2.0.0-py3-none-any.whl",
			"openpyxl-3.1.5-py2.py3-none-any.whl",
		);
	}
	if (slides || /\bxlsxwriter\b/.test(source))
		files.push("xlsxwriter-3.2.5-py3-none-any.whl");
	if (slides) files.push("python_pptx-1.0.2-py3-none-any.whl");
	if (docs) files.push("python_docx-1.2.0-py3-none-any.whl");
	const wheels = await Promise.all(
		files.map(async (file) => {
			const res = await fetch(`/dada/python/${file}`, {
				credentials: "omit",
				redirect: "error",
				cache: "force-cache",
				signal,
			});
			if (!res.ok) throw new Error();
			return res.arrayBuffer();
		}),
	);
	return {
		wheels,
		dependencies: slides || docs ? "import lxml, typing_extensions, PIL\n" : "",
	};
}

// A fresh worker per block prevents one program from changing another's globals.
// The sandbox can request this fixed font only. It never supplies a URL.
function runPython(
	source: string,
	panel: HTMLElement,
	status: HTMLElement,
	signal: AbortSignal,
	download: ReturnType<typeof createDownloads>,
) {
	return new Promise<void>((resolve) => {
		if (signal.aborted) return resolve();
		const frame = createFrame("Python 沙箱");
		frame.hidden = true;
		const { port1, port2 } = new MessageChannel();
		const log = document.createElement("pre");
		log.className = "dada-output-text";
		let plots = 0;
		let files = 0;
		let savedPng = 0;
		const previews: string[] = [];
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
					animated ||= data.animated === true;
					plots++;
					showPlot(
						panel,
						`data:image/png;base64,${value}`,
						`Python ${data.animated ? "动画" : "绘图"} ${plots}`,
						signal,
					);
					previews.push(value);
					break;
				}
				case "file": {
					const { name, bytes } = data;
					if (
						!ready ||
						typeof name !== "string" ||
						name.length > 255 ||
						!filePattern.test(name) ||
						!(bytes instanceof Uint8Array) ||
						!(bytes.buffer instanceof ArrayBuffer) ||
						bytes.byteLength !== bytes.buffer.byteLength ||
						!bytes.length ||
						bytes.length > 16 * 1024 * 1024
					)
						break;
					if (download(name, bytes.buffer)) {
						files++;
						if (/\.png$/i.test(name)) {
							savedPng++;
							// savefig followed by close() leaves no open figure for show().
							if (
								!plots &&
								savedPng === 1 &&
								bytes.length >= 24 &&
								new DataView(bytes.buffer).getUint32(0) === 0x89504e47
							) {
								const reader = new FileReader();
								reader.onload = () => {
									if (typeof reader.result === "string" && !signal.aborted)
										showPlot(panel, reader.result, name, signal);
								};
								reader.readAsDataURL(
									new Blob([bytes.buffer], { type: "image/png" }),
								);
							}
						}
					} else if (!log.isConnected) {
						log.textContent = "生成的文件过多或过大，部分文件未列出。";
						appendResult(panel, log);
					}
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
					// Preserve original savefig files. Also offer plots rendered only by show().
					for (const [index, png] of previews.entries()) {
						if (!animated && index < savedPng) continue;
						const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
						download(`绘图-${index + 1}.png`, bytes);
					}
					finish(
						animated
							? "Python 动画"
							: plots
								? "Python 绘图"
								: log.textContent
									? "Python 输出"
									: files
										? "文件已生成，可在回复末尾下载"
										: "运行完成，没有可显示的输出",
					);
					if (plots || log.textContent) status.hidden = true;
					break;
			}
		};
		frame.onload = async () => {
			try {
				const office = await officeLibraries(source, resources.signal);
				if (closed) return;
				frame.contentWindow?.postMessage(
					{
						source,
						office,
						worker: pythonWorker,
						plotSetup,
						extensions: filePattern.source,
					},
					"*",
					[port2, ...office.wheels],
				);
			} catch {
				finish("文档生成组件加载失败，请刷新后重试。", true);
			}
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
	let download = createDownloads(node, abort.signal);
	function scan() {
		if (!complete || abort.signal.aborted) return;
		for (const block of node.querySelectorAll<HTMLElement>(
			".dada-codeblock[data-preview], .dada-codeblock[data-export]",
		)) {
			if (block.dataset.processed) continue;
			const source = block.querySelector("code")?.textContent;
			if (!source?.trim()) continue;
			block.dataset.processed = "true";
			if (block.dataset.export) {
				download(`数据.${block.dataset.export}`, source);
				continue;
			}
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
				status.hidden = true;
				panel.append(htmlPreview(source));
				setupViews(block, panel, () => openPreview(source, status));
				download("网页.html", source);
			} else {
				setupViews(block, panel);
				status.textContent = "等待运行 Python…";
				const signal = abort.signal;
				const add = download;
				queue = queue
					.then(() =>
						panel.isConnected
							? runPython(source, panel, status, signal, add)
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
		if (!node.querySelector(".dada-codeblock[data-processed]")) {
			// An iframe detached during package loading will never reply.
			abort.abort();
			abort = new AbortController();
			download = createDownloads(node, abort.signal);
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
