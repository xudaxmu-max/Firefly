// Loaded as text by Vite. Run only in the opaque-origin frame's dedicated worker.
const PyBase = "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/";
let remaining = 32000;
let running = false;
function printLine(value) {
	if (!running || remaining <= 0) return;
	const text = String(value).slice(0, remaining);
	remaining -= text.length + 1;
	postMessage({ kind: "text", value: text });
}

// Resolve real import statements against the pinned Pyodide distribution only.
// Retry a failed download once, before running any user code.
async function loadImports(py, source) {
	for (let attempt = 0; attempt < 2; attempt++) {
		let failed = false;
		try {
			await py.loadPackagesFromImports(source, {
				checkIntegrity: true,
				messageCallback: () => postMessage({ kind: "packages" }),
				errorCallback: () => {
					failed = true;
				},
			});
			if (!failed) return;
		} catch (error) {
			// Let runPythonAsync report syntax errors with the original line number.
			if (/SyntaxError|IndentationError|TabError/.test(error.message)) return;
		}
		if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 800));
	}
	throw new Error(
		"所需的 Python 库下载失败，请检查网络后刷新页面。手机无需安装 Python。",
	);
}

self.onmessage = async ({ data: source }) => {
	try {
		if (typeof WebAssembly === "undefined") {
			throw new Error(
				"当前浏览器不支持 WebAssembly，请使用新版 Safari 或 Chrome 打开。",
			);
		}
		importScripts(`${PyBase}pyodide.js`);
		const py = await self.loadPyodide({
			indexURL: PyBase,
			stdout: printLine,
			stderr: printLine,
		});
		await loadImports(py, source);
		// On mobile, keep the initial import out of the code execution time limit.
		if (py.loadedPackages.sympy) py.runPython('__import__("sympy")').destroy();
		const plotting = !!py.loadedPackages.matplotlib;
		if (plotting) {
			await py.runPythonAsync(`
import base64 as _b64, io as _io
import matplotlib as _mpl
_mpl.use("agg")
import matplotlib.pyplot as _plt
from js import postMessage as _post
from pyodide.ffi import to_js as _to_js
from js import Object as _Object
def _show(*args, **kwargs):
    for number in _plt.get_fignums()[:4]:
        fig = _plt.figure(number)
        w, h = fig.get_size_inches()
        buf = _io.BytesIO()
        fig.savefig(buf, format="png", dpi=min(140, 1800/max(w,h)))
        _post(_to_js({"kind": "plot", "value": _b64.b64encode(buf.getvalue()).decode("ascii")}, dict_converter=_Object.fromEntries))
    _plt.close("all")
_plt.show = _show
`);
		}
		running = true;
		postMessage({ kind: "ready" });
		const result = await py.runPythonAsync(source, { filename: "dada.py" });
		if (plotting) py.runPython("_show()");
		if (result != null && !plotting) printLine(String(result));
		result?.destroy?.();
		postMessage({ kind: "done" });
	} catch (e) {
		const detail = String(e?.message ?? e)
			.split('File "dada.py"')
			.at(-1)
			.replace(/^, line (\d+).*\n/, "第 $1 行\n");
		const missing = detail.match(
			/ModuleNotFoundError: No module named '([^']+)'/,
		);
		postMessage({
			kind: "error",
			value: missing
				? `浏览器里的 Python 环境未能加载「${missing[1].slice(0, 120)}」。请检查库名和导入语句，部分库不支持在浏览器中运行。`
				: detail.slice(-1600),
		});
	}
};
