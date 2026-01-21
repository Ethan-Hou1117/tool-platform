import { Hono } from "hono";
import { eq, and, gt } from "drizzle-orm";
import { db, connections, oauthApps, oauthStates } from "../db/index.js";
import { encrypt, decrypt } from "../lib/crypto.js";
import { config } from "../config.js";
import { getProvider } from "../providers/index.js";

const app = new Hono();

// GET /v1/oauth/callback - OAuth callback handler
// This is called by the OAuth provider after user authorization
app.get("/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const error = c.req.query("error");
  const errorDescription = c.req.query("error_description");

  // Handle OAuth errors
  if (error) {
    // Find the state to get redirect URI
    if (state) {
      const [oauthState] = await db
        .select()
        .from(oauthStates)
        .where(eq(oauthStates.id, state))
        .limit(1);

      if (oauthState) {
        const redirectUrl = new URL(oauthState.redirectUri);
        redirectUrl.searchParams.set("error", error);
        redirectUrl.searchParams.set(
          "error_description",
          errorDescription || "Authorization denied"
        );
        redirectUrl.searchParams.set("connection_id", oauthState.connectionId);
        return c.redirect(redirectUrl.toString());
      }
    }

    // No state - show error page
    return c.html(`
      <!DOCTYPE html>
      <html>
        <head><title>Authorization Failed</title></head>
        <body>
          <h1>Authorization Failed</h1>
          <p>${errorDescription || error || "Unknown error"}</p>
        </body>
      </html>
    `);
  }

  // Validate required parameters
  if (!code || !state) {
    return c.html(
      `
      <!DOCTYPE html>
      <html>
        <head><title>Invalid Request</title></head>
        <body>
          <h1>Invalid Request</h1>
          <p>Missing code or state parameter</p>
        </body>
      </html>
    `,
      400
    );
  }

  // Look up state
  const [oauthState] = await db
    .select()
    .from(oauthStates)
    .where(and(eq(oauthStates.id, state), gt(oauthStates.expiresAt, new Date())))
    .limit(1);

  if (!oauthState) {
    return c.html(
      `
      <!DOCTYPE html>
      <html>
        <head><title>Session Expired</title></head>
        <body>
          <h1>Session Expired</h1>
          <p>The authorization session has expired. Please try again.</p>
        </body>
      </html>
    `,
      400
    );
  }

  // Get the connection
  const [connection] = await db
    .select()
    .from(connections)
    .where(eq(connections.id, oauthState.connectionId))
    .limit(1);

  if (!connection) {
    return c.html(
      `
      <!DOCTYPE html>
      <html>
        <head><title>Connection Not Found</title></head>
        <body>
          <h1>Connection Not Found</h1>
          <p>The connection associated with this authorization was not found.</p>
        </body>
      </html>
    `,
      404
    );
  }

  // Get OAuth app configuration
  let clientId: string;
  let clientSecret: string;
  let scopes: string[];

  if (connection.oauthAppId) {
    const [oauthApp] = await db
      .select()
      .from(oauthApps)
      .where(eq(oauthApps.id, connection.oauthAppId))
      .limit(1);

    if (!oauthApp) {
      return c.html(
        `
        <!DOCTYPE html>
        <html>
          <head><title>Configuration Error</title></head>
          <body>
            <h1>Configuration Error</h1>
            <p>OAuth app configuration not found.</p>
          </body>
        </html>
      `,
        500
      );
    }

    clientId = oauthApp.clientId;
    clientSecret = decrypt(oauthApp.clientSecretEncrypted, config.ENCRYPTION_KEY);
    scopes = oauthApp.scopes;
  } else {
    // Use managed OAuth
    if (connection.provider === "gmail") {
      clientId = config.GOOGLE_CLIENT_ID!;
      clientSecret = config.GOOGLE_CLIENT_SECRET!;
      scopes = [
        "https://www.googleapis.com/auth/gmail.modify",
        "https://www.googleapis.com/auth/gmail.send",
      ];
    } else {
      clientId = config.MICROSOFT_CLIENT_ID!;
      clientSecret = config.MICROSOFT_CLIENT_SECRET!;
      scopes = ["Mail.ReadWrite", "Mail.Send", "offline_access"];
    }
  }

  const provider = getProvider(connection.provider);
  if (!provider) {
    return c.html(
      `
      <!DOCTYPE html>
      <html>
        <head><title>Provider Error</title></head>
        <body>
          <h1>Provider Error</h1>
          <p>Email provider not supported.</p>
        </body>
      </html>
    `,
      500
    );
  }

  try {
    // Exchange code for tokens
    const callbackUri = `${config.BASE_URL || `http://localhost:${config.PORT}`}/v1/oauth/callback`;

    const tokens = await provider.exchangeCodeForTokens(
      {
        clientId,
        clientSecret,
        redirectUri: callbackUri,
        scopes,
      },
      code
    );

    // Get user's email address
    const accountInfo = await provider.getAccountInfo(tokens);

    // Update connection with tokens
    await db
      .update(connections)
      .set({
        email: accountInfo.email,
        accessTokenEncrypted: encrypt(tokens.accessToken, config.ENCRYPTION_KEY),
        refreshTokenEncrypted: tokens.refreshToken
          ? encrypt(tokens.refreshToken, config.ENCRYPTION_KEY)
          : null,
        tokenExpiresAt: tokens.expiresAt,
        status: "active",
        updatedAt: new Date(),
      })
      .where(eq(connections.id, connection.id));

    // Clean up OAuth state
    await db.delete(oauthStates).where(eq(oauthStates.id, state));

    // Redirect to developer's callback with success
    const redirectUrl = new URL(oauthState.redirectUri);
    redirectUrl.searchParams.set("success", "true");
    redirectUrl.searchParams.set("connection_id", connection.id);
    redirectUrl.searchParams.set("email", accountInfo.email);

    return c.redirect(redirectUrl.toString());
  } catch (err) {
    console.error("OAuth callback error:", err);

    // Update connection status
    await db
      .update(connections)
      .set({
        status: "expired",
        updatedAt: new Date(),
      })
      .where(eq(connections.id, connection.id));

    // Redirect with error
    const redirectUrl = new URL(oauthState.redirectUri);
    redirectUrl.searchParams.set("error", "token_exchange_failed");
    redirectUrl.searchParams.set(
      "error_description",
      err instanceof Error ? err.message : "Failed to complete authorization"
    );
    redirectUrl.searchParams.set("connection_id", connection.id);

    return c.redirect(redirectUrl.toString());
  }
});

export default app;
