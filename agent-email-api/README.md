# Agent Email API

A simple, agent-friendly REST API for email operations with managed OAuth. No MCP, no complex protocols - just HTTP.

## Why?

Building email tools for AI agents is painful:
- MCP is complex and hard to use
- OAuth flows are tedious to implement
- Every email provider has different APIs
- Existing solutions aren't designed for agents

This API solves all of that with:
- **Simple REST** - Just `curl` it
- **Managed OAuth** - We handle the complexity
- **White-label OAuth** - Use your own branding (optional)
- **Agent-optimized responses** - Designed for LLM consumption
- **Self-hostable** - Run it yourself or use our hosted service

---

## Deployment Options

### Option 1: Cloud Hosted (Recommended)

Use our managed service at `https://api.agentemail.dev` - we handle everything.

**Authentication modes:**

| Mode | Description | Best For |
|------|-------------|----------|
| **Hosted Auth** (Default) | Users see "Agent Email" branding during OAuth | Quick setup, prototyping |
| **White-Label Auth** | Users see YOUR brand during OAuth | Production apps, enterprise |

#### Getting Started with Cloud Hosted

```bash
# 1. Sign up and get your API keys
# Visit https://agentemail.dev/signup

# 2. Create a connection for your user (uses hosted auth by default)
curl -X POST https://api.agentemail.dev/v1/connections/create \
  -H "Authorization: Bearer sk_your_secret_key" \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "gmail",
    "redirect_uri": "https://yourapp.com/callback",
    "user_id": "your_user_123"
  }'

# Response:
# {
#   "success": true,
#   "data": {
#     "connection_id": "conn_xxx",
#     "auth_url": "https://accounts.google.com/...",
#     "expires_in": 600
#   }
# }

# 3. Redirect your user to auth_url
# 4. After they authorize, they're redirected to your callback
# 5. Start making API calls!

curl https://api.agentemail.dev/v1/emails?connection_id=conn_xxx \
  -H "Authorization: Bearer ak_your_agent_key"
```

#### White-Label Auth (Cloud)

Want users to see YOUR brand instead of ours? Register your own OAuth app:

```bash
# Register your Google OAuth credentials
curl -X POST https://api.agentemail.dev/v1/oauth-apps \
  -H "Authorization: Bearer sk_your_secret_key" \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "gmail",
    "client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com",
    "client_secret": "YOUR_CLIENT_SECRET"
  }'

# Now use it when creating connections
curl -X POST https://api.agentemail.dev/v1/connections/create \
  -H "Authorization: Bearer sk_your_secret_key" \
  -d '{
    "provider": "gmail",
    "redirect_uri": "https://yourapp.com/callback",
    "user_id": "user_123",
    "oauth_app_id": "oauth_xxx"
  }'
```

---

### Option 2: Self-Hosted

Run the API on your own infrastructure for complete control.

#### Quick Start with Docker

```bash
# Clone the repo
git clone https://github.com/your-org/agent-email-api
cd agent-email-api

# Set up environment
cp .env.example .env
# Edit .env - you MUST set:
# - DATABASE_URL
# - ENCRYPTION_KEY (32+ characters)
# - GOOGLE_CLIENT_ID (see OAuth setup below)
# - GOOGLE_CLIENT_SECRET

# Start everything
docker-compose up -d

# Seed database with test API keys
docker-compose exec api npm run db:seed
```

#### Manual Setup

```bash
npm install
cp .env.example .env
# Configure .env

npm run db:push        # Create database tables
npm run db:seed        # Create test API keys
npm run dev            # Start development server
```

#### Setting Up Google OAuth (Required for Self-Hosted)

You need to create a Google Cloud OAuth application. We provide a script to automate this:

```bash
# Prerequisites: gcloud CLI installed and authenticated
# Run our setup script
./scripts/setup-google-oauth.sh

# This will:
# 1. Create a new GCP project (or use existing)
# 2. Enable Gmail API
# 3. Create OAuth consent screen
# 4. Create OAuth credentials
# 5. Output the CLIENT_ID and CLIENT_SECRET for your .env
```

Or set it up manually - see [Manual OAuth Setup](#manual-oauth-setup) below.

---

## API Overview

### Authentication

Every request uses a simple Bearer token:

```bash
curl -H "Authorization: Bearer ak_your_api_key" \
  https://api.agentemail.dev/v1/emails
```

**Two types of API keys:**

| Key Type | Prefix | Use For |
|----------|--------|---------|
| Agent Key | `ak_*` | Email operations (read, send, search) |
| Secret Key | `sk_*` | Connection management, OAuth apps |

---

### Core Endpoints

#### Send Email

```bash
curl -X POST https://api.agentemail.dev/v1/emails/send \
  -H "Authorization: Bearer ak_xxx" \
  -H "Content-Type: application/json" \
  -d '{
    "connection_id": "conn_xxx",
    "to": ["recipient@example.com"],
    "subject": "Hello from my agent",
    "body_text": "This email was sent by an AI agent."
  }'
```

#### List Emails

```bash
curl "https://api.agentemail.dev/v1/emails?connection_id=conn_xxx&folder=inbox&limit=10" \
  -H "Authorization: Bearer ak_xxx"
```

#### Search Emails

```bash
curl "https://api.agentemail.dev/v1/emails/search?connection_id=conn_xxx&q=from:john+subject:meeting" \
  -H "Authorization: Bearer ak_xxx"
```

#### Get Single Email

```bash
curl "https://api.agentemail.dev/v1/emails/msg_abc123?connection_id=conn_xxx" \
  -H "Authorization: Bearer ak_xxx"
```

#### Get Email Thread

```bash
curl "https://api.agentemail.dev/v1/emails/msg_abc123/thread?connection_id=conn_xxx" \
  -H "Authorization: Bearer ak_xxx"
```

#### Manage Emails

```bash
# Archive
curl -X POST "https://api.agentemail.dev/v1/emails/msg_abc123/archive" \
  -H "Authorization: Bearer ak_xxx" \
  -d '{"connection_id": "conn_xxx"}'

# Move to trash
curl -X POST "https://api.agentemail.dev/v1/emails/msg_abc123/trash" \
  -H "Authorization: Bearer ak_xxx" \
  -d '{"connection_id": "conn_xxx"}'

# Mark as read
curl -X POST "https://api.agentemail.dev/v1/emails/msg_abc123/mark-read" \
  -H "Authorization: Bearer ak_xxx" \
  -d '{"connection_id": "conn_xxx"}'
```

---

### Connection Management

#### Create Connection (Start OAuth Flow)

```bash
curl -X POST https://api.agentemail.dev/v1/connections/create \
  -H "Authorization: Bearer sk_xxx" \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "gmail",
    "redirect_uri": "https://yourapp.com/oauth/callback",
    "user_id": "your_internal_user_id"
  }'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "connection_id": "conn_xxx",
    "auth_url": "https://accounts.google.com/o/oauth2/...",
    "expires_in": 600
  }
}
```

#### List Connections

```bash
curl https://api.agentemail.dev/v1/connections \
  -H "Authorization: Bearer ak_xxx"
```

#### Get Connection Status

```bash
curl https://api.agentemail.dev/v1/connections/conn_xxx \
  -H "Authorization: Bearer ak_xxx"
```

#### Revoke Connection

```bash
curl -X DELETE https://api.agentemail.dev/v1/connections/conn_xxx \
  -H "Authorization: Bearer sk_xxx"
```

---

## Response Format

All responses are optimized for agent/LLM consumption:

### Success Response

```json
{
  "success": true,
  "data": {
    "emails": [
      {
        "id": "msg_abc123",
        "thread_id": "thread_xyz",
        "from": { "email": "sender@example.com", "name": "John Doe" },
        "to": [{ "email": "you@example.com" }],
        "subject": "Meeting tomorrow",
        "body_text": "Let's meet at 3pm...",
        "snippet": "Let's meet at 3pm...",
        "date": "2024-01-15T10:30:00Z",
        "is_unread": true,
        "has_attachments": false
      }
    ]
  },
  "pagination": {
    "has_more": true,
    "next_cursor": "cursor_abc"
  }
}
```

### Error Response

```json
{
  "success": false,
  "error": {
    "code": "token_expired",
    "message": "The email connection has expired. User needs to re-authenticate.",
    "action_required": "redirect_user_to_oauth"
  }
}
```

**Common Error Codes:**

| Code | Description | Action |
|------|-------------|--------|
| `invalid_token` | API key is invalid | Check your API key |
| `token_expired` | OAuth token expired | Refresh or re-authenticate user |
| `connection_not_found` | Connection doesn't exist | Create a new connection |
| `connection_inactive` | Connection is revoked/expired | Re-authenticate user |
| `rate_limit` | Too many requests | Wait and retry (see `retry_after`) |

---

## Supported Providers

| Provider | Status | Notes |
|----------|--------|-------|
| Gmail | Supported | Personal & Google Workspace |
| Outlook | Coming Soon | Microsoft 365 & Personal |

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `ENCRYPTION_KEY` | Yes | 32+ character key for encrypting OAuth tokens |
| `PORT` | No | Server port (default: 3000) |
| `BASE_URL` | No | Public URL for OAuth callbacks |
| `GOOGLE_CLIENT_ID` | Self-hosted | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Self-hosted | Google OAuth client secret |

---

## Manual OAuth Setup

If you prefer to set up Google OAuth manually:

1. Go to [Google Cloud Console](https://console.cloud.google.com)
2. Create a new project or select existing
3. Enable the Gmail API:
   - Go to APIs & Services > Library
   - Search for "Gmail API"
   - Click Enable
4. Configure OAuth consent screen:
   - Go to APIs & Services > OAuth consent screen
   - Choose "External" user type
   - Fill in app name, support email, etc.
   - Add scopes: `gmail.readonly`, `gmail.modify`, `gmail.send`
5. Create OAuth credentials:
   - Go to APIs & Services > Credentials
   - Click Create Credentials > OAuth client ID
   - Choose "Web application"
   - Add authorized redirect URI: `https://your-domain.com/v1/oauth/callback`
   - Save the Client ID and Client Secret

---

## Security

- **Token Encryption**: All OAuth tokens encrypted at rest (AES-256-GCM)
- **API Key Hashing**: Keys are SHA-256 hashed, never stored in plain text
- **Automatic Refresh**: Tokens are refreshed before expiry
- **Project Isolation**: Data is isolated between projects

---

## Development

```bash
# Install dependencies
npm install

# Run tests
npm test

# Run E2E tests (requires test database)
TEST_DATABASE_URL=postgres://... npm test

# Type check
npm run typecheck

# Lint
npm run lint
```

---

## License

MIT
