import { getSecret } from "astro:env/server";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";

export function postPassword(value: string): string | undefined {
	if (!value.startsWith("env:")) return value;
	// Only expose dedicated post secrets to the content renderer.
	if (value !== "env:FUSHI_TIAOJI_PASSWORD") {
		throw new Error("Unknown post password reference");
	}
	return getSecret("FUSHI_TIAOJI_PASSWORD");
}

// Wire format: salt[16] + iv[12] + authTag[16] + ciphertext.
// Each build and each asset must use a fresh salt and nonce.
export function encryptBytes(content: Uint8Array, password: string): Buffer {
	const salt = randomBytes(16);
	const iv = randomBytes(12);
	const key = pbkdf2Sync(password, salt, 100000, 32, "sha256");
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const encrypted = Buffer.concat([cipher.update(content), cipher.final()]);
	return Buffer.concat([salt, iv, cipher.getAuthTag(), encrypted]);
}
