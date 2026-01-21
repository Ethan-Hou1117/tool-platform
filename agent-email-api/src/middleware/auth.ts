import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { eq } from "drizzle-orm";
import { db, apiKeys, projects, type ApiKey, type Project } from "../db/index.js";
import { hashApiKey } from "../lib/crypto.js";

export interface AuthContext {
  apiKey: ApiKey;
  project: Project;
  keyType: "agent" | "secret";
}

declare module "hono" {
  interface ContextVariableMap {
    auth: AuthContext;
  }
}

/**
 * Authentication middleware
 *
 * Validates Bearer token and attaches auth context to the request
 */
export const authMiddleware = createMiddleware(async (c, next) => {
  const authHeader = c.req.header("Authorization");

  if (!authHeader) {
    throw new HTTPException(401, {
      message: "Missing Authorization header",
    });
  }

  if (!authHeader.startsWith("Bearer ")) {
    throw new HTTPException(401, {
      message: 'Invalid Authorization header format. Expected "Bearer <token>"',
    });
  }

  const token = authHeader.slice(7);

  if (!token) {
    throw new HTTPException(401, {
      message: "Missing API key",
    });
  }

  // Determine key type from prefix
  let keyType: "agent" | "secret";
  if (token.startsWith("ak_")) {
    keyType = "agent";
  } else if (token.startsWith("sk_")) {
    keyType = "secret";
  } else {
    throw new HTTPException(401, {
      message: 'Invalid API key format. Expected prefix "ak_" or "sk_"',
    });
  }

  // Hash the key and look it up
  const keyHash = hashApiKey(token);
  const result = await db
    .select()
    .from(apiKeys)
    .innerJoin(projects, eq(apiKeys.projectId, projects.id))
    .where(eq(apiKeys.keyHash, keyHash))
    .limit(1);

  if (result.length === 0) {
    throw new HTTPException(401, {
      message: "Invalid API key",
    });
  }

  const { api_keys: apiKey, projects: project } = result[0];

  // Check if key is revoked
  if (apiKey.revokedAt) {
    throw new HTTPException(401, {
      message: "API key has been revoked",
    });
  }

  // Update last used timestamp (fire and forget)
  db.update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, apiKey.id))
    .execute()
    .catch(() => {}); // Ignore errors

  // Attach auth context
  c.set("auth", { apiKey, project, keyType });

  await next();
});

/**
 * Middleware to require a specific key type
 */
export const requireKeyType = (type: "agent" | "secret") =>
  createMiddleware(async (c, next) => {
    const auth = c.get("auth");

    if (auth.keyType !== type) {
      const expected = type === "agent" ? "ak_" : "sk_";
      throw new HTTPException(403, {
        message: `This endpoint requires a ${type} API key (${expected}*)`,
      });
    }

    await next();
  });
