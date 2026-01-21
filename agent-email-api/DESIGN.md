# Agent Email API - Design Document

## Overview

A simple, agent-friendly REST API for email operations with managed OAuth.

## Core Philosophy

1. **Agent-First**: Responses are optimized for LLM consumption, not human UIs
2. **Curl-Friendly**: No SDKs, no complex protocols - just HTTP
3. **OAuth-Invisible**: Developers never touch OAuth flows directly
4. **Provider-Agnostic**: One API, multiple email providers

---

## API Design

### Authentication

Every request uses a simple Bearer token:
```bash
curl -H "Authorization: Bearer <agent_api_key>" \
  https://api.agentemail.dev/v1/emails
```

**Two types of keys:**
- `ak_*` - Agent API keys (for making email operations)
- `sk_*` - Secret keys (for managing OAuth connections)

---

### Core Endpoints

#### 1. Email Operations

```
# Send an email
POST /v1/emails/send
{
  "to": ["recipient@example.com"],
  "subject": "Hello",
  "body": "Plain text or HTML",
  "reply_to_message_id": "optional_thread_id"
}

# List emails (inbox, sent, etc.)
GET /v1/emails?folder=inbox&limit=20&unread_only=true

# Search emails
GET /v1/emails/search?q=from:john subject:meeting

# Get single email
GET /v1/emails/{message_id}

# Get email thread
GET /v1/emails/{message_id}/thread

# Manage email
POST /v1/emails/{message_id}/archive
POST /v1/emails/{message_id}/trash
POST /v1/emails/{message_id}/mark-read
POST /v1/emails/{message_id}/labels
```

#### 2. Connection Management

```
# Create a connection URL (user clicks this to OAuth)
POST /v1/connections/create
{
  "provider": "gmail",
  "redirect_uri": "https://yourapp.com/callback",
  "user_id": "your_internal_user_id"
}
Returns: { "auth_url": "https://...", "connection_id": "conn_xxx" }

# Check connection status
GET /v1/connections/{connection_id}

# List all connections
GET /v1/connections

# Revoke connection
DELETE /v1/connections/{connection_id}
```

#### 3. Webhooks (Optional)

```
# Register webhook for new emails
POST /v1/webhooks
{
  "connection_id": "conn_xxx",
  "url": "https://yourapp.com/webhook",
  "events": ["email.received", "email.sent"]
}
```

---

## Response Format

All responses are agent-optimized:

```json
{
  "success": true,
  "data": {
    "emails": [
      {
        "id": "msg_abc123",
        "from": "sender@example.com",
        "to": ["you@example.com"],
        "subject": "Meeting tomorrow",
        "body_text": "Plain text version...",
        "body_html": "<html>...",
        "date": "2024-01-15T10:30:00Z",
        "is_unread": true,
        "labels": ["inbox", "important"],
        "thread_id": "thread_xyz",
        "has_attachments": true,
        "attachments": [
          {
            "id": "att_123",
            "filename": "report.pdf",
            "mime_type": "application/pdf",
            "size_bytes": 102400
          }
        ]
      }
    ]
  },
  "pagination": {
    "has_more": true,
    "next_cursor": "cursor_abc"
  }
}
```

**Error format:**
```json
{
  "success": false,
  "error": {
    "code": "invalid_connection",
    "message": "The email connection has expired. User needs to re-authenticate.",
    "action_required": "redirect_user_to_oauth",
    "auth_url": "https://..."
  }
}
```

---

## White-Label OAuth

### How it works:

1. **Developer registers their OAuth app** with Google/Microsoft
2. **Developer provides us their OAuth credentials** (client_id, client_secret)
3. **We handle the OAuth flow** using their credentials
4. **Users see developer's brand** during OAuth, not ours

### Configuration:

```
POST /v1/oauth-apps
{
  "provider": "gmail",
  "client_id": "xxx.apps.googleusercontent.com",
  "client_secret": "xxx",
  "scopes": ["gmail.readonly", "gmail.send"]
}
```

### Or use our managed OAuth:

For developers who don't want to create their own OAuth app, we provide a shared app (with our branding shown to users).

---

## Deployment Options

### Option 1: Managed Service
- `https://api.agentemail.dev`
- We handle everything
- Usage-based pricing

### Option 2: Self-Hosted
```bash
docker run -d \
  -e DATABASE_URL=postgres://... \
  -e ENCRYPTION_KEY=... \
  -p 3000:3000 \
  agentemail/api
```

---

## Database Schema (Core)

```sql
-- API keys
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  key_prefix TEXT NOT NULL,  -- "ak_" or "sk_"
  name TEXT,
  created_at TIMESTAMP
);

-- OAuth apps (white-label)
CREATE TABLE oauth_apps (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  provider TEXT NOT NULL,  -- gmail, outlook
  client_id TEXT NOT NULL,
  client_secret_encrypted TEXT NOT NULL,
  scopes TEXT[],
  created_at TIMESTAMP
);

-- Email connections (user -> email account)
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,  -- developer's user ID
  provider TEXT NOT NULL,
  email TEXT NOT NULL,
  access_token_encrypted TEXT,
  refresh_token_encrypted TEXT,
  token_expires_at TIMESTAMP,
  status TEXT,  -- active, expired, revoked
  created_at TIMESTAMP
);

-- Webhooks
CREATE TABLE webhooks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  connection_id TEXT,
  url TEXT NOT NULL,
  events TEXT[],
  secret TEXT NOT NULL,
  created_at TIMESTAMP
);
```

---

## Security Considerations

1. **Token Encryption**: All OAuth tokens encrypted at rest with AES-256-GCM
2. **Key Rotation**: Support for rotating encryption keys
3. **Rate Limiting**: Per-key rate limits
4. **Audit Logging**: All operations logged
5. **Token Refresh**: Automatic refresh before expiry

---

## Provider Support (v1)

- Gmail (Google Workspace + personal)
- Outlook (Microsoft 365 + personal)

### Future:
- Yahoo Mail
- IMAP/SMTP (any provider)
- Apple Mail (iCloud)
