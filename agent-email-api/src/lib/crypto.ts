import { createCipheriv, createDecipheriv, randomBytes, createHash } from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;

/**
 * Encrypts a string using AES-256-GCM
 */
export function encrypt(plaintext: string, key: string): string {
  const keyBuffer = deriveKey(key);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, keyBuffer, iv);

  let encrypted = cipher.update(plaintext, "utf8", "base64");
  encrypted += cipher.final("base64");

  const authTag = cipher.getAuthTag();

  // Format: iv:authTag:ciphertext (all base64)
  return `${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted}`;
}

/**
 * Decrypts a string encrypted with encrypt()
 */
export function decrypt(ciphertext: string, key: string): string {
  const keyBuffer = deriveKey(key);
  const parts = ciphertext.split(":");

  if (parts.length !== 3) {
    throw new Error("Invalid ciphertext format");
  }

  const iv = Buffer.from(parts[0], "base64");
  const authTag = Buffer.from(parts[1], "base64");
  const encrypted = parts[2];

  const decipher = createDecipheriv(ALGORITHM, keyBuffer, iv);
  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(encrypted, "base64", "utf8");
  decrypted += decipher.final("utf8");

  return decrypted;
}

/**
 * Derives a 32-byte key from the input string
 */
function deriveKey(key: string): Buffer {
  return createHash("sha256").update(key).digest();
}

/**
 * Hashes an API key for storage (one-way)
 */
export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

/**
 * Generates a random string for IDs
 */
export function generateId(prefix: string, length: number = 24): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  const randomPart = Array.from(randomBytes(length))
    .map((b) => chars[b % chars.length])
    .join("");
  return `${prefix}_${randomPart}`;
}

/**
 * Generates an API key with prefix
 */
export function generateApiKey(type: "agent" | "secret"): {
  key: string;
  hash: string;
  prefix: string;
} {
  const prefix = type === "agent" ? "ak" : "sk";
  const key = `${prefix}_${randomBytes(32).toString("base64url")}`;
  const hash = hashApiKey(key);
  return { key, hash, prefix: key.slice(0, 8) };
}
