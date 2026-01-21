/**
 * E2E Tests: OAuth Apps (White-Label)
 *
 * Tests OAuth app management for white-label branding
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

describe("E2E: OAuth Apps (White-Label)", () => {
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
    project = await createTestProject("OAuth Apps Test Project");
    client = new TestClient(serverUrl);
  });

  describe("POST /v1/oauth-apps", () => {
    it("should create a new OAuth app", async () => {
      const response = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "123456.apps.googleusercontent.com",
          client_secret: "GOCSPX-secret123",
          scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          id: expect.stringMatching(/^oauth_/),
          provider: "gmail",
          client_id: "123456.apps.googleusercontent.com",
          scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
          created_at: expect.any(String),
        },
      });

      // Should NOT return the client secret
      const data = (response.body as { data: Record<string, unknown> }).data;
      expect(data).not.toHaveProperty("client_secret");
      expect(data).not.toHaveProperty("client_secret_encrypted");
    });

    it("should use default scopes when not provided", async () => {
      const response = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "123456.apps.googleusercontent.com",
          client_secret: "GOCSPX-secret123",
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(201);
      const data = (response.body as { data: { scopes: string[] } }).data;
      expect(data.scopes.length).toBeGreaterThan(0);
      expect(data.scopes).toContain("https://www.googleapis.com/auth/gmail.readonly");
    });

    it("should reject duplicate OAuth app for same provider", async () => {
      // Create first app
      await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "first-client-id",
          client_secret: "first-secret",
        },
        { apiKey: project.secretKey }
      );

      // Try to create second app for same provider
      const response = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "second-client-id",
          client_secret: "second-secret",
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "oauth_app_exists",
        },
      });
    });

    it("should require secret key", async () => {
      const response = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "123456",
          client_secret: "secret",
        },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(403);
    });

    it("should validate required fields", async () => {
      const response = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          // Missing client_id and client_secret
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
  });

  describe("GET /v1/oauth-apps", () => {
    it("should return empty list when no apps exist", async () => {
      const response = await client.get("/v1/oauth-apps", {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          oauth_apps: [],
        },
      });
    });

    it("should list all OAuth apps for project", async () => {
      // Create a Gmail app
      await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "gmail-client-id",
          client_secret: "gmail-secret",
        },
        { apiKey: project.secretKey }
      );

      const response = await client.get("/v1/oauth-apps", {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(200);
      const body = response.body as { data: { oauth_apps: unknown[] } };
      expect(body.data.oauth_apps).toHaveLength(1);
      expect(body.data.oauth_apps[0]).toMatchObject({
        provider: "gmail",
        client_id: "gmail-client-id",
      });
    });
  });

  describe("GET /v1/oauth-apps/:id", () => {
    it("should return OAuth app details", async () => {
      // Create app
      const createResponse = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "test-client-id",
          client_secret: "test-secret",
          scopes: ["scope1", "scope2"],
        },
        { apiKey: project.secretKey }
      );

      const appId = (createResponse.body as { data: { id: string } }).data.id;

      // Get app
      const response = await client.get(`/v1/oauth-apps/${appId}`, {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          id: appId,
          provider: "gmail",
          client_id: "test-client-id",
          scopes: ["scope1", "scope2"],
        },
      });
    });

    it("should return 404 for non-existent app", async () => {
      const response = await client.get("/v1/oauth-apps/oauth_nonexistent", {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(404);
    });
  });

  describe("PUT /v1/oauth-apps/:id", () => {
    it("should update OAuth app", async () => {
      // Create app
      const createResponse = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "original-client-id",
          client_secret: "original-secret",
        },
        { apiKey: project.secretKey }
      );

      const appId = (createResponse.body as { data: { id: string } }).data.id;

      // Update app
      const response = await client.put(
        `/v1/oauth-apps/${appId}`,
        {
          client_id: "updated-client-id",
          scopes: ["new-scope"],
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          id: appId,
          client_id: "updated-client-id",
          scopes: ["new-scope"],
        },
      });
    });

    it("should allow updating client secret", async () => {
      // Create app
      const createResponse = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "test-client",
          client_secret: "old-secret",
        },
        { apiKey: project.secretKey }
      );

      const appId = (createResponse.body as { data: { id: string } }).data.id;

      // Update secret
      const response = await client.put(
        `/v1/oauth-apps/${appId}`,
        {
          client_secret: "new-secret",
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(200);
      // Secret should not be returned
      const data = (response.body as { data: Record<string, unknown> }).data;
      expect(data).not.toHaveProperty("client_secret");
    });
  });

  describe("DELETE /v1/oauth-apps/:id", () => {
    it("should delete OAuth app", async () => {
      // Create app
      const createResponse = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "to-delete",
          client_secret: "secret",
        },
        { apiKey: project.secretKey }
      );

      const appId = (createResponse.body as { data: { id: string } }).data.id;

      // Delete app
      const response = await client.delete(`/v1/oauth-apps/${appId}`, {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          deleted: true,
        },
      });

      // Verify it's gone
      const getResponse = await client.get(`/v1/oauth-apps/${appId}`, {
        apiKey: project.secretKey,
      });

      expect(getResponse.status).toBe(404);
    });

    it("should return 404 for non-existent app", async () => {
      const response = await client.delete("/v1/oauth-apps/oauth_nonexistent", {
        apiKey: project.secretKey,
      });

      expect(response.status).toBe(404);
    });
  });

  describe("White-Label OAuth Integration", () => {
    it("should use white-label OAuth app in connection flow", async () => {
      // Create OAuth app
      const createAppResponse = await client.post(
        "/v1/oauth-apps",
        {
          provider: "gmail",
          client_id: "whitelabel-client-id.apps.googleusercontent.com",
          client_secret: "whitelabel-secret",
        },
        { apiKey: project.secretKey }
      );

      const oauthAppId = (createAppResponse.body as { data: { id: string } }).data.id;

      // Create connection using the white-label app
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

      // Auth URL should contain the white-label client ID
      const authUrl = (response.body as { data: { auth_url: string } }).data.auth_url;
      expect(authUrl).toContain("client_id=whitelabel-client-id.apps.googleusercontent.com");
    });

    it("should default to managed OAuth when no app specified", async () => {
      const response = await client.post(
        "/v1/connections/create",
        {
          provider: "gmail",
          redirect_uri: "https://myapp.com/callback",
          user_id: "user_123",
          // No oauth_app_id - use managed/default
        },
        { apiKey: project.secretKey }
      );

      expect(response.status).toBe(200);

      // Should use the default Google client ID from env
      const authUrl = (response.body as { data: { auth_url: string } }).data.auth_url;
      expect(authUrl).toContain("client_id=test-google-client-id");
    });
  });
});
