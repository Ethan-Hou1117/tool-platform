/**
 * Email Provider Abstraction Types
 *
 * All email providers implement this interface, allowing the API
 * to work identically across Gmail, Outlook, etc.
 */

export interface EmailAddress {
  email: string;
  name?: string;
}

export interface EmailAttachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface Email {
  id: string;
  threadId: string;
  from: EmailAddress;
  to: EmailAddress[];
  cc?: EmailAddress[];
  bcc?: EmailAddress[];
  replyTo?: EmailAddress;
  subject: string;
  bodyText?: string;
  bodyHtml?: string;
  snippet: string; // Short preview
  date: Date;
  isUnread: boolean;
  isStarred: boolean;
  labels: string[];
  hasAttachments: boolean;
  attachments: EmailAttachment[];
  inReplyTo?: string; // Message ID this is replying to
  references?: string[]; // Thread message IDs
}

export interface EmailThread {
  id: string;
  subject: string;
  snippet: string;
  messages: Email[];
  participantCount: number;
  messageCount: number;
  isUnread: boolean;
  lastMessageDate: Date;
}

export interface SendEmailOptions {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText?: string;
  bodyHtml?: string;
  replyToMessageId?: string; // For threading
  attachments?: {
    filename: string;
    content: Buffer | string;
    mimeType: string;
  }[];
}

export interface ListEmailsOptions {
  folder?: string; // 'inbox', 'sent', 'drafts', 'trash', 'all'
  limit?: number;
  cursor?: string;
  unreadOnly?: boolean;
  query?: string; // Provider-specific search query
}

export interface ListEmailsResult {
  emails: Email[];
  nextCursor?: string;
  hasMore: boolean;
}

export interface SearchEmailsOptions {
  query: string;
  limit?: number;
  cursor?: string;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  scope?: string;
}

export interface OAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string[];
}

/**
 * Email Provider Interface
 *
 * Each provider (Gmail, Outlook) implements this interface
 */
export interface EmailProvider {
  readonly name: string;
  readonly id: "gmail" | "outlook";

  // OAuth
  getAuthUrl(config: OAuthConfig, state: string): string;
  exchangeCodeForTokens(config: OAuthConfig, code: string): Promise<OAuthTokens>;
  refreshAccessToken(
    config: OAuthConfig,
    refreshToken: string
  ): Promise<OAuthTokens>;

  // Email operations (all require tokens)
  listEmails(tokens: OAuthTokens, options: ListEmailsOptions): Promise<ListEmailsResult>;
  getEmail(tokens: OAuthTokens, messageId: string): Promise<Email>;
  getThread(tokens: OAuthTokens, threadId: string): Promise<EmailThread>;
  searchEmails(
    tokens: OAuthTokens,
    options: SearchEmailsOptions
  ): Promise<ListEmailsResult>;

  sendEmail(tokens: OAuthTokens, options: SendEmailOptions): Promise<{ id: string }>;

  // Email management
  archiveEmail(tokens: OAuthTokens, messageId: string): Promise<void>;
  trashEmail(tokens: OAuthTokens, messageId: string): Promise<void>;
  markAsRead(tokens: OAuthTokens, messageId: string): Promise<void>;
  markAsUnread(tokens: OAuthTokens, messageId: string): Promise<void>;
  starEmail(tokens: OAuthTokens, messageId: string): Promise<void>;
  unstarEmail(tokens: OAuthTokens, messageId: string): Promise<void>;

  // Labels/folders
  listLabels(tokens: OAuthTokens): Promise<{ id: string; name: string }[]>;
  addLabels(tokens: OAuthTokens, messageId: string, labelIds: string[]): Promise<void>;
  removeLabels(tokens: OAuthTokens, messageId: string, labelIds: string[]): Promise<void>;

  // Attachments
  downloadAttachment(
    tokens: OAuthTokens,
    messageId: string,
    attachmentId: string
  ): Promise<{ data: Buffer; filename: string; mimeType: string }>;

  // Account info
  getAccountInfo(tokens: OAuthTokens): Promise<{ email: string; name?: string }>;
}

/**
 * Error types for consistent error handling
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly provider: string,
    public readonly statusCode?: number,
    public readonly retryable: boolean = false
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export class TokenExpiredError extends ProviderError {
  constructor(provider: string) {
    super("Access token has expired", "token_expired", provider, 401, true);
    this.name = "TokenExpiredError";
  }
}

export class InvalidTokenError extends ProviderError {
  constructor(provider: string) {
    super("Access token is invalid", "invalid_token", provider, 401, false);
    this.name = "InvalidTokenError";
  }
}

export class RateLimitError extends ProviderError {
  constructor(
    provider: string,
    public readonly retryAfter?: number
  ) {
    super("Rate limit exceeded", "rate_limit", provider, 429, true);
    this.name = "RateLimitError";
  }
}

export class NotFoundError extends ProviderError {
  constructor(provider: string, resource: string) {
    super(`${resource} not found`, "not_found", provider, 404, false);
    this.name = "NotFoundError";
  }
}
