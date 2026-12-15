// Render private Markdown only in a local, unpublished build. Copy out ciphertext only.
import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import matter from "gray-matter";

const sources = "private/posts";
const files = readdirSync(sources).filter((name) => name.endsWith(".md"));
if (!files.length) throw new Error("No private drafts to encrypt");
for (const name of files) {
	const draft = matter.read(join(sources, name));
	const stub = matter.read(join("src/content/posts", name));
	if (
		draft.data.password !== "env:FUSHI_TIAOJI_PASSWORD" ||
		!draft.content.trim() ||
		stub.data.password !== "sealed:v1" ||
		stub.content.trim()
	) {
		throw new Error(`Check private source and public metadata for ${name}`);
	}
}

const output = mkdtempSync("private/render-");
try {
	execFileSync("pnpm", ["exec", "astro", "build", "--outDir", output], {
		env: { ...process.env, XUDA_SEAL_POSTS: "1" },
		stdio: "inherit",
	});
	for (const name of files) {
		const slug = name.slice(0, -3);
		const page = readFileSync(
			join(output, "posts", slug, "index.html"),
			"utf8",
		);
		const encoded = page.match(/data-encrypted="([A-Za-z0-9+/=]+)"/)?.[1];
		if (!encoded) throw new Error(`No encrypted body for ${slug}`);
		const target = join("src/data/sealed-posts", slug);
		mkdirSync(target, { recursive: true });
		const assets = join(output, "protected", slug);
		if (existsSync(assets)) {
			for (const file of readdirSync(assets)) {
				if (/\.(png|jpe?g|webp)\.bin$/i.test(file)) {
					copyFileSync(join(assets, file), join(target, file));
				}
			}
		}
		writeFileSync(join(target, "body.bin"), Buffer.from(encoded, "base64"));
	}
} finally {
	rmSync(output, { recursive: true, force: true });
}
