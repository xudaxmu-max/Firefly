import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import brand from "../src/config/brand.json" with { type: "json" };

const source = fileURLToPath(new URL("../public/", import.meta.url));
const originals = new Set([
	"media/previous-blog",
	"gallery/blog-art",
	"gallery/workbench",
	"gallery/firefly-2026",
	"gallery/encrypted-test",
]);
const raster = /\.(?:jpe?g|webp|png|avif)$/i;

// Only sign author-owned publication folders. Never process UI assets or logs.
async function* files(folder) {
	let entries;
	try {
		entries = await readdir(join(source, folder), { withFileTypes: true });
	} catch (error) {
		if (error.code === "ENOENT") return;
		throw error;
	}
	for (const entry of entries) {
		const name = `${folder}/${entry.name}`;
		if (entry.name.startsWith(".") || originals.has(name)) continue;
		if (entry.isDirectory()) yield* files(name);
		else if (entry.isFile() && raster.test(name)) yield name;
	}
}

// Use the exact supplied paths, choosing ink from the image under the mark.
export async function signedImage(input, marks) {
	const pic = sharp(input);
	const meta = await pic.metadata();
	if (meta.pages > 1 || meta.format === "gif") return;
	const { width, height } = meta.autoOrient;
	if (Math.min(width, height) < 96) return;
	const w = Math.round(
		Math.min(width * 0.28, height * 0.42, Math.max(86, width * 0.135)),
	);
	const h = Math.round((w * 585) / 2560);
	const inset = Math.max(4, Math.round(Math.min(width, height) * 0.042));
	const left = width - w - inset;
	const top = height - h - inset;
	const region = await pic
		.clone()
		.autoOrient()
		.extract({ left, top, width: w, height: h })
		.flatten({ background: "white" })
		.greyscale()
		.resize(1, 1, { fit: "fill" })
		.raw()
		.toBuffer();
	const light = region[0] < 150;
	const resize = (svg) => sharp(svg).resize(w, h, { fit: "fill" });
	const ink = await resize(light ? marks.white : marks.black)
		.png()
		.toBuffer();
	const halo = await resize(light ? marks.black : marks.white)
		.blur(Math.max(1, w / 95))
		.png()
		.toBuffer();
	const output = pic.autoOrient().composite([
		{ input: halo, left, top },
		{ input: ink, left, top },
	]);
	if (meta.format === "jpeg")
		output.jpeg({ quality: 94, chromaSubsampling: "4:4:4" });
	if (meta.format === "webp") output.webp({ quality: 93 });
	if (meta.format === "heif") output.avif({ quality: 80 });
	return output.toBuffer();
}

export default {
	name: "xuda-publication-images",
	hooks: {
		"astro:build:done": async ({ dir, logger }) => {
			const out = fileURLToPath(dir);
			if (!relative(source, out).startsWith(".."))
				throw Error("Expected a separate build directory");
			const [white, black] = await Promise.all([
				readFile(join(source, brand.signatureWhite)),
				readFile(join(source, brand.signature)),
			]);
			let count = 0;
			for (const root of ["media", "gallery", "uploads"]) {
				for await (const name of files(root)) {
					const dest = join(out, name);
					const input = await readFile(join(source, name));
					// Cards have their own fixed logo above the responsive crop.
					if (/^media\/[^/]+\/cover\.(?:jpe?g|png|webp|avif)$/i.test(name)) {
						const thumb = join(out, "brand/cards", name);
						await mkdir(dirname(thumb), { recursive: true });
						await sharp(input)
							.autoOrient()
							.resize({ width: 960, withoutEnlargement: true })
							.toFile(thumb);
					}
					const marked = await signedImage(input, { white, black });
					if (!marked) continue;
					await writeFile(`${dest}.tmp`, marked);
					await rename(`${dest}.tmp`, dest);
					count++;
				}
			}
			logger.info(`Signed ${count} published images from pristine sources`);
		},
	},
};
