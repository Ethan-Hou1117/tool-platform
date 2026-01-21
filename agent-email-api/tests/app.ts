/**
 * Test application factory
 *
 * Creates a test instance of the API with optional mock providers
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { errorHandler, success } from "../src/lib/errors.js";
import type { EmailProvider, OAuthTokens, ListEmailsOptions, SendEmailOptions, SearchEmailsOptions, Email, EmailThread, OAuthConfig } from "../src/providers/types.js";

// Import routes
import emailsRouter from "../src/routes/emails.js";
import connectionsRouter from "../src/routes/connections.js";
import oauthRouter from "../src/routes/oauth.js";
import oauthAppsRouter from "../src/routes/oauth-apps.js";

// Mock email data
const mockEmail: Email = {
  id: "msg_test123",
  threadId: "thread_test123",
  from: { email: "sender@example.com", name: "Test Sender" },
  to: [{ email: "recipient@example.com", name: "Test Recipient" }],
  subject: "Test Email Subject",
  bodyText: "This is the plain text body",
  bodyHtml: "<p>This is the HTML body</p>",
  snippet: "This is the plain text...",
  date: new Date("2024-01-15T10:30:00Z"),
  isUnread: true,
  isStarred: false,
  labels: ["INBOX"],
  hasAttachments: false,
  attachments: [],
};

// Mock Gmail provider for testing
export class MockGmailProvider implements EmailProvider {
  readonly name = "Gmail";
  readonly id = "gmail" as const;

  // Track calls for assertions
  public calls: { method: string; args: unknown[] }[] = [];

  // Configurable responses
  public mockResponses: {
    sendEmail?: { id: string };
    listEmails?: { emails: Email[]; hasMore: boolean; nextCursor?: string };
    getEmail?: Email;
    getThread?: EmailThread;
    searchEmails?: { emails: Email[]; hasMore: boolean; nextCursor?: string };
    accountInfo?: { email: string; name?: string };
  } = {};

  // Configurable errors
  public mockErrors: {
    [key: string]: Error;
  } = {};

  private recordCall(method: string, ...args: unknown[]) {
    this.calls.push({ method, args });
  }

  private checkError(method: string) {
    if (this.mockErrors[method]) {
      throw this.mockErrors[method];
    }
  }

  reset() {
    this.calls = [];
    this.mockResponses = {};
    this.mockErrors = {};
  }

  getAuthUrl(config: OAuthConfig, state: string): string {
    this.recordCall("getAuthUrl", config, state);
    return `https://accounts.google.com/o/oauth2/v2/auth?state=${state}&client_id=${config.clientId}`;
  }

  async exchangeCodeForTokens(config: OAuthConfig, code: string): Promise<OAuthTokens> {
    this.recordCall("exchangeCodeForTokens", config, code);
    this.checkError("exchangeCodeForTokens");
    return {
      accessToken: "mock-access-token",
      refreshToken: "mock-refresh-token",
      expiresAt: new Date(Date.now() + 3600 * 1000),
      scope: config.scopes.join(" "),
    };
  }

  async refreshAccessToken(config: OAuthConfig, refreshToken: string): Promise<OAuthTokens> {
    this.recordCall("refreshAccessToken", config, refreshToken);
    this.checkError("refreshAccessToken");
    return {
      accessToken: "mock-refreshed-access-token",
      refreshToken,
      expiresAt: new Date(Date.now() + 3600 * 1000),
    };
  }

  async listEmails(tokens: OAuthTokens, options: ListEmailsOptions) {
    this.recordCall("listEmails", tokens, options);
    this.checkError("listEmails");
    return this.mockResponses.listEmails || {
      emails: [mockEmail],
      hasMore: false,
    };
  }

  async getEmail(tokens: OAuthTokens, messageId: string): Promise<Email> {
    this.recordCall("getEmail", tokens, messageId);
    this.checkError("getEmail");
    return this.mockResponses.getEmail || { ...mockEmail, id: messageId };
  }

  async getThread(tokens: OAuthTokens, threadId: string): Promise<EmailThread> {
    this.recordCall("getThread", tokens, threadId);
    this.checkError("getThread");
    return this.mockResponses.getThread || {
      id: threadId,
      subject: mockEmail.subject,
      snippet: mockEmail.snippet,
      messages: [mockEmail],
      participantCount: 2,
      messageCount: 1,
      isUnread: true,
      lastMessageDate: mockEmail.date,
    };
  }

  async searchEmails(tokens: OAuthTokens, options: SearchEmailsOptions) {
    this.recordCall("searchEmails", tokens, options);
    this.checkError("searchEmails");
    return this.mockResponses.searchEmails || {
      emails: [mockEmail],
      hasMore: false,
    };
  }

  async sendEmail(tokens: OAuthTokens, options: SendEmailOptions): Promise<{ id: string }> {
    this.recordCall("sendEmail", tokens, options);
    this.checkError("sendEmail");
    return this.mockResponses.sendEmail || { id: "msg_sent_123" };
  }

  async archiveEmail(tokens: OAuthTokens, messageId: string): Promise<void> {
    this.recordCall("archiveEmail", tokens, messageId);
    this.checkError("archiveEmail");
  }

  async trashEmail(tokens: OAuthTokens, messageId: string): Promise<void> {
    this.recordCall("trashEmail", tokens, messageId);
    this.checkError("trashEmail");
  }

  async markAsRead(tokens: OAuthTokens, messageId: string): Promise<void> {
    this.recordCall("markAsRead", tokens, messageId);
    this.checkError("markAsRead");
  }

  async markAsUnread(tokens: OAuthTokens, messageId: string): Promise<void> {
    this.recordCall("markAsUnread", tokens, messageId);
    this.checkError("markAsUnread");
  }

  async starEmail(tokens: OAuthTokens, messageId: string): Promise<void> {
    this.recordCall("starEmail", tokens, messageId);
    this.checkError("starEmail");
  }

  async unstarEmail(tokens: OAuthTokens, messageId: string): Promise<void> {
    this.recordCall("unstarEmail", tokens, messageId);
    this.checkError("unstarEmail");
  }

  async listLabels(tokens: OAuthTokens) {
    this.recordCall("listLabels", tokens);
    this.checkError("listLabels");
    return [
      { id: "INBOX", name: "INBOX" },
      { id: "SENT", name: "SENT" },
      { id: "TRASH", name: "TRASH" },
    ];
  }

  async addLabels(tokens: OAuthTokens, messageId: string, labelIds: string[]): Promise<void> {
    this.recordCall("addLabels", tokens, messageId, labelIds);
    this.checkError("addLabels");
  }

  async removeLabels(tokens: OAuthTokens, messageId: string, labelIds: string[]): Promise<void> {
    this.recordCall("removeLabels", tokens, messageId, labelIds);
    this.checkError("removeLabels");
  }

  async downloadAttachment(tokens: OAuthTokens, messageId: string, attachmentId: string) {
    this.recordCall("downloadAttachment", tokens, messageId, attachmentId);
    this.checkError("downloadAttachment");
    return {
      data: Buffer.from("test attachment content"),
      filename: "test.txt",
      mimeType: "text/plain",
    };
  }

  async getAccountInfo(tokens: OAuthTokens) {
    this.recordCall("getAccountInfo", tokens);
    this.checkError("getAccountInfo");
    return this.mockResponses.accountInfo || { email: "test@gmail.com", name: "Test User" };
  }
}

// Create mock provider instance
export const mockGmailProvider = new MockGmailProvider();

// Override the provider registry for tests
import * as providers from "../src/providers/index.js";

// Patch getProvider to return mock
const originalGetProvider = providers.getProvider;
(providers as { getProvider: typeof originalGetProvider }).getProvider = (providerId: string) => {
  if (providerId === "gmail") {
    return mockGmailProvider;
  }
  return originalGetProvider(providerId);
};

export function createTestApp(): Hono {
  const app = new Hono();

  // Minimal middleware for testing
  app.use("*", cors({ origin: "*" }));

  // Health check
  app.get("/health", (c) => {
    return c.json({ status: "healthy" });
  });

  // API info
  app.get("/", (c) => {
    return c.json({
      name: "Agent Email API",
      version: "0.1.0-test",
    });
  });

  // Mount routes
  app.route("/v1/emails", emailsRouter);
  app.route("/v1/connections", connectionsRouter);
  app.route("/v1/oauth", oauthRouter);
  app.route("/v1/oauth-apps", oauthAppsRouter);

  // Error handler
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

  return app;
}
