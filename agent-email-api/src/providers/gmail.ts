import {
  EmailProvider,
  OAuthConfig,
  OAuthTokens,
  ListEmailsOptions,
  ListEmailsResult,
  SendEmailOptions,
  Email,
  EmailThread,
  SearchEmailsOptions,
  EmailAddress,
  EmailAttachment,
  TokenExpiredError,
  InvalidTokenError,
  RateLimitError,
  NotFoundError,
  ProviderError,
} from "./types.js";

const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1";
const GOOGLE_OAUTH_BASE = "https://accounts.google.com/o/oauth2/v2";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export class GmailProvider implements EmailProvider {
  readonly name = "Gmail";
  readonly id = "gmail" as const;

  getAuthUrl(config: OAuthConfig, state: string): string {
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: config.scopes.join(" "),
      state,
      access_type: "offline",
      prompt: "consent", // Force consent to get refresh token
    });
    return `${GOOGLE_OAUTH_BASE}/auth?${params}`;
  }

  async exchangeCodeForTokens(
    config: OAuthConfig,
    code: string
  ): Promise<OAuthTokens> {
    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new ProviderError(
        error.error_description || "Failed to exchange code for tokens",
        "oauth_error",
        this.id,
        response.status
      );
    }

    const data = await response.json();
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: new Date(Date.now() + data.expires_in * 1000),
      scope: data.scope,
    };
  }

  async refreshAccessToken(
    config: OAuthConfig,
    refreshToken: string
  ): Promise<OAuthTokens> {
    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: "refresh_token",
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      if (error.error === "invalid_grant") {
        throw new InvalidTokenError(this.id);
      }
      throw new ProviderError(
        error.error_description || "Failed to refresh token",
        "oauth_error",
        this.id,
        response.status
      );
    }

    const data = await response.json();
    return {
      accessToken: data.access_token,
      refreshToken: refreshToken, // Keep the same refresh token
      expiresAt: new Date(Date.now() + data.expires_in * 1000),
      scope: data.scope,
    };
  }

  async listEmails(
    tokens: OAuthTokens,
    options: ListEmailsOptions
  ): Promise<ListEmailsResult> {
    const params = new URLSearchParams();
    params.set("maxResults", String(options.limit || 20));

    if (options.cursor) {
      params.set("pageToken", options.cursor);
    }

    // Build query based on folder
    const queryParts: string[] = [];
    if (options.folder && options.folder !== "all") {
      const labelMap: Record<string, string> = {
        inbox: "in:inbox",
        sent: "in:sent",
        drafts: "in:drafts",
        trash: "in:trash",
        spam: "in:spam",
        starred: "is:starred",
      };
      if (labelMap[options.folder]) {
        queryParts.push(labelMap[options.folder]);
      } else {
        queryParts.push(`label:${options.folder}`);
      }
    }

    if (options.unreadOnly) {
      queryParts.push("is:unread");
    }

    if (options.query) {
      queryParts.push(options.query);
    }

    if (queryParts.length > 0) {
      params.set("q", queryParts.join(" "));
    }

    const listResponse = await this.request(
      tokens,
      `/users/me/messages?${params}`
    );

    if (!listResponse.messages || listResponse.messages.length === 0) {
      return { emails: [], hasMore: false };
    }

    // Fetch full message details in parallel
    const emails = await Promise.all(
      listResponse.messages.map((msg: { id: string }) =>
        this.getEmail(tokens, msg.id)
      )
    );

    return {
      emails,
      nextCursor: listResponse.nextPageToken,
      hasMore: !!listResponse.nextPageToken,
    };
  }

  async getEmail(tokens: OAuthTokens, messageId: string): Promise<Email> {
    const data = await this.request(
      tokens,
      `/users/me/messages/${messageId}?format=full`
    );
    return this.parseMessage(data);
  }

  async getThread(tokens: OAuthTokens, threadId: string): Promise<EmailThread> {
    const data = await this.request(
      tokens,
      `/users/me/threads/${threadId}?format=full`
    );

    const messages = data.messages.map((msg: unknown) => this.parseMessage(msg));
    const firstMessage = messages[0];
    const lastMessage = messages[messages.length - 1];

    return {
      id: threadId,
      subject: firstMessage.subject,
      snippet: lastMessage.snippet,
      messages,
      participantCount: this.countParticipants(messages),
      messageCount: messages.length,
      isUnread: messages.some((m: Email) => m.isUnread),
      lastMessageDate: lastMessage.date,
    };
  }

  async searchEmails(
    tokens: OAuthTokens,
    options: SearchEmailsOptions
  ): Promise<ListEmailsResult> {
    return this.listEmails(tokens, {
      query: options.query,
      limit: options.limit,
      cursor: options.cursor,
    });
  }

  async sendEmail(
    tokens: OAuthTokens,
    options: SendEmailOptions
  ): Promise<{ id: string }> {
    const message = this.buildMimeMessage(options);
    const encodedMessage = Buffer.from(message).toString("base64url");

    const endpoint = options.replyToMessageId
      ? `/users/me/messages/send?threadId=${options.replyToMessageId}`
      : "/users/me/messages/send";

    const data = await this.request(tokens, endpoint, {
      method: "POST",
      body: JSON.stringify({ raw: encodedMessage }),
    });

    return { id: data.id };
  }

  async archiveEmail(tokens: OAuthTokens, messageId: string): Promise<void> {
    await this.request(tokens, `/users/me/messages/${messageId}/modify`, {
      method: "POST",
      body: JSON.stringify({ removeLabelIds: ["INBOX"] }),
    });
  }

  async trashEmail(tokens: OAuthTokens, messageId: string): Promise<void> {
    await this.request(tokens, `/users/me/messages/${messageId}/trash`, {
      method: "POST",
    });
  }

  async markAsRead(tokens: OAuthTokens, messageId: string): Promise<void> {
    await this.request(tokens, `/users/me/messages/${messageId}/modify`, {
      method: "POST",
      body: JSON.stringify({ removeLabelIds: ["UNREAD"] }),
    });
  }

  async markAsUnread(tokens: OAuthTokens, messageId: string): Promise<void> {
    await this.request(tokens, `/users/me/messages/${messageId}/modify`, {
      method: "POST",
      body: JSON.stringify({ addLabelIds: ["UNREAD"] }),
    });
  }

  async starEmail(tokens: OAuthTokens, messageId: string): Promise<void> {
    await this.request(tokens, `/users/me/messages/${messageId}/modify`, {
      method: "POST",
      body: JSON.stringify({ addLabelIds: ["STARRED"] }),
    });
  }

  async unstarEmail(tokens: OAuthTokens, messageId: string): Promise<void> {
    await this.request(tokens, `/users/me/messages/${messageId}/modify`, {
      method: "POST",
      body: JSON.stringify({ removeLabelIds: ["STARRED"] }),
    });
  }

  async listLabels(
    tokens: OAuthTokens
  ): Promise<{ id: string; name: string }[]> {
    const data = await this.request(tokens, "/users/me/labels");
    return data.labels.map((label: { id: string; name: string }) => ({
      id: label.id,
      name: label.name,
    }));
  }

  async addLabels(
    tokens: OAuthTokens,
    messageId: string,
    labelIds: string[]
  ): Promise<void> {
    await this.request(tokens, `/users/me/messages/${messageId}/modify`, {
      method: "POST",
      body: JSON.stringify({ addLabelIds: labelIds }),
    });
  }

  async removeLabels(
    tokens: OAuthTokens,
    messageId: string,
    labelIds: string[]
  ): Promise<void> {
    await this.request(tokens, `/users/me/messages/${messageId}/modify`, {
      method: "POST",
      body: JSON.stringify({ removeLabelIds: labelIds }),
    });
  }

  async downloadAttachment(
    tokens: OAuthTokens,
    messageId: string,
    attachmentId: string
  ): Promise<{ data: Buffer; filename: string; mimeType: string }> {
    // First get the message to find attachment metadata
    const message = await this.getEmail(tokens, messageId);
    const attachment = message.attachments.find((a) => a.id === attachmentId);

    if (!attachment) {
      throw new NotFoundError(this.id, "Attachment");
    }

    const data = await this.request(
      tokens,
      `/users/me/messages/${messageId}/attachments/${attachmentId}`
    );

    return {
      data: Buffer.from(data.data, "base64url"),
      filename: attachment.filename,
      mimeType: attachment.mimeType,
    };
  }

  async getAccountInfo(
    tokens: OAuthTokens
  ): Promise<{ email: string; name?: string }> {
    const data = await this.request(tokens, "/users/me/profile");
    return { email: data.emailAddress };
  }

  // Private helper methods

  private async request(
    tokens: OAuthTokens,
    endpoint: string,
    options: RequestInit = {}
  ): Promise<Record<string, unknown>> {
    const url = endpoint.startsWith("http")
      ? endpoint
      : `${GMAIL_API_BASE}${endpoint}`;

    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
        "Content-Type": "application/json",
        ...options.headers,
      },
    });

    if (!response.ok) {
      await this.handleErrorResponse(response);
    }

    return response.json();
  }

  private async handleErrorResponse(response: Response): Promise<never> {
    const error = await response.json().catch(() => ({})) as Record<string, unknown>;
    const errorObj = error.error as Record<string, unknown> | undefined;
    const message = (errorObj?.message as string) || "Unknown error";
    const status = (errorObj?.code as number) || response.status;

    if (status === 401) {
      if (message.includes("expired")) {
        throw new TokenExpiredError(this.id);
      }
      throw new InvalidTokenError(this.id);
    }

    if (status === 404) {
      throw new NotFoundError(this.id, "Resource");
    }

    if (status === 429) {
      const retryAfter = parseInt(response.headers.get("Retry-After") || "60");
      throw new RateLimitError(this.id, retryAfter);
    }

    throw new ProviderError(message, "api_error", this.id, status);
  }

  private parseMessage(data: Record<string, unknown>): Email {
    const headers = (data.payload as Record<string, unknown>)?.headers as
      | { name: string; value: string }[]
      | undefined;
    const getHeader = (name: string) =>
      headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;

    const labelIds = (data.labelIds as string[]) || [];
    const payload = data.payload as Record<string, unknown>;

    return {
      id: data.id as string,
      threadId: data.threadId as string,
      from: this.parseEmailAddress(getHeader("From") || ""),
      to: this.parseEmailAddresses(getHeader("To") || ""),
      cc: getHeader("Cc")
        ? this.parseEmailAddresses(getHeader("Cc")!)
        : undefined,
      bcc: getHeader("Bcc")
        ? this.parseEmailAddresses(getHeader("Bcc")!)
        : undefined,
      replyTo: getHeader("Reply-To")
        ? this.parseEmailAddress(getHeader("Reply-To")!)
        : undefined,
      subject: getHeader("Subject") || "(no subject)",
      bodyText: this.extractBody(payload, "text/plain"),
      bodyHtml: this.extractBody(payload, "text/html"),
      snippet: (data.snippet as string) || "",
      date: new Date(parseInt(data.internalDate as string)),
      isUnread: labelIds.includes("UNREAD"),
      isStarred: labelIds.includes("STARRED"),
      labels: labelIds.filter(
        (l) => !["UNREAD", "STARRED", "IMPORTANT"].includes(l)
      ),
      hasAttachments: this.hasAttachments(payload),
      attachments: this.extractAttachments(payload),
      inReplyTo: getHeader("In-Reply-To"),
      references: getHeader("References")?.split(/\s+/),
    };
  }

  private parseEmailAddress(str: string): EmailAddress {
    const match = str.match(/^(?:"?([^"]*)"?\s)?<?([^>]+)>?$/);
    if (match) {
      return { name: match[1]?.trim(), email: match[2].trim() };
    }
    return { email: str.trim() };
  }

  private parseEmailAddresses(str: string): EmailAddress[] {
    return str
      .split(",")
      .map((s) => this.parseEmailAddress(s.trim()))
      .filter((a) => a.email);
  }

  private extractBody(
    payload: Record<string, unknown>,
    mimeType: string
  ): string | undefined {
    if ((payload.mimeType as string) === mimeType && payload.body) {
      const body = payload.body as Record<string, unknown>;
      const data = body.data as string | undefined;
      if (data) {
        return Buffer.from(data, "base64url").toString("utf8");
      }
    }

    const parts = payload.parts as Record<string, unknown>[] | undefined;
    if (parts) {
      for (const part of parts) {
        const result = this.extractBody(part, mimeType);
        if (result) return result;
      }
    }

    return undefined;
  }

  private hasAttachments(payload: Record<string, unknown>): boolean {
    const parts = payload.parts as Record<string, unknown>[] | undefined;
    if (!parts) return false;
    return parts.some(
      (part) =>
        (part.filename as string | undefined) &&
        (part.filename as string).length > 0
    );
  }

  private extractAttachments(
    payload: Record<string, unknown>
  ): EmailAttachment[] {
    const attachments: EmailAttachment[] = [];
    const parts = payload.parts as Record<string, unknown>[] | undefined;
    if (!parts) return attachments;

    for (const part of parts) {
      const filename = part.filename as string | undefined;
      if (filename && filename.length > 0) {
        const body = part.body as Record<string, unknown>;
        attachments.push({
          id: body.attachmentId as string,
          filename,
          mimeType: part.mimeType as string,
          sizeBytes: (body.size as number) || 0,
        });
      }
    }

    return attachments;
  }

  private countParticipants(messages: Email[]): number {
    const participants = new Set<string>();
    for (const msg of messages) {
      participants.add(msg.from.email);
      msg.to.forEach((t) => participants.add(t.email));
      msg.cc?.forEach((c) => participants.add(c.email));
    }
    return participants.size;
  }

  private buildMimeMessage(options: SendEmailOptions): string {
    const boundary = `----=_Part_${Date.now()}`;
    const lines: string[] = [];

    lines.push(`To: ${options.to.join(", ")}`);
    if (options.cc) lines.push(`Cc: ${options.cc.join(", ")}`);
    if (options.bcc) lines.push(`Bcc: ${options.bcc.join(", ")}`);
    lines.push(`Subject: ${options.subject}`);
    lines.push("MIME-Version: 1.0");

    if (options.attachments && options.attachments.length > 0) {
      lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
      lines.push("");
      lines.push(`--${boundary}`);
    }

    if (options.bodyHtml && options.bodyText) {
      const altBoundary = `----=_Alt_${Date.now()}`;
      lines.push(
        `Content-Type: multipart/alternative; boundary="${altBoundary}"`
      );
      lines.push("");
      lines.push(`--${altBoundary}`);
      lines.push("Content-Type: text/plain; charset=UTF-8");
      lines.push("");
      lines.push(options.bodyText);
      lines.push(`--${altBoundary}`);
      lines.push("Content-Type: text/html; charset=UTF-8");
      lines.push("");
      lines.push(options.bodyHtml);
      lines.push(`--${altBoundary}--`);
    } else if (options.bodyHtml) {
      lines.push("Content-Type: text/html; charset=UTF-8");
      lines.push("");
      lines.push(options.bodyHtml);
    } else {
      lines.push("Content-Type: text/plain; charset=UTF-8");
      lines.push("");
      lines.push(options.bodyText || "");
    }

    if (options.attachments) {
      for (const att of options.attachments) {
        lines.push(`--${boundary}`);
        lines.push(`Content-Type: ${att.mimeType}; name="${att.filename}"`);
        lines.push("Content-Transfer-Encoding: base64");
        lines.push(
          `Content-Disposition: attachment; filename="${att.filename}"`
        );
        lines.push("");
        const content =
          typeof att.content === "string"
            ? Buffer.from(att.content)
            : att.content;
        lines.push(content.toString("base64"));
      }
      lines.push(`--${boundary}--`);
    }

    return lines.join("\r\n");
  }
}

export const gmailProvider = new GmailProvider();
