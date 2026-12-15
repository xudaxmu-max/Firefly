import { getCollection } from "astro:content";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { APIRoute, GetStaticPaths } from "astro";
import { encryptBytes, postPassword } from "@/utils/crypto-utils";

export const getStaticPaths: GetStaticPaths = async () => {
	const posts = await getCollection(
		"posts",
		({ data }) => !!data.password && !data.draft,
	);
	const paths = [];
	for (const { id, data } of posts) {
		const sealed = data.password === "sealed:v1";
		const folder = join(sealed ? "src/data/sealed-posts" : "private", id);
		if (!existsSync(folder)) continue;
		for (const file of await readdir(folder)) {
			if (sealed && !file.endsWith(".bin")) continue;
			const asset = sealed ? file.slice(0, -4) : file;
			if (!/\.(png|jpe?g|webp)$/i.test(asset)) continue;
			paths.push({
				params: { slug: id, asset },
				props: { path: join(folder, file), password: data.password },
			});
		}
	}
	return paths;
};

export const GET: APIRoute = async ({ props }) => {
	let bytes: Buffer = await readFile(props.path);
	if (props.password !== "sealed:v1") {
		const password = postPassword(props.password);
		if (!password) return new Response(null, { status: 404 });
		bytes = encryptBytes(bytes, password);
	}
	return new Response(new Uint8Array(bytes), {
		headers: { "Content-Type": "application/octet-stream" },
	});
};
