import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import * as schema from "../src/db/schema.js";
import { generateId, generateApiKey, encrypt } from "../src/lib/crypto.js";

// Test database connection
let testDb: ReturnType<typeof drizzle> | null = null;
let testClient: ReturnType<typeof postgres> | null = null;

export function getTestDb() {
  if (!testDb) {
    const connectionString = process.env.DATABASE_URL!;
    testClient = postgres(connectionString);
    testDb = drizzle(testClient, { schema });
  }
  return testDb;
}

export async function closeTestDb() {
  if (testClient) {
    await testClient.end();
    testClient = null;
    testDb = null;
  }
}

// Test server management
interface TestServer {
  url: string;
  close: () => Promise<void>;
}

export async function setupTestServer(app: Hono): Promise<TestServer> {
  return new Promise((resolve) => {
    const server = serve({
      fetch: app.fetch,
      port: 0, // Random available port
      hostname: "127.0.0.1",
    }, (info) => {
      const url = `http://127.0.0.1:${info.port}`;
      resolve({
        url,
        close: async () => {
          server.close();
        },
      });
    });
  });
}

// Database utilities
export async function resetDatabase() {
  const db = getTestDb();

  // Delete in correct order due to foreign keys
  await db.delete(schema.webhookDeliveries);
  await db.delete(schema.webhooks);
  await db.delete(schema.oauthStates);
  await db.delete(schema.connections);
  await db.delete(schema.oauthApps);
  await db.delete(schema.apiKeys);
  await db.delete(schema.projects);
}

export async function ensureTablesExist() {
  const db = getTestDb();

  // Create tables if they don't exist (simplified version)
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW() NOT NULL,
      updated_at TIMESTAMP DEFAULT NOW() NOT NULL
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      key_hash TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      type TEXT NOT NULL,
      name TEXT,
      last_used_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW() NOT NULL,
      revoked_at TIMESTAMP
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS oauth_apps (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      provider TEXT NOT NULL,
      client_id TEXT NOT NULL,
      client_secret_encrypted TEXT NOT NULL,
      scopes TEXT[] NOT NULL,
      redirect_uri TEXT,
      created_at TIMESTAMP DEFAULT NOW() NOT NULL,
      updated_at TIMESTAMP DEFAULT NOW() NOT NULL
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS connections (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      user_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      email TEXT NOT NULL,
      access_token_encrypted TEXT,
      refresh_token_encrypted TEXT,
      token_expires_at TIMESTAMP,
      status TEXT NOT NULL DEFAULT 'pending',
      oauth_app_id TEXT REFERENCES oauth_apps(id),
      metadata TEXT,
      created_at TIMESTAMP DEFAULT NOW() NOT NULL,
      updated_at TIMESTAMP DEFAULT NOW() NOT NULL
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS oauth_states (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      connection_id TEXT NOT NULL REFERENCES connections(id),
      redirect_uri TEXT NOT NULL,
      expires_at TIMESTAMP NOT NULL,
      created_at TIMESTAMP DEFAULT NOW() NOT NULL
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      connection_id TEXT REFERENCES connections(id),
      url TEXT NOT NULL,
      events TEXT[] NOT NULL,
      secret TEXT NOT NULL,
      enabled BOOLEAN DEFAULT TRUE NOT NULL,
      created_at TIMESTAMP DEFAULT NOW() NOT NULL,
      updated_at TIMESTAMP DEFAULT NOW() NOT NULL
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id TEXT PRIMARY KEY,
      webhook_id TEXT NOT NULL REFERENCES webhooks(id),
      event TEXT NOT NULL,
      payload TEXT NOT NULL,
      response_status TEXT,
      response_body TEXT,
      attempted_at TIMESTAMP DEFAULT NOW() NOT NULL,
      success BOOLEAN NOT NULL
    )
  `);
}

// Test data factories
export interface TestProject {
  id: string;
  name: string;
  agentKey: string;
  agentKeyId: string;
  secretKey: string;
  secretKeyId: string;
}

export async function createTestProject(name = "Test Project"): Promise<TestProject> {
  const db = getTestDb();
  const projectId = generateId("proj");

  // Create project
  await db.insert(schema.projects).values({
    id: projectId,
    name,
  });

  // Create agent key
  const agentKeyData = generateApiKey("agent");
  const agentKeyId = generateId("key");
  await db.insert(schema.apiKeys).values({
    id: agentKeyId,
    projectId,
    keyHash: agentKeyData.hash,
    keyPrefix: agentKeyData.prefix,
    type: "agent",
    name: "Test Agent Key",
  });

  // Create secret key
  const secretKeyData = generateApiKey("secret");
  const secretKeyId = generateId("key");
  await db.insert(schema.apiKeys).values({
    id: secretKeyId,
    projectId,
    keyHash: secretKeyData.hash,
    keyPrefix: secretKeyData.prefix,
    type: "secret",
    name: "Test Secret Key",
  });

  return {
    id: projectId,
    name,
    agentKey: agentKeyData.key,
    agentKeyId,
    secretKey: secretKeyData.key,
    secretKeyId,
  };
}

export async function createTestOAuthApp(
  projectId: string,
  provider = "gmail"
): Promise<string> {
  const db = getTestDb();
  const oauthAppId = generateId("oauth");

  await db.insert(schema.oauthApps).values({
    id: oauthAppId,
    projectId,
    provider,
    clientId: "test-client-id",
    clientSecretEncrypted: encrypt("test-client-secret", process.env.ENCRYPTION_KEY!),
    scopes: ["https://www.googleapis.com/auth/gmail.modify"],
  });

  return oauthAppId;
}

export async function createTestConnection(
  projectId: string,
  userId: string,
  options: {
    provider?: string;
    email?: string;
    status?: string;
    withTokens?: boolean;
    oauthAppId?: string | null;
  } = {}
): Promise<string> {
  const db = getTestDb();
  const connectionId = generateId("conn");
  const encryptionKey = process.env.ENCRYPTION_KEY!;

  await db.insert(schema.connections).values({
    id: connectionId,
    projectId,
    userId,
    provider: options.provider || "gmail",
    email: options.email || "test@example.com",
    status: options.status || "active",
    accessTokenEncrypted: options.withTokens
      ? encrypt("test-access-token", encryptionKey)
      : null,
    refreshTokenEncrypted: options.withTokens
      ? encrypt("test-refresh-token", encryptionKey)
      : null,
    tokenExpiresAt: options.withTokens
      ? new Date(Date.now() + 3600 * 1000)
      : null,
    oauthAppId: options.oauthAppId,
  });

  return connectionId;
}

// HTTP client for tests
export class TestClient {
  constructor(
    private baseUrl: string,
    private apiKey?: string
  ) {}

  private async request(
    method: string,
    path: string,
    options: {
      body?: unknown;
      headers?: Record<string, string>;
      apiKey?: string;
    } = {}
  ): Promise<{ status: number; body: unknown; headers: Headers }> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...options.headers,
    };

    const key = options.apiKey || this.apiKey;
    if (key) {
      headers["Authorization"] = `Bearer ${key}`;
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });

    const body = await response.json().catch(() => null);

    return {
      status: response.status,
      body,
      headers: response.headers,
    };
  }

  get(path: string, options?: { headers?: Record<string, string>; apiKey?: string }) {
    return this.request("GET", path, options);
  }

  post(path: string, body?: unknown, options?: { headers?: Record<string, string>; apiKey?: string }) {
    return this.request("POST", path, { body, ...options });
  }

  put(path: string, body?: unknown, options?: { headers?: Record<string, string>; apiKey?: string }) {
    return this.request("PUT", path, { body, ...options });
  }

  delete(path: string, options?: { headers?: Record<string, string>; apiKey?: string }) {
    return this.request("DELETE", path, options);
  }
}
