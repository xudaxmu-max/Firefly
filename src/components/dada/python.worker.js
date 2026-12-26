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

async function installFont(py) {
	const bytes = await new Promise((resolve) => {
		self.onmessage = ({ data }) => {
			self.onmessage = null;
			resolve(data);
		};
		postMessage({ kind: "font" });
	});
	py.FS.writeFile("/tmp/NotoSansSC-Regular.otf", new Uint8Array(bytes));
}

// Only the disposable working directory belongs to this run. Never follow links
// to packages, fonts, device files or parent directories.
const workDir = "/mnt/data";
function collectFiles(fs, allowed) {
	let left = 32 * 1024 * 1024;
	let slots = 12;
	let visited = 0;
	let skipped = false;
	function visit(dir, depth) {
		if (!fs.isDir(fs.lstat(dir).mode)) return;
		for (const name of fs.readdir(dir)) {
			if (name.startsWith(".") || name === "__pycache__") continue;
			if (++visited > 512) {
				skipped = true;
				return;
			}
			const path = `${dir}/${name}`;
			const { mode, size } = fs.lstat(path);
			if (fs.isDir(mode) && depth < 3) visit(path, depth + 1);
			if (!fs.isFile(mode) || !size || !allowed.test(name)) continue;
			if (!slots || size > Math.min(left, 16 * 1024 * 1024)) {
				skipped = true;
				continue;
			}
			left -= size;
			slots--;
			const bytes = fs.readFile(path);
			postMessage({ kind: "file", name, bytes }, [bytes.buffer]);
		}
	}
	visit(workDir, 0);
	if (skipped)
		printLine(
			"部分文件超过下载上限。每次最多 12 个文件，单个 16 MB，合计 32 MB。",
		);
}

self.onmessage = async ({
	data: { source, plotSetup, extensions, office },
}) => {
	self.onmessage = null;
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
		await loadImports(py, office.dependencies + source);
		if (office.wheels.length) {
			const extractDir = "/tmp/dada-libs";
			py.FS.mkdirTree(extractDir);
			for (const wheel of office.wheels)
				py.unpackArchive(wheel, "zip", { extractDir });
			py.runPython('__import__("sys").path.insert(0, "/tmp/dada-libs")');
		}
		// On mobile, keep the initial import out of the code execution time limit.
		if (py.loadedPackages.sympy) py.runPython('__import__("sympy")').destroy();
		const plotting = !!py.loadedPackages.matplotlib;
		let plots;
		if (plotting) {
			if (
				/[\p{Script=Han}\u3000-\u30ff\uff01-\uffef]|\\u[0-9a-f]{4}|SimHei|YaHei|PingFang|Noto Sans SC/iu.test(
					source,
				)
			)
				await installFont(py);
			// Keep renderer globals separate from names in the user's program.
			plots = py.runPython("dict()");
			await py.runPythonAsync(plotSetup, { globals: plots });
		}
		py.FS.mkdirTree(workDir);
		py.FS.chdir(workDir);
		running = true;
		postMessage({ kind: "ready", plotting });
		const result = await py.runPythonAsync(source, { filename: "dada.py" });
		if (plots) {
			py.runPython("show()", { globals: plots });
			plots.destroy();
		}
		if (result != null && !plotting) printLine(String(result));
		result?.destroy?.();
		collectFiles(py.FS, new RegExp(extensions, "i"));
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
