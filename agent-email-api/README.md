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
- **White-label OAuth** - Use your own branding
- **Agent-optimized responses** - Designed for LLM consumption
- **Self-hostable** - Run it yourself or use our hosted service

## Quick Start

### Using Docker (Recommended)

```bash
# Clone the repo
git clone https://github.com/your-org/agent-email-api
cd agent-email-api

# Start with Docker Compose
docker-compose up -d

# API is now running at http://localhost:3000
```

### Manual Setup

```bash
# Install dependencies
npm install

# Set up environment
cp .env.example .env
# Edit .env with your values

# Run database migrations
npm run db:push

# Start development server
npm run dev
```

## API Overview

### Authentication

All requests use Bearer token authentication:

```bash
curl -H "Authorization: Bearer ak_your_api_key" \
  https://api.example.com/v1/emails
```

**Key types:**
- `ak_*` - Agent keys (for email operations)
- `sk_*` - Secret keys (for connection management)

### Core Endpoints

#### Send Email

```bash
curl -X POST https://api.example.com/v1/emails/send \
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
curl "https://api.example.com/v1/emails?connection_id=conn_xxx&folder=inbox&limit=10" \
  -H "Authorization: Bearer ak_xxx"
```

#### Search Emails

```bash
curl "https://api.example.com/v1/emails/search?connection_id=conn_xxx&q=from:john+subject:meeting" \
  -H "Authorization: Bearer ak_xxx"
```

#### Get Email

```bash
curl "https://api.example.com/v1/emails/msg_abc123?connection_id=conn_xxx" \
  -H "Authorization: Bearer ak_xxx"
```

#### Manage Emails

```bash
# Archive
curl -X POST "https://api.example.com/v1/emails/msg_abc123/archive" \
  -H "Authorization: Bearer ak_xxx" \
  -d '{"connection_id": "conn_xxx"}'

# Move to trash
curl -X POST "https://api.example.com/v1/emails/msg_abc123/trash" \
  -H "Authorization: Bearer ak_xxx" \
  -d '{"connection_id": "conn_xxx"}'

# Mark as read
curl -X POST "https://api.example.com/v1/emails/msg_abc123/mark-read" \
  -H "Authorization: Bearer ak_xxx" \
  -d '{"connection_id": "conn_xxx"}'
```

### Connection Management

#### Create Connection (OAuth Flow)

```bash
# 1. Create connection URL (use secret key)
curl -X POST https://api.example.com/v1/connections/create \
  -H "Authorization: Bearer sk_xxx" \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "gmail",
    "redirect_uri": "https://yourapp.com/oauth/callback",
    "user_id": "your_internal_user_id"
  }'

# Response:
# {
#   "success": true,
#   "data": {
#     "connection_id": "conn_xxx",
#     "auth_url": "https://accounts.google.com/o/oauth2/...",
#     "expires_in": 600
#   }
# }

# 2. Redirect user to auth_url
# 3. User authorizes, gets redirected to your redirect_uri
# 4. Connection is now active!
```

#### List Connections

```bash
curl https://api.example.com/v1/connections \
  -H "Authorization: Bearer ak_xxx"
```

#### Check Connection Status

```bash
curl https://api.example.com/v1/connections/conn_xxx \
  -H "Authorization: Bearer ak_xxx"
```

### White-Label OAuth

Use your own OAuth app so users see your brand during authorization:

```bash
# Register your OAuth app
curl -X POST https://api.example.com/v1/oauth-apps \
  -H "Authorization: Bearer sk_xxx" \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "gmail",
    "client_id": "xxx.apps.googleusercontent.com",
    "client_secret": "xxx"
  }'

# Use it when creating connections
curl -X POST https://api.example.com/v1/connections/create \
  -H "Authorization: Bearer sk_xxx" \
  -d '{
    "provider": "gmail",
    "redirect_uri": "https://yourapp.com/callback",
    "user_id": "user_123",
    "oauth_app_id": "oauth_xxx"
  }'
```

## Response Format

All responses are optimized for agent consumption:

### Success Response

```json
{
  "success": true,
  "data": {
    "emails": [...]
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
    "code": "invalid_connection",
    "message": "The email connection has expired. User needs to re-authenticate.",
    "action_required": "redirect_user_to_oauth"
  }
}
```

## Supported Providers

- Gmail (Google Workspace + personal)
- Outlook (Microsoft 365 + personal) - *Coming soon*

## Self-Hosting

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `ENCRYPTION_KEY` | Yes | 32+ character key for token encryption |
| `PORT` | No | Server port (default: 3000) |
| `BASE_URL` | No | Public URL for OAuth callbacks |
| `GOOGLE_CLIENT_ID` | No | Default Google OAuth app |
| `GOOGLE_CLIENT_SECRET` | No | Default Google OAuth app |

### Database Setup

```bash
# Generate migrations
npm run db:generate

# Apply migrations
npm run db:migrate

# Or push schema directly (development)
npm run db:push
```

### Production Deployment

```bash
# Build
npm run build

# Start
npm start
```

Or use Docker:

```bash
docker build -t agent-email-api .
docker run -p 3000:3000 \
  -e DATABASE_URL=postgres://... \
  -e ENCRYPTION_KEY=... \
  agent-email-api
```

## Security

- All OAuth tokens are encrypted at rest (AES-256-GCM)
- API keys are hashed (SHA-256), never stored in plain text
- Automatic token refresh before expiry
- Rate limiting per API key

## License

MIT
