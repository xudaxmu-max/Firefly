// This runner deploys only the Dada Worker. Do not print subprocess output:
// it may contain binding values, upstream error details, or login prompts.
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import sharp from "sharp";
import { unstable_readConfig } from "wrangler";

const dir = import.meta.dirname;
const config = join(dir, "wrangler.toml");
const cli = join(dir, "../node_modules/wrangler/bin/wrangler.js");
const host = "dada-api.87651818.xyz";
const origin = "https://blog.87651818.xyz";
const [mode, saveImage] = process.argv.slice(2);
const chat = "gpt-5.4-mini";
const image = "gpt-image-2.6-sunburst";
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

class CheckFailed extends Error {}
function check(condition, message) {
	if (!condition) throw new CheckFailed(message);
}

function wrangler(...args) {
	const result = spawnSync(process.execPath, [cli, ...args, "--config", config], {
		cwd: dir, encoding: "utf8", windowsHide: true, timeout: 150000,
		env: { ...process.env, CI: "true", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" },
		stdio: ["ignore", "pipe", "pipe"],
	});
	check(result.status === 0, "Wrangler failed: " + args[0] + " (status " + result.status + ")");
	return result.stdout;
}

function activeVersion() {
	const [current] = JSON.parse(wrangler("deployments", "list", "--json"))
		.sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on));
	const versions = current?.versions;
	check(versions?.length === 1 && versions[0].percentage === 100 &&
		uuid.test(versions[0].version_id), "Expected one active Worker version.");
	return versions[0].version_id;
}

async function request(path, data) {
	return fetch("https://" + host + "/api/" + path, {
		method: data ? "POST" : "GET",
		headers: { Origin: origin, ...(data && { "Content-Type": "application/json" }) },
		body: data && JSON.stringify(data),
		redirect: "error", signal: AbortSignal.timeout(data ? 150000 : 15000),
	});
}

async function balance() {
	const res = await request("balance");
	check(res.ok && res.headers.get("access-control-allow-origin") === origin, "Balance/CORS failed.");
	const data = await res.json();
	check(data.ok && [chat, image].every(id => data.models?.some(m => m.id === id)), "Models unavailable.");
	check(data.free_remaining >= 2, "Not enough free requests to run both tests.");
	console.log("Balance OK. Free requests before tests:", data.free_remaining);
}

async function waitForVersion(id) {
	const expected = id.slice(0, 8);
	let stable = 0;
	for (let i = 0; i < 24; i++) {
		try {
			// Check separate connections before making any billable request.
			const res = await request("health");
			const health = await res.json();
			const ok = health.ok && health.service === "dada-proxy" &&
				health.version === expected && res.headers.get("x-dada-version") === expected;
			stable = ok ? stable + 1 : 0;
			if (stable >= 3) {
				// Validation rejects empty messages before any provider or KV call.
				const probe = await request("chat", { model: chat, messages: [] });
				await probe.arrayBuffer();
				if (probe.status === 400 && probe.headers.get("x-dada-version") === expected) return;
				stable = 0;
			}
		} catch { stable = 0; }
		await pause(5000);
	}
	throw new CheckFailed("Health check did not reach the deployed version.");
}

async function verify(model, id) {
	const isImage = model === image;
	const content = isImage
		? "A single red origami boat floating on a still blue mountain lake at sunrise. Minimal watercolor, no text."
		: "Reply using only the two uppercase letters OK.";
	const start = Date.now();
	const response = await request("chat", { model, messages: [{ role: "user", content }], stream: true });
	if (!response.ok) {
		const data = await response.json().catch(() => ({}));
		const allowed = ["unsupported_region", "upstream_auth", "upstream_limit", "upstream_error"];
		const kind = allowed.includes(data.code) ? data.code : "request_rejected";
		throw new CheckFailed(model + " failed (HTTP " + response.status + ", " + kind + ").");
	}
	check(response.headers.get("content-type")?.startsWith("text/event-stream"), "No SSE response.");
	check(response.headers.get("x-dada-version") === id.slice(0, 8), "Unexpected live version.");
	let answer = "", picture, actualModel, done = false, beats = 0;
	for (const line of (await response.text()).split(/\r?\n/)) {
		if (line === ": keepalive") beats++;
		if (!line.startsWith("data:")) continue;
		const raw = line.slice(5).trim();
		if (raw === "[DONE]") { done = true; continue; }
		const part = JSON.parse(raw);
		check(!part.error, model + (part.error?.code === "unsupported_region" ?
			" declined: unsupported region." : " returned an error in the stream."));
		answer += part.choices?.[0]?.delta?.content ?? "";
		actualModel ||= part.model;
		picture ||= part.images?.[0];
	}
	check(done, model + " stream ended prematurely.");
	const timing = Math.round((Date.now() - start) / 100) / 10;
	if (!isImage) {
		check(/^gpt-5\.4-mini(?:-\d{4}-\d\d-\d\d)?$/.test(actualModel) && /^OK[.!。！]?$/i.test(answer.trim()), "Invalid chat result.");
		console.log(actualModel, "HTTP 200, OK, DONE,", timing, "s");
		return;
	}
	const prefix = "data:image/webp;base64,";
	check(picture?.startsWith(prefix), "Missing WebP payload.");
	const bytes = Buffer.from(picture.slice(prefix.length), "base64");
	const decoded = sharp(bytes, { limitInputPixels: 1024 * 1024 });
	const { format, width, height } = await decoded.metadata();
	check(format === "webp" && width === 1024 && height === 1024, "Invalid image.");
	await decoded.raw().toBuffer();
	console.log(model, "HTTP 200, WebP 1024x1024, DONE,", bytes.length, "bytes,", beats, "heartbeats,", timing, "s");
	return bytes;
}

async function main() {
	// Health-only deployments do not submit any prompt or reserve a wallet ticket.
	const healthOnly = mode === "deploy-health";
	const deploying = mode === "deploy" || healthOnly;
	check(deploying || mode === "check" || mode === "test", "Expected check, test, deploy or deploy-health.");
	check(!healthOnly || !saveImage, "Health checks do not create images.");
	check(!saveImage || (/\.webp$/i.test(saveImage) && !existsSync(saveImage)), "Choose an unused .webp output path.");
	const conf = unstable_readConfig({ config });
	check(conf.name === "dada-proxy" && conf.main === join(dir, "dada-proxy.js") &&
		conf.routes?.length === 1 && conf.routes[0].pattern === host && conf.routes[0].custom_domain &&
		conf.vars.UPSTREAM_BASE_URL === "https://api.openai.com/v1" &&
		conf.vars.XMU_BASE_URL === "https://dada-xmu.87651818.xyz/v1" &&
		conf.version_metadata?.binding === "CF_VERSION_METADATA" &&
		!Object.keys(conf.vars).some(k => /(^|_)(KEY|TOKEN|PASSWORD|SECRET)($|_)/i.test(k)),
		"Unsafe deployment target or plaintext credential in config.");
	const deployArgs = ["deploy", "--name", "dada-proxy", "--strict", "--no-autoconfig"];
	wrangler(...deployArgs, "--dry-run");
	const keys = JSON.parse(wrangler("secret", "list", "--format", "json"));
	for (const name of ["UPSTREAM_API_KEY", "XMU_API_KEY", "ADMIN_SECRET"]) {
		check(keys.some(k => k.name === name && k.type === "secret_text"), "Missing required encrypted binding: " + name);
	}
	const previous = activeVersion();
	console.log("Preflight OK. Active version:", previous.slice(0, 8));
	if (mode === "check") return;
	if (!healthOnly) await balance();
	let version = previous;
	if (deploying) {
		check(activeVersion() === previous, "Production changed during preflight.");
		const output = wrangler(...deployArgs);
		version = output.match(/Current Version ID:\s*([\da-f-]+)/i)?.[1];
		check(uuid.test(version), "Could not confirm uploaded version. Check production before retrying.");
		console.log("Published dada-proxy:", version.slice(0, 8));
	}
	let bytes;
	try {
		await waitForVersion(version);
		if (healthOnly) {
			check(activeVersion() === version, "Production changed during verification.");
			console.log("Verified health and input validation. No model calls.");
			return;
		}
		await verify(chat, version);
		await pause(1200);
		bytes = await verify(image, version);
		check(activeVersion() === version, "Production changed during verification.");
	} catch (failure) {
		// Never revert a concurrent release or an existing version under test.
		if (deploying && version !== previous && activeVersion() === version) {
			wrangler("rollback", previous, "--yes", "--message", "Dada verification failed");
			check(activeVersion() === previous, "Rollback could not be confirmed.");
			console.error("Restored previous version:", previous.slice(0, 8));
		}
		throw failure;
	}
	if (saveImage) writeFileSync(saveImage, bytes, { flag: "wx" });
	console.log("Verified both models on production.");
}
main().catch(error => {
	console.error(error instanceof CheckFailed ? error.message : "Verification failed. Raw output withheld for safety.");
	process.exitCode = 1;
});
