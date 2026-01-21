import { pgTable, text, timestamp, boolean, index } from "drizzle-orm/pg-core";

// Projects (developer accounts)
export const projects = pgTable("projects", {
  id: text("id").primaryKey(), // proj_xxx
  name: text("name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// API Keys
export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(), // key_xxx
    projectId: text("project_id")
      .references(() => projects.id)
      .notNull(),
    keyHash: text("key_hash").notNull(), // SHA-256 hash of the key
    keyPrefix: text("key_prefix").notNull(), // First 8 chars for identification
    type: text("type").notNull(), // 'agent' (ak_) or 'secret' (sk_)
    name: text("name"),
    lastUsedAt: timestamp("last_used_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    revokedAt: timestamp("revoked_at"),
  },
  (table) => [
    index("api_keys_project_idx").on(table.projectId),
    index("api_keys_hash_idx").on(table.keyHash),
  ]
);

// OAuth Apps (white-label configuration)
export const oauthApps = pgTable(
  "oauth_apps",
  {
    id: text("id").primaryKey(), // oauth_xxx
    projectId: text("project_id")
      .references(() => projects.id)
      .notNull(),
    provider: text("provider").notNull(), // 'gmail', 'outlook'
    clientId: text("client_id").notNull(),
    clientSecretEncrypted: text("client_secret_encrypted").notNull(),
    scopes: text("scopes").array().notNull(),
    redirectUri: text("redirect_uri"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("oauth_apps_project_provider_idx").on(table.projectId, table.provider),
  ]
);

// Email Connections (user email accounts)
export const connections = pgTable(
  "connections",
  {
    id: text("id").primaryKey(), // conn_xxx
    projectId: text("project_id")
      .references(() => projects.id)
      .notNull(),
    userId: text("user_id").notNull(), // Developer's internal user ID
    provider: text("provider").notNull(), // 'gmail', 'outlook'
    email: text("email").notNull(), // The connected email address
    accessTokenEncrypted: text("access_token_encrypted"),
    refreshTokenEncrypted: text("refresh_token_encrypted"),
    tokenExpiresAt: timestamp("token_expires_at"),
    status: text("status").notNull().default("pending"), // 'pending', 'active', 'expired', 'revoked'
    oauthAppId: text("oauth_app_id").references(() => oauthApps.id),
    metadata: text("metadata"), // JSON string for provider-specific data
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("connections_project_user_idx").on(table.projectId, table.userId),
    index("connections_email_idx").on(table.email),
    index("connections_status_idx").on(table.status),
  ]
);

// Pending OAuth flows (temporary state during OAuth)
export const oauthStates = pgTable("oauth_states", {
  id: text("id").primaryKey(), // state parameter
  projectId: text("project_id")
    .references(() => projects.id)
    .notNull(),
  connectionId: text("connection_id")
    .references(() => connections.id)
    .notNull(),
  redirectUri: text("redirect_uri").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Webhooks
export const webhooks = pgTable(
  "webhooks",
  {
    id: text("id").primaryKey(), // whk_xxx
    projectId: text("project_id")
      .references(() => projects.id)
      .notNull(),
    connectionId: text("connection_id").references(() => connections.id), // null = all connections
    url: text("url").notNull(),
    events: text("events").array().notNull(), // ['email.received', 'email.sent']
    secret: text("secret").notNull(), // For webhook signature verification
    enabled: boolean("enabled").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("webhooks_project_idx").on(table.projectId)]
);

// Webhook delivery attempts (for debugging)
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: text("id").primaryKey(),
    webhookId: text("webhook_id")
      .references(() => webhooks.id)
      .notNull(),
    event: text("event").notNull(),
    payload: text("payload").notNull(), // JSON
    responseStatus: text("response_status"),
    responseBody: text("response_body"),
    attemptedAt: timestamp("attempted_at").defaultNow().notNull(),
    success: boolean("success").notNull(),
  },
  (table) => [index("webhook_deliveries_webhook_idx").on(table.webhookId)]
);

// Type exports
export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;
export type OAuthApp = typeof oauthApps.$inferSelect;
export type NewOAuthApp = typeof oauthApps.$inferInsert;
export type Connection = typeof connections.$inferSelect;
export type NewConnection = typeof connections.$inferInsert;
export type Webhook = typeof webhooks.$inferSelect;
export type NewWebhook = typeof webhooks.$inferInsert;
