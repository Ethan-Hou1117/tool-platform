import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { eq, and } from "drizzle-orm";
import { db, connections } from "../db/index.js";
import { authMiddleware } from "../middleware/auth.js";
import { success, error, ApiException } from "../lib/errors.js";
import { decrypt } from "../lib/crypto.js";
import { config } from "../config.js";
import { getProvider, OAuthTokens } from "../providers/index.js";

const app = new Hono();

// Apply auth middleware to all routes
app.use("/*", authMiddleware);

// Validation schemas
const sendEmailSchema = z.object({
  connection_id: z.string(),
  to: z.array(z.string().email()),
  cc: z.array(z.string().email()).optional(),
  bcc: z.array(z.string().email()).optional(),
  subject: z.string(),
  body_text: z.string().optional(),
  body_html: z.string().optional(),
  reply_to_message_id: z.string().optional(),
});

const listEmailsSchema = z.object({
  connection_id: z.string(),
  folder: z.string().optional().default("inbox"),
  limit: z.coerce.number().min(1).max(100).optional().default(20),
  cursor: z.string().optional(),
  unread_only: z.coerce.boolean().optional().default(false),
});

const searchEmailsSchema = z.object({
  connection_id: z.string(),
  q: z.string().min(1),
  limit: z.coerce.number().min(1).max(100).optional().default(20),
  cursor: z.string().optional(),
});

// Helper to get connection and tokens
async function getConnectionWithTokens(
  connectionId: string,
  projectId: string
): Promise<{ connection: typeof connections.$inferSelect; tokens: OAuthTokens }> {
  const [connection] = await db
    .select()
    .from(connections)
    .where(
      and(eq(connections.id, connectionId), eq(connections.projectId, projectId))
    )
    .limit(1);

  if (!connection) {
    throw new ApiException("connection_not_found", "Connection not found", 404);
  }

  if (connection.status !== "active") {
    throw new ApiException(
      "connection_inactive",
      `Connection is ${connection.status}. User needs to re-authenticate.`,
      401
    );
  }

  if (!connection.accessTokenEncrypted) {
    throw new ApiException(
      "connection_no_token",
      "Connection has no access token",
      401
    );
  }

  const tokens: OAuthTokens = {
    accessToken: decrypt(connection.accessTokenEncrypted, config.ENCRYPTION_KEY),
    refreshToken: connection.refreshTokenEncrypted
      ? decrypt(connection.refreshTokenEncrypted, config.ENCRYPTION_KEY)
      : undefined,
    expiresAt: connection.tokenExpiresAt || undefined,
  };

  return { connection, tokens };
}

// POST /v1/emails/send - Send an email
app.post("/send", zValidator("json", sendEmailSchema), async (c) => {
  const auth = c.get("auth");
  const body = c.req.valid("json");

  const { connection, tokens } = await getConnectionWithTokens(
    body.connection_id,
    auth.project.id
  );

  const provider = getProvider(connection.provider);
  if (!provider) {
    throw new ApiException(
      "unsupported_provider",
      `Provider ${connection.provider} is not supported`,
      400
    );
  }

  // Validate that at least one body is provided
  if (!body.body_text && !body.body_html) {
    throw new ApiException(
      "missing_body",
      "Either body_text or body_html is required",
      400
    );
  }

  const result = await provider.sendEmail(tokens, {
    to: body.to,
    cc: body.cc,
    bcc: body.bcc,
    subject: body.subject,
    bodyText: body.body_text,
    bodyHtml: body.body_html,
    replyToMessageId: body.reply_to_message_id,
  });

  return c.json(success({ message_id: result.id }));
});

// GET /v1/emails - List emails
app.get("/", zValidator("query", listEmailsSchema), async (c) => {
  const auth = c.get("auth");
  const query = c.req.valid("query");

  const { connection, tokens } = await getConnectionWithTokens(
    query.connection_id,
    auth.project.id
  );

  const provider = getProvider(connection.provider);
  if (!provider) {
    throw new ApiException(
      "unsupported_provider",
      `Provider ${connection.provider} is not supported`,
      400
    );
  }

  const result = await provider.listEmails(tokens, {
    folder: query.folder,
    limit: query.limit,
    cursor: query.cursor,
    unreadOnly: query.unread_only,
  });

  // Transform to API format
  const emails = result.emails.map((email) => ({
    id: email.id,
    thread_id: email.threadId,
    from: email.from,
    to: email.to,
    cc: email.cc,
    bcc: email.bcc,
    subject: email.subject,
    body_text: email.bodyText,
    body_html: email.bodyHtml,
    snippet: email.snippet,
    date: email.date.toISOString(),
    is_unread: email.isUnread,
    is_starred: email.isStarred,
    labels: email.labels,
    has_attachments: email.hasAttachments,
    attachments: email.attachments.map((a) => ({
      id: a.id,
      filename: a.filename,
      mime_type: a.mimeType,
      size_bytes: a.sizeBytes,
    })),
  }));

  return c.json(
    success(
      { emails },
      { hasMore: result.hasMore, nextCursor: result.nextCursor }
    )
  );
});

// GET /v1/emails/search - Search emails
app.get("/search", zValidator("query", searchEmailsSchema), async (c) => {
  const auth = c.get("auth");
  const query = c.req.valid("query");

  const { connection, tokens } = await getConnectionWithTokens(
    query.connection_id,
    auth.project.id
  );

  const provider = getProvider(connection.provider);
  if (!provider) {
    throw new ApiException(
      "unsupported_provider",
      `Provider ${connection.provider} is not supported`,
      400
    );
  }

  const result = await provider.searchEmails(tokens, {
    query: query.q,
    limit: query.limit,
    cursor: query.cursor,
  });

  const emails = result.emails.map((email) => ({
    id: email.id,
    thread_id: email.threadId,
    from: email.from,
    to: email.to,
    subject: email.subject,
    snippet: email.snippet,
    date: email.date.toISOString(),
    is_unread: email.isUnread,
    has_attachments: email.hasAttachments,
  }));

  return c.json(
    success(
      { emails },
      { hasMore: result.hasMore, nextCursor: result.nextCursor }
    )
  );
});

// GET /v1/emails/:id - Get single email
app.get("/:id", async (c) => {
  const auth = c.get("auth");
  const messageId = c.req.param("id");
  const connectionId = c.req.query("connection_id");

  if (!connectionId) {
    throw new ApiException(
      "missing_connection_id",
      "connection_id query parameter is required",
      400
    );
  }

  const { connection, tokens } = await getConnectionWithTokens(
    connectionId,
    auth.project.id
  );

  const provider = getProvider(connection.provider);
  if (!provider) {
    throw new ApiException(
      "unsupported_provider",
      `Provider ${connection.provider} is not supported`,
      400
    );
  }

  const email = await provider.getEmail(tokens, messageId);

  return c.json(
    success({
      id: email.id,
      thread_id: email.threadId,
      from: email.from,
      to: email.to,
      cc: email.cc,
      bcc: email.bcc,
      reply_to: email.replyTo,
      subject: email.subject,
      body_text: email.bodyText,
      body_html: email.bodyHtml,
      snippet: email.snippet,
      date: email.date.toISOString(),
      is_unread: email.isUnread,
      is_starred: email.isStarred,
      labels: email.labels,
      has_attachments: email.hasAttachments,
      attachments: email.attachments.map((a) => ({
        id: a.id,
        filename: a.filename,
        mime_type: a.mimeType,
        size_bytes: a.sizeBytes,
      })),
      in_reply_to: email.inReplyTo,
      references: email.references,
    })
  );
});

// GET /v1/emails/:id/thread - Get email thread
app.get("/:id/thread", async (c) => {
  const auth = c.get("auth");
  const messageId = c.req.param("id");
  const connectionId = c.req.query("connection_id");

  if (!connectionId) {
    throw new ApiException(
      "missing_connection_id",
      "connection_id query parameter is required",
      400
    );
  }

  const { connection, tokens } = await getConnectionWithTokens(
    connectionId,
    auth.project.id
  );

  const provider = getProvider(connection.provider);
  if (!provider) {
    throw new ApiException(
      "unsupported_provider",
      `Provider ${connection.provider} is not supported`,
      400
    );
  }

  // First get the email to find its thread ID
  const email = await provider.getEmail(tokens, messageId);
  const thread = await provider.getThread(tokens, email.threadId);

  return c.json(
    success({
      id: thread.id,
      subject: thread.subject,
      snippet: thread.snippet,
      participant_count: thread.participantCount,
      message_count: thread.messageCount,
      is_unread: thread.isUnread,
      last_message_date: thread.lastMessageDate.toISOString(),
      messages: thread.messages.map((msg) => ({
        id: msg.id,
        from: msg.from,
        to: msg.to,
        cc: msg.cc,
        subject: msg.subject,
        body_text: msg.bodyText,
        body_html: msg.bodyHtml,
        snippet: msg.snippet,
        date: msg.date.toISOString(),
        is_unread: msg.isUnread,
      })),
    })
  );
});

// POST /v1/emails/:id/archive - Archive email
app.post("/:id/archive", async (c) => {
  const auth = c.get("auth");
  const messageId = c.req.param("id");
  const body = await c.req.json<{ connection_id: string }>();

  if (!body.connection_id) {
    throw new ApiException(
      "missing_connection_id",
      "connection_id is required",
      400
    );
  }

  const { connection, tokens } = await getConnectionWithTokens(
    body.connection_id,
    auth.project.id
  );

  const provider = getProvider(connection.provider);
  if (!provider) {
    throw new ApiException("unsupported_provider", `Provider not supported`, 400);
  }

  await provider.archiveEmail(tokens, messageId);
  return c.json(success({ archived: true }));
});

// POST /v1/emails/:id/trash - Move to trash
app.post("/:id/trash", async (c) => {
  const auth = c.get("auth");
  const messageId = c.req.param("id");
  const body = await c.req.json<{ connection_id: string }>();

  if (!body.connection_id) {
    throw new ApiException(
      "missing_connection_id",
      "connection_id is required",
      400
    );
  }

  const { connection, tokens } = await getConnectionWithTokens(
    body.connection_id,
    auth.project.id
  );

  const provider = getProvider(connection.provider);
  if (!provider) {
    throw new ApiException("unsupported_provider", `Provider not supported`, 400);
  }

  await provider.trashEmail(tokens, messageId);
  return c.json(success({ trashed: true }));
});

// POST /v1/emails/:id/mark-read - Mark as read
app.post("/:id/mark-read", async (c) => {
  const auth = c.get("auth");
  const messageId = c.req.param("id");
  const body = await c.req.json<{ connection_id: string }>();

  if (!body.connection_id) {
    throw new ApiException(
      "missing_connection_id",
      "connection_id is required",
      400
    );
  }

  const { connection, tokens } = await getConnectionWithTokens(
    body.connection_id,
    auth.project.id
  );

  const provider = getProvider(connection.provider);
  if (!provider) {
    throw new ApiException("unsupported_provider", `Provider not supported`, 400);
  }

  await provider.markAsRead(tokens, messageId);
  return c.json(success({ marked_read: true }));
});

// POST /v1/emails/:id/mark-unread - Mark as unread
app.post("/:id/mark-unread", async (c) => {
  const auth = c.get("auth");
  const messageId = c.req.param("id");
  const body = await c.req.json<{ connection_id: string }>();

  if (!body.connection_id) {
    throw new ApiException(
      "missing_connection_id",
      "connection_id is required",
      400
    );
  }

  const { connection, tokens } = await getConnectionWithTokens(
    body.connection_id,
    auth.project.id
  );

  const provider = getProvider(connection.provider);
  if (!provider) {
    throw new ApiException("unsupported_provider", `Provider not supported`, 400);
  }

  await provider.markAsUnread(tokens, messageId);
  return c.json(success({ marked_unread: true }));
});

export default app;
