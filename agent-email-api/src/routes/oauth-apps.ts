import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { eq, and } from "drizzle-orm";
import { db, oauthApps } from "../db/index.js";
import { authMiddleware, requireKeyType } from "../middleware/auth.js";
import { success, ApiException } from "../lib/errors.js";
import { generateId, encrypt } from "../lib/crypto.js";
import { config } from "../config.js";
import { getSupportedProviders } from "../providers/index.js";

const app = new Hono();

// All routes require secret key
app.use("/*", authMiddleware, requireKeyType("secret"));

// Validation schemas
const createOAuthAppSchema = z.object({
  provider: z.enum(["gmail", "outlook"]),
  client_id: z.string().min(1),
  client_secret: z.string().min(1),
  scopes: z.array(z.string()).optional(),
  redirect_uri: z.string().url().optional(),
});

const updateOAuthAppSchema = z.object({
  client_id: z.string().min(1).optional(),
  client_secret: z.string().min(1).optional(),
  scopes: z.array(z.string()).optional(),
  redirect_uri: z.string().url().nullable().optional(),
});

// Default scopes by provider
const defaultScopes: Record<string, string[]> = {
  gmail: [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/gmail.send",
  ],
  outlook: [
    "Mail.Read",
    "Mail.ReadWrite",
    "Mail.Send",
    "offline_access",
  ],
};

// POST /v1/oauth-apps - Create white-labeled OAuth app
app.post("/", zValidator("json", createOAuthAppSchema), async (c) => {
  const auth = c.get("auth");
  const body = c.req.valid("json");

  if (!getSupportedProviders().includes(body.provider)) {
    throw new ApiException(
      "unsupported_provider",
      `Provider ${body.provider} is not supported. Supported: ${getSupportedProviders().join(", ")}`,
      400
    );
  }

  // Check if OAuth app already exists for this provider
  const [existing] = await db
    .select()
    .from(oauthApps)
    .where(
      and(
        eq(oauthApps.projectId, auth.project.id),
        eq(oauthApps.provider, body.provider)
      )
    )
    .limit(1);

  if (existing) {
    throw new ApiException(
      "oauth_app_exists",
      `An OAuth app for ${body.provider} already exists. Use PUT to update it.`,
      409
    );
  }

  const oauthAppId = generateId("oauth");
  const scopes = body.scopes || defaultScopes[body.provider] || [];

  await db.insert(oauthApps).values({
    id: oauthAppId,
    projectId: auth.project.id,
    provider: body.provider,
    clientId: body.client_id,
    clientSecretEncrypted: encrypt(body.client_secret, config.ENCRYPTION_KEY),
    scopes,
    redirectUri: body.redirect_uri || null,
  });

  return c.json(
    success({
      id: oauthAppId,
      provider: body.provider,
      client_id: body.client_id,
      scopes,
      redirect_uri: body.redirect_uri || null,
      created_at: new Date().toISOString(),
    }),
    201
  );
});

// GET /v1/oauth-apps - List OAuth apps
app.get("/", async (c) => {
  const auth = c.get("auth");

  const apps = await db
    .select()
    .from(oauthApps)
    .where(eq(oauthApps.projectId, auth.project.id));

  return c.json(
    success({
      oauth_apps: apps.map((app) => ({
        id: app.id,
        provider: app.provider,
        client_id: app.clientId,
        scopes: app.scopes,
        redirect_uri: app.redirectUri,
        created_at: app.createdAt.toISOString(),
        updated_at: app.updatedAt.toISOString(),
      })),
    })
  );
});

// GET /v1/oauth-apps/:id - Get OAuth app
app.get("/:id", async (c) => {
  const auth = c.get("auth");
  const appId = c.req.param("id");

  const [oauthApp] = await db
    .select()
    .from(oauthApps)
    .where(
      and(eq(oauthApps.id, appId), eq(oauthApps.projectId, auth.project.id))
    )
    .limit(1);

  if (!oauthApp) {
    throw new ApiException("oauth_app_not_found", "OAuth app not found", 404);
  }

  return c.json(
    success({
      id: oauthApp.id,
      provider: oauthApp.provider,
      client_id: oauthApp.clientId,
      scopes: oauthApp.scopes,
      redirect_uri: oauthApp.redirectUri,
      created_at: oauthApp.createdAt.toISOString(),
      updated_at: oauthApp.updatedAt.toISOString(),
    })
  );
});

// PUT /v1/oauth-apps/:id - Update OAuth app
app.put("/:id", zValidator("json", updateOAuthAppSchema), async (c) => {
  const auth = c.get("auth");
  const appId = c.req.param("id");
  const body = c.req.valid("json");

  const [oauthApp] = await db
    .select()
    .from(oauthApps)
    .where(
      and(eq(oauthApps.id, appId), eq(oauthApps.projectId, auth.project.id))
    )
    .limit(1);

  if (!oauthApp) {
    throw new ApiException("oauth_app_not_found", "OAuth app not found", 404);
  }

  const updates: Partial<typeof oauthApps.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (body.client_id) {
    updates.clientId = body.client_id;
  }
  if (body.client_secret) {
    updates.clientSecretEncrypted = encrypt(body.client_secret, config.ENCRYPTION_KEY);
  }
  if (body.scopes) {
    updates.scopes = body.scopes;
  }
  if (body.redirect_uri !== undefined) {
    updates.redirectUri = body.redirect_uri;
  }

  await db.update(oauthApps).set(updates).where(eq(oauthApps.id, appId));

  return c.json(
    success({
      id: oauthApp.id,
      provider: oauthApp.provider,
      client_id: body.client_id || oauthApp.clientId,
      scopes: body.scopes || oauthApp.scopes,
      redirect_uri:
        body.redirect_uri !== undefined
          ? body.redirect_uri
          : oauthApp.redirectUri,
      updated_at: new Date().toISOString(),
    })
  );
});

// DELETE /v1/oauth-apps/:id - Delete OAuth app
app.delete("/:id", async (c) => {
  const auth = c.get("auth");
  const appId = c.req.param("id");

  const [oauthApp] = await db
    .select()
    .from(oauthApps)
    .where(
      and(eq(oauthApps.id, appId), eq(oauthApps.projectId, auth.project.id))
    )
    .limit(1);

  if (!oauthApp) {
    throw new ApiException("oauth_app_not_found", "OAuth app not found", 404);
  }

  await db.delete(oauthApps).where(eq(oauthApps.id, appId));

  return c.json(success({ deleted: true }));
});

export default app;
