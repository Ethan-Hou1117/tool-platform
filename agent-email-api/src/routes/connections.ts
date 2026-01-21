import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { eq, and } from "drizzle-orm";
import { db, connections, oauthApps, oauthStates } from "../db/index.js";
import { authMiddleware, requireKeyType } from "../middleware/auth.js";
import { success, ApiException } from "../lib/errors.js";
import { generateId, encrypt, decrypt } from "../lib/crypto.js";
import { config } from "../config.js";
import { getProvider, getSupportedProviders } from "../providers/index.js";

const app = new Hono();

// Apply auth middleware
app.use("/*", authMiddleware);

// Validation schemas
const createConnectionSchema = z.object({
  provider: z.enum(["gmail", "outlook"]),
  redirect_uri: z.string().url(),
  user_id: z.string().min(1), // Developer's internal user ID
  oauth_app_id: z.string().optional(), // Use their own OAuth app
});

// POST /v1/connections/create - Create OAuth URL for user
app.post(
  "/create",
  requireKeyType("secret"),
  zValidator("json", createConnectionSchema),
  async (c) => {
    const auth = c.get("auth");
    const body = c.req.valid("json");

    const provider = getProvider(body.provider);
    if (!provider) {
      throw new ApiException(
        "unsupported_provider",
        `Provider ${body.provider} is not supported. Supported: ${getSupportedProviders().join(", ")}`,
        400
      );
    }

    // Get OAuth app configuration
    let oauthApp;
    if (body.oauth_app_id) {
      // Use their white-labeled OAuth app
      [oauthApp] = await db
        .select()
        .from(oauthApps)
        .where(
          and(
            eq(oauthApps.id, body.oauth_app_id),
            eq(oauthApps.projectId, auth.project.id),
            eq(oauthApps.provider, body.provider)
          )
        )
        .limit(1);

      if (!oauthApp) {
        throw new ApiException(
          "oauth_app_not_found",
          "OAuth app not found or does not match provider",
          404
        );
      }
    } else {
      // Use our managed OAuth app (default)
      const defaultClientId =
        body.provider === "gmail"
          ? config.GOOGLE_CLIENT_ID
          : config.MICROSOFT_CLIENT_ID;
      const defaultClientSecret =
        body.provider === "gmail"
          ? config.GOOGLE_CLIENT_SECRET
          : config.MICROSOFT_CLIENT_SECRET;

      if (!defaultClientId || !defaultClientSecret) {
        throw new ApiException(
          "no_oauth_config",
          `No OAuth configuration for ${body.provider}. Either configure a white-labeled OAuth app or set default credentials.`,
          400
        );
      }

      // Create a virtual OAuth app for the managed service
      oauthApp = {
        id: "managed",
        projectId: auth.project.id,
        provider: body.provider,
        clientId: defaultClientId,
        clientSecretEncrypted: encrypt(defaultClientSecret, config.ENCRYPTION_KEY),
        scopes: body.provider === "gmail"
          ? ["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.send"]
          : ["Mail.ReadWrite", "Mail.Send", "offline_access"],
        redirectUri: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    }

    // Create pending connection
    const connectionId = generateId("conn");
    const stateId = generateId("state");

    await db.insert(connections).values({
      id: connectionId,
      projectId: auth.project.id,
      userId: body.user_id,
      provider: body.provider,
      email: "", // Will be filled after OAuth
      status: "pending",
      oauthAppId: body.oauth_app_id || null,
    });

    // Create OAuth state for CSRF protection
    await db.insert(oauthStates).values({
      id: stateId,
      projectId: auth.project.id,
      connectionId,
      redirectUri: body.redirect_uri,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 minutes
    });

    // Build callback URL
    const callbackUri = `${config.BASE_URL || `http://localhost:${config.PORT}`}/v1/oauth/callback`;

    // Generate OAuth URL
    const authUrl = provider.getAuthUrl(
      {
        clientId: oauthApp.clientId,
        clientSecret: decrypt(oauthApp.clientSecretEncrypted, config.ENCRYPTION_KEY),
        redirectUri: callbackUri,
        scopes: oauthApp.scopes,
      },
      stateId
    );

    return c.json(
      success({
        connection_id: connectionId,
        auth_url: authUrl,
        expires_in: 600, // 10 minutes
      })
    );
  }
);

// GET /v1/connections - List all connections
app.get("/", async (c) => {
  const auth = c.get("auth");

  const userConnections = await db
    .select()
    .from(connections)
    .where(eq(connections.projectId, auth.project.id));

  return c.json(
    success({
      connections: userConnections.map((conn) => ({
        id: conn.id,
        user_id: conn.userId,
        provider: conn.provider,
        email: conn.email,
        status: conn.status,
        created_at: conn.createdAt.toISOString(),
        updated_at: conn.updatedAt.toISOString(),
      })),
    })
  );
});

// GET /v1/connections/:id - Get connection status
app.get("/:id", async (c) => {
  const auth = c.get("auth");
  const connectionId = c.req.param("id");

  const [connection] = await db
    .select()
    .from(connections)
    .where(
      and(
        eq(connections.id, connectionId),
        eq(connections.projectId, auth.project.id)
      )
    )
    .limit(1);

  if (!connection) {
    throw new ApiException("connection_not_found", "Connection not found", 404);
  }

  return c.json(
    success({
      id: connection.id,
      user_id: connection.userId,
      provider: connection.provider,
      email: connection.email,
      status: connection.status,
      token_expires_at: connection.tokenExpiresAt?.toISOString(),
      created_at: connection.createdAt.toISOString(),
      updated_at: connection.updatedAt.toISOString(),
    })
  );
});

// DELETE /v1/connections/:id - Revoke connection
app.delete("/:id", requireKeyType("secret"), async (c) => {
  const auth = c.get("auth");
  const connectionId = c.req.param("id");

  const [connection] = await db
    .select()
    .from(connections)
    .where(
      and(
        eq(connections.id, connectionId),
        eq(connections.projectId, auth.project.id)
      )
    )
    .limit(1);

  if (!connection) {
    throw new ApiException("connection_not_found", "Connection not found", 404);
  }

  // Update status and clear tokens
  await db
    .update(connections)
    .set({
      status: "revoked",
      accessTokenEncrypted: null,
      refreshTokenEncrypted: null,
      updatedAt: new Date(),
    })
    .where(eq(connections.id, connectionId));

  return c.json(success({ revoked: true }));
});

export default app;
