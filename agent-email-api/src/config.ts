import { z } from "zod";

const envSchema = z.object({
  // Required
  DATABASE_URL: z.string().url(),
  ENCRYPTION_KEY: z.string().min(32), // 32-byte key for AES-256

  // Optional with defaults
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default("0.0.0.0"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),

  // OAuth defaults (for managed service mode)
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),

  // Rate limiting
  RATE_LIMIT_REQUESTS_PER_MINUTE: z.coerce.number().default(100),

  // Base URL for OAuth callbacks
  BASE_URL: z.string().url().optional(),
});

function loadConfig() {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    console.error("Invalid environment configuration:");
    console.error(result.error.format());
    throw new Error("Invalid environment configuration");
  }

  return result.data;
}

export const config = loadConfig();

export type Config = z.infer<typeof envSchema>;
