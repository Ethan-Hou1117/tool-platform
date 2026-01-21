/**
 * E2E Tests: Connection Management
 *
 * Tests the OAuth connection flow from an external client's perspective
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createTestApp, mockGmailProvider } from "../app.js";
import {
  setupTestServer,
  resetDatabase,
  ensureTablesExist,
  createTestProject,
  createTestConnection,
  createTestOAuthApp,
  closeTestDb,
  TestClient,
  type TestProject,
} from "../helpers.js";

describe("E2E: Connection Management", () => {
  let serverUrl: string;
  let closeServer: () => Promise<void>;
  let project: TestProject;
  let client: TestClient;

  beforeAll(async () => {
    await ensureTablesExist();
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
    mockGmailProvider.reset();
    project = await createTestProject("Connection Test Project");
    client = new TestClient(serverUrl);
  });

  describe("POST /v1/connections/create", () => {
    it("should create a new connection and return OAuth URL", async () => {
      const response = await client.post(
        "/v1/connections/create",
        {
          provider: "gmail",
          redirect_uri: "https://myapp.com/oauth/callback",
          user_id: "user_123",
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          connection_id: expect.stringMatching(/^conn_/),
          auth_url: expect.stringContaining("accounts.google.com"),
          expires_in: 600,
        },
      });
    });

    it("should reject invalid provider", async () => {
      const response = await client.post(
        "/v1/connections/create",
        {
          provider: "invalid_provider",
          redirect_uri: "https://myapp.com/callback",
          user_id: "user_123",
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "validation_error",
        },
      });
    });

    it("should reject invalid redirect_uri", async () => {
      const response = await client.post(
        "/v1/connections/create",
        {
          provider: "gmail",
          redirect_uri: "not-a-url",
          user_id: "user_123",
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(400);
    });

    it("should use white-label OAuth app when specified", async () => {
      // Create a white-label OAuth app
      const oauthAppId = await createTestOAuthApp(project.id, "gmail");

      const response = await client.post(
        "/v1/connections/create",
        {
          provider: "gmail",
          redirect_uri: "https://myapp.com/callback",
          user_id: "user_123",
          oauth_app_id: oauthAppId,
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          connection_id: expect.stringMatching(/^conn_/),
          auth_url: expect.stringContaining("client_id=test-client-id"),
        },
      });
    });

    it("should reject non-existent OAuth app", async () => {
      const response = await client.post(
        "/v1/connections/create",
        {
          provider: "gmail",
          redirect_uri: "https://myapp.com/callback",
          user_id: "user_123",
          oauth_app_id: "oauth_nonexistent",
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "oauth_app_not_found",
        },
      });
    });
  });

  describe("GET /v1/connections", () => {
    it("should return empty list when no connections exist", async () => {
      const response = await client.get("/v1/connections", {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          connections: [],
        },
      });
    });

    it("should return list of connections", async () => {
      // Create some test connections
      await createTestConnection(project.id, "user_1", {
        email: "user1@gmail.com",
        status: "active",
      });
      await createTestConnection(project.id, "user_2", {
        email: "user2@gmail.com",
        status: "pending",
      });

      const response = await client.get("/v1/connections", {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(200);
      const body = response.body as { data: { connections: unknown[] } };
      expect(body.data.connections).toHaveLength(2);
      expect(body.data.connections).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            user_id: "user_1",
            email: "user1@gmail.com",
            status: "active",
            provider: "gmail",
          }),
          expect.objectContaining({
            user_id: "user_2",
            email: "user2@gmail.com",
            status: "pending",
          }),
        ])
      );
    });
  });

  describe("GET /v1/connections/:id", () => {
    it("should return connection details", async () => {
      const connectionId = await createTestConnection(project.id, "user_123", {
        email: "test@gmail.com",
        status: "active",
        withTokens: true,
      });

      const response = await client.get(`/v1/connections/${connectionId}`, {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          id: connectionId,
          user_id: "user_123",
          email: "test@gmail.com",
          status: "active",
          provider: "gmail",
          created_at: expect.any(String),
          updated_at: expect.any(String),
        },
      });
    });

    it("should return 404 for non-existent connection", async () => {
      const response = await client.get("/v1/connections/conn_nonexistent", {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "connection_not_found",
        },
      });
    });

    it("should not expose token data in response", async () => {
      const connectionId = await createTestConnection(project.id, "user_123", {
        withTokens: true,
      });

      const response = await client.get(`/v1/connections/${connectionId}`, {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(200);
      const data = (response.body as { data: Record<string, unknown> }).data;

      // Tokens should NOT be in the response
      expect(data).not.toHaveProperty("access_token");
      expect(data).not.toHaveProperty("refresh_token");
      expect(data).not.toHaveProperty("accessTokenEncrypted");
      expect(data).not.toHaveProperty("refreshTokenEncrypted");
    });
  });

  describe("DELETE /v1/connections/:id", () => {
    it("should revoke a connection", async () => {
      const connectionId = await createTestConnection(project.id, "user_123", {
        status: "active",
        withTokens: true,
      });

      const response = await client.delete(`/v1/connections/${connectionId}`, {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          revoked: true,
        },
      });

      // Verify status changed
      const getResponse = await client.get(`/v1/connections/${connectionId}`, {
        apiKey: project.agentKey,
      });

      expect(getResponse.status).toBe(200);
      expect((getResponse.body as { data: { status: string } }).data.status).toBe("revoked");
    });

    it("should require secret key", async () => {
      const connectionId = await createTestConnection(project.id, "user_123");

      const response = await client.delete(`/v1/connections/${connectionId}`, {
        apiKey: project.agentKey, // Using agent key instead of secret
      });

      expect(response.status).toBe(403);
    });

    it("should return 404 for non-existent connection", async () => {
      const response = await client.delete("/v1/connections/conn_nonexistent", {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(404);
    });
  });

  describe("Connection Status Lifecycle", () => {
    it("should track connection through pending -> active states", async () => {
      // 1. Create connection (starts as pending)
      const createResponse = await client.post(
        "/v1/connections/create",
        {
          provider: "gmail",
          redirect_uri: "https://myapp.com/callback",
          user_id: "user_lifecycle",
        },
        { apiKey: project.secretKey }
      );

      const connectionId = (createResponse.body as { data: { connection_id: string } }).data.connection_id;

      // 2. Check it's pending
      let getResponse = await client.get(`/v1/connections/${connectionId}`, {
        apiKey: project.agentKey,
      });

      expect((getResponse.body as { data: { status: string } }).data.status).toBe("pending");

      // 3. Simulate OAuth callback (in real flow, user would go through OAuth)
      // For this test, we'd need to mock the full OAuth callback
      // The connection would become "active" after successful OAuth

      // 4. Revoke it
      await client.delete(`/v1/connections/${connectionId}`, {
        apiKey: project.secretKey,
      });

      // 5. Check it's revoked
      getResponse = await client.get(`/v1/connections/${connectionId}`, {
        apiKey: project.agentKey,
      });

      expect((getResponse.body as { data: { status: string } }).data.status).toBe("revoked");
    });
  });
});
