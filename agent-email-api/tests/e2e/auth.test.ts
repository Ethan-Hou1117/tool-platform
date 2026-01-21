/**
 * E2E Tests: Authentication
 *
 * Tests API key authentication from an external client's perspective
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createTestApp } from "../app.js";
import {
  setupTestServer,
  resetDatabase,
  ensureTablesExist,
  createTestProject,
  closeTestDb,
  TestClient,
  type TestProject,
} from "../helpers.js";

describe("E2E: Authentication", () => {
  let serverUrl: string;
  let closeServer: () => Promise<void>;
  let project: TestProject;
  let client: TestClient;

  beforeAll(async () => {
    // Ensure database tables exist
    await ensureTablesExist();

    // Start test server
    const app = createTestApp();
    const server = await setupTestServer(app);
    serverUrl = server.url;
    closeServer = server.close;
  });

  afterAll(async () => {
    await closeServer();
    await closeTestDb();
  });

  beforeEach(async () => {
    await resetDatabase();
    project = await createTestProject("Auth Test Project");
    client = new TestClient(serverUrl);
  });

  describe("API Key Validation", () => {
    it("should reject requests without Authorization header", async () => {
      const response = await client.get("/v1/connections");

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "http_error",
          message: "Missing Authorization header",
        },
      });
    });

    it("should reject requests with invalid Authorization format", async () => {
      const response = await client.get("/v1/connections", {
        headers: { Authorization: "Basic invalid" },
      });

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "http_error",
          message: expect.stringContaining("Invalid Authorization header format"),
        },
      });
    });

    it("should reject requests with invalid API key prefix", async () => {
      const response = await client.get("/v1/connections", {
        apiKey: "invalid_key_format",
      });

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "http_error",
          message: expect.stringContaining("Invalid API key format"),
        },
      });
    });

    it("should reject requests with non-existent API key", async () => {
      const response = await client.get("/v1/connections", {
        apiKey: "ak_nonexistent_key_that_does_not_exist",
      });

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "http_error",
          message: "Invalid API key",
        },
      });
    });

    it("should accept requests with valid agent key (ak_)", async () => {
      const response = await client.get("/v1/connections", {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
      });
    });

    it("should accept requests with valid secret key (sk_)", async () => {
      const response = await client.get("/v1/connections", {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
      });
    });
  });

  describe("Key Type Restrictions", () => {
    it("should reject agent key on secret-only endpoints", async () => {
      // POST /v1/connections/create requires secret key
      const response = await client.post(
        "/v1/connections/create",
        {
          provider: "gmail",
          redirect_uri: "https://example.com/callback",
          user_id: "user123",
        },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "http_error",
          message: expect.stringContaining("requires a secret API key"),
        },
      });
    });

    it("should accept secret key on secret-only endpoints", async () => {
      const response = await client.post(
        "/v1/connections/create",
        {
          provider: "gmail",
          redirect_uri: "https://example.com/callback",
          user_id: "user123",
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          connection_id: expect.stringMatching(/^conn_/),
          auth_url: expect.stringContaining("accounts.google.com"),
        },
      });
    });

    it("should accept agent key on general endpoints", async () => {
      const response = await client.get("/v1/connections", {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(200);
    });

    it("should reject agent key on OAuth apps endpoints", async () => {
      const response = await client.get("/v1/oauth-apps", {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(403);
    });

    it("should accept secret key on OAuth apps endpoints", async () => {
      const response = await client.get("/v1/oauth-apps", {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(200);
    });
  });

  describe("Project Isolation", () => {
    it("should isolate data between projects", async () => {
      // Create another project
      const project2 = await createTestProject("Second Project");

      // Create a connection in project1
      const createResponse = await client.post(
        "/v1/connections/create",
        {
          provider: "gmail",
          redirect_uri: "https://example.com/callback",
          user_id: "user123",
        },
        { apiKey: project.secretKey }
      );

      const connectionId = (createResponse.body as { data: { connection_id: string } }).data.connection_id;

      // Try to access it from project2 - should not see it
      const listResponse = await client.get("/v1/connections", {
        apiKey: project2.agentKey,
      });

      expect(listResponse.status).toBe(200);
      const connections = (listResponse.body as { data: { connections: unknown[] } }).data.connections;
      expect(connections).toHaveLength(0);

      // Try to access specific connection from project2
      const getResponse = await client.get(`/v1/connections/${connectionId}`, {
        apiKey: project2.agentKey,
      });

      expect(getResponse.status).toBe(404);
    });
  });

  describe("Health and Info Endpoints (No Auth Required)", () => {
    it("should allow access to health endpoint without auth", async () => {
      const response = await client.get("/health");

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        status: "healthy",
      });
    });

    it("should allow access to root endpoint without auth", async () => {
      const response = await client.get("/");

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        name: "Agent Email API",
      });
    });
  });
});
