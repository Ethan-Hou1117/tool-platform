/**
 * E2E Tests: Email Operations
 *
 * Tests email CRUD operations from an external client's perspective
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createTestApp, mockGmailProvider } from "../app.js";
import {
  setupTestServer,
  resetDatabase,
  ensureTablesExist,
  createTestProject,
  createTestConnection,
  closeTestDb,
  TestClient,
  type TestProject,
} from "../helpers.js";
import { TokenExpiredError, RateLimitError } from "../../src/providers/types.js";

describe("E2E: Email Operations", () => {
  let serverUrl: string;
  let closeServer: () => Promise<void>;
  let project: TestProject;
  let client: TestClient;
  let connectionId: string;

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
    project = await createTestProject("Email Test Project");
    client = new TestClient(serverUrl);

    // Create an active connection with tokens for email tests
    connectionId = await createTestConnection(project.id, "user_123", {
      email: "test@gmail.com",
      status: "active",
      withTokens: true,
    });
  });

  describe("POST /v1/emails/send", () => {
    it("should send an email successfully", async () => {
      const response = await client.post(
        "/v1/emails/send",
        {
          connection_id: connectionId,
          to: ["recipient@example.com"],
          subject: "Test Email",
          body_text: "This is a test email body",
        },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          message_id: expect.any(String),
        },
      });

      // Verify provider was called correctly
      const sendCall = mockGmailProvider.calls.find((c) => c.method === "sendEmail");
      expect(sendCall).toBeDefined();
      expect(sendCall?.args[1]).toMatchObject({
        to: ["recipient@example.com"],
        subject: "Test Email",
        bodyText: "This is a test email body",
      });
    });

    it("should send HTML email", async () => {
      const response = await client.post(
        "/v1/emails/send",
        {
          connection_id: connectionId,
          to: ["recipient@example.com"],
          subject: "HTML Email",
          body_html: "<h1>Hello</h1><p>This is HTML</p>",
        },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);

      const sendCall = mockGmailProvider.calls.find((c) => c.method === "sendEmail");
      expect(sendCall?.args[1]).toMatchObject({
        bodyHtml: "<h1>Hello</h1><p>This is HTML</p>",
      });
    });

    it("should send to multiple recipients", async () => {
      const response = await client.post(
        "/v1/emails/send",
        {
          connection_id: connectionId,
          to: ["one@example.com", "two@example.com"],
          cc: ["cc@example.com"],
          bcc: ["bcc@example.com"],
          subject: "Multi-recipient Email",
          body_text: "Hello everyone",
        },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);

      const sendCall = mockGmailProvider.calls.find((c) => c.method === "sendEmail");
      expect(sendCall?.args[1]).toMatchObject({
        to: ["one@example.com", "two@example.com"],
        cc: ["cc@example.com"],
        bcc: ["bcc@example.com"],
      });
    });

    it("should send reply to thread", async () => {
      const response = await client.post(
        "/v1/emails/send",
        {
          connection_id: connectionId,
          to: ["recipient@example.com"],
          subject: "Re: Original Thread",
          body_text: "This is a reply",
          reply_to_message_id: "original_msg_123",
        },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);

      const sendCall = mockGmailProvider.calls.find((c) => c.method === "sendEmail");
      expect(sendCall?.args[1]).toMatchObject({
        replyToMessageId: "original_msg_123",
      });
    });

    it("should reject email without body", async () => {
      const response = await client.post(
        "/v1/emails/send",
        {
          connection_id: connectionId,
          to: ["recipient@example.com"],
          subject: "No Body Email",
          // No body_text or body_html
        },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "missing_body",
        },
      });
    });

    it("should reject invalid email addresses", async () => {
      const response = await client.post(
        "/v1/emails/send",
        {
          connection_id: connectionId,
          to: ["not-an-email"],
          subject: "Test",
          body_text: "Test",
        },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(400);
    });

    it("should reject inactive connection", async () => {
      // Create a revoked connection
      const revokedConnectionId = await createTestConnection(project.id, "user_revoked", {
        status: "revoked",
      });

      const response = await client.post(
        "/v1/emails/send",
        {
          connection_id: revokedConnectionId,
          to: ["recipient@example.com"],
          subject: "Test",
          body_text: "Test",
        },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "connection_inactive",
        },
      });
    });
  });

  describe("GET /v1/emails", () => {
    it("should list emails from inbox", async () => {
      const response = await client.get(
        `/v1/emails?connection_id=${connectionId}&folder=inbox`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          emails: expect.arrayContaining([
            expect.objectContaining({
              id: expect.any(String),
              from: expect.any(Object),
              to: expect.any(Array),
              subject: expect.any(String),
            }),
          ]),
        },
        pagination: {
          has_more: false,
        },
      });

      // Verify provider call
      const listCall = mockGmailProvider.calls.find((c) => c.method === "listEmails");
      expect(listCall?.args[1]).toMatchObject({
        folder: "inbox",
      });
    });

    it("should filter unread emails only", async () => {
      const response = await client.get(
        `/v1/emails?connection_id=${connectionId}&unread_only=true`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);

      const listCall = mockGmailProvider.calls.find((c) => c.method === "listEmails");
      expect(listCall?.args[1]).toMatchObject({
        unreadOnly: true,
      });
    });

    it("should paginate results", async () => {
      // Configure mock to return pagination
      mockGmailProvider.mockResponses.listEmails = {
        emails: [],
        hasMore: true,
        nextCursor: "cursor_abc123",
      };

      const response = await client.get(
        `/v1/emails?connection_id=${connectionId}&limit=10`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        pagination: {
          has_more: true,
          next_cursor: "cursor_abc123",
        },
      });
    });

    it("should require connection_id", async () => {
      const response = await client.get("/v1/emails", {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(400);
    });
  });

  describe("GET /v1/emails/search", () => {
    it("should search emails", async () => {
      const response = await client.get(
        `/v1/emails/search?connection_id=${connectionId}&q=from:john+subject:meeting`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          emails: expect.any(Array),
        },
      });

      const searchCall = mockGmailProvider.calls.find((c) => c.method === "searchEmails");
      expect(searchCall?.args[1]).toMatchObject({
        query: "from:john subject:meeting",
      });
    });

    it("should require search query", async () => {
      const response = await client.get(
        `/v1/emails/search?connection_id=${connectionId}`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(400);
    });
  });

  describe("GET /v1/emails/:id", () => {
    it("should get single email", async () => {
      const response = await client.get(
        `/v1/emails/msg_test123?connection_id=${connectionId}`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          id: "msg_test123",
          from: expect.any(Object),
          to: expect.any(Array),
          subject: expect.any(String),
          body_text: expect.any(String),
          body_html: expect.any(String),
          date: expect.any(String),
          is_unread: expect.any(Boolean),
          attachments: expect.any(Array),
        },
      });
    });

    it("should require connection_id", async () => {
      const response = await client.get("/v1/emails/msg_123", {
        apiKey: project.agentKey,
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "missing_connection_id",
        },
      });
    });
  });

  describe("GET /v1/emails/:id/thread", () => {
    it("should get email thread", async () => {
      const response = await client.get(
        `/v1/emails/msg_test123/thread?connection_id=${connectionId}`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          id: expect.any(String),
          subject: expect.any(String),
          messages: expect.any(Array),
          message_count: expect.any(Number),
          participant_count: expect.any(Number),
        },
      });
    });
  });

  describe("POST /v1/emails/:id/archive", () => {
    it("should archive email", async () => {
      const response = await client.post(
        "/v1/emails/msg_123/archive",
        { connection_id: connectionId },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          archived: true,
        },
      });

      expect(mockGmailProvider.calls).toContainEqual(
        expect.objectContaining({
          method: "archiveEmail",
          args: expect.arrayContaining(["msg_123"]),
        })
      );
    });
  });

  describe("POST /v1/emails/:id/trash", () => {
    it("should move email to trash", async () => {
      const response = await client.post(
        "/v1/emails/msg_123/trash",
        { connection_id: connectionId },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          trashed: true,
        },
      });

      expect(mockGmailProvider.calls).toContainEqual(
        expect.objectContaining({
          method: "trashEmail",
        })
      );
    });
  });

  describe("POST /v1/emails/:id/mark-read", () => {
    it("should mark email as read", async () => {
      const response = await client.post(
        "/v1/emails/msg_123/mark-read",
        { connection_id: connectionId },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          marked_read: true,
        },
      });
    });
  });

  describe("POST /v1/emails/:id/mark-unread", () => {
    it("should mark email as unread", async () => {
      const response = await client.post(
        "/v1/emails/msg_123/mark-unread",
        { connection_id: connectionId },
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
        data: {
          marked_unread: true,
        },
      });
    });
  });

  describe("Error Handling", () => {
    it("should handle token expired error", async () => {
      mockGmailProvider.mockErrors.listEmails = new TokenExpiredError("gmail");

      const response = await client.get(
        `/v1/emails?connection_id=${connectionId}`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "token_expired",
          action_required: "refresh_token_or_reauth",
        },
      });
    });

    it("should handle rate limit error", async () => {
      mockGmailProvider.mockErrors.listEmails = new RateLimitError("gmail", 60);

      const response = await client.get(
        `/v1/emails?connection_id=${connectionId}`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(429);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "rate_limit",
          retry_after: 60,
        },
      });
    });

    it("should handle connection not found", async () => {
      const response = await client.get(
        "/v1/emails?connection_id=conn_nonexistent",
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({
        success: false,
        error: {
          code: "connection_not_found",
        },
      });
    });
  });

  describe("Response Format (Agent-Optimized)", () => {
    it("should use snake_case in responses", async () => {
      const response = await client.get(
        `/v1/emails/msg_test123?connection_id=${connectionId}`,
        { apiKey: project.agentKey }
      );

      expect(response.status).toBe(200);
      const data = (response.body as { data: Record<string, unknown> }).data;

      // Should use snake_case
      expect(data).toHaveProperty("thread_id");
      expect(data).toHaveProperty("body_text");
      expect(data).toHaveProperty("body_html");
      expect(data).toHaveProperty("is_unread");
      expect(data).toHaveProperty("is_starred");
      expect(data).toHaveProperty("has_attachments");

      // Should NOT use camelCase
      expect(data).not.toHaveProperty("threadId");
      expect(data).not.toHaveProperty("bodyText");
      expect(data).not.toHaveProperty("isUnread");
    });

    it("should include consistent success field", async () => {
      // Success case
      const successResponse = await client.get(
        `/v1/emails?connection_id=${connectionId}`,
        { apiKey: project.agentKey }
      );
      expect(successResponse.body).toHaveProperty("success", true);

      // Error case
      const errorResponse = await client.get("/v1/emails", {
        apiKey: project.agentKey,
      });
      expect(errorResponse.body).toHaveProperty("success", false);
    });

    it("should include pagination info when applicable", async () => {
      const response = await client.get(
        `/v1/emails?connection_id=${connectionId}`,
        { apiKey: project.agentKey }
      );

      expect(response.body).toHaveProperty("pagination");
      expect((response.body as { pagination: { has_more: boolean } }).pagination).toHaveProperty("has_more");
    });
  });
});
