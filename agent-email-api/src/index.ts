import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { timing } from "hono/timing";
import { secureHeaders } from "hono/secure-headers";

import { config } from "./config.js";
import { errorHandler, success } from "./lib/errors.js";

// Routes
import emailsRouter from "./routes/emails.js";
import connectionsRouter from "./routes/connections.js";
import oauthRouter from "./routes/oauth.js";
import oauthAppsRouter from "./routes/oauth-apps.js";

const app = new Hono();

// Global middleware
app.use("*", logger());
app.use("*", timing());
app.use("*", secureHeaders());
app.use(
  "*",
  cors({
    origin: "*", // Configure appropriately for production
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  })
);

// Health check (no auth required)
app.get("/health", (c) => {
  return c.json({
    status: "healthy",
    version: "0.1.0",
    timestamp: new Date().toISOString(),
  });
});

// API info (no auth required)
app.get("/", (c) => {
  return c.json({
    name: "Agent Email API",
    version: "0.1.0",
    docs: "https://github.com/your-org/agent-email-api",
    endpoints: {
      emails: "/v1/emails",
      connections: "/v1/connections",
      oauth_apps: "/v1/oauth-apps",
      oauth_callback: "/v1/oauth/callback",
    },
  });
});

// Mount v1 API routes
app.route("/v1/emails", emailsRouter);
app.route("/v1/connections", connectionsRouter);
app.route("/v1/oauth", oauthRouter);
app.route("/v1/oauth-apps", oauthAppsRouter);

// Global error handler
app.onError(errorHandler);

// 404 handler
app.notFound((c) => {
  return c.json(
    {
      success: false,
      error: {
        code: "not_found",
        message: `Route ${c.req.method} ${c.req.path} not found`,
      },
    },
    404
  );
});

// Start server
const port = config.PORT;
const host = config.HOST;

console.log(`
╔════════════════════════════════════════════════════════════╗
║                    Agent Email API                        ║
╠════════════════════════════════════════════════════════════╣
║  Server starting...                                        ║
║  Host: ${host.padEnd(52)}║
║  Port: ${String(port).padEnd(52)}║
║  Environment: ${config.NODE_ENV.padEnd(45)}║
╚════════════════════════════════════════════════════════════╝
`);

serve({
  fetch: app.fetch,
  port,
  hostname: host,
});

console.log(`Server running at http://${host}:${port}`);
