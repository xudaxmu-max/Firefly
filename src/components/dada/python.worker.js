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
self.onmessage = async ({ data: source }) => {
	try {
		importScripts(`${PyBase}pyodide.js`);
		const py = await self.loadPyodide({
			indexURL: PyBase,
			stdout: printLine,
			stderr: printLine,
		});
		const plotting = /\bmatplotlib\b|\bpyplot\b/.test(source);
		if (plotting || /\bnumpy\b/.test(source)) {
			postMessage({ kind: "packages" });
			await py.loadPackage(plotting ? ["numpy", "matplotlib"] : ["numpy"]);
		}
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
			.at(-1);
		postMessage({ kind: "error", value: detail.slice(-1600) });
	}
};
