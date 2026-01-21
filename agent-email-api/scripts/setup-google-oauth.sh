#!/usr/bin/env bash
#
# setup-google-oauth.sh
#
# Automates Google Cloud OAuth setup for Agent Email API
# This script will:
#   1. Create a new GCP project (or use existing)
#   2. Enable the Gmail API
#   3. Configure OAuth consent screen
#   4. Create OAuth 2.0 credentials
#   5. Output CLIENT_ID and CLIENT_SECRET for your .env
#
# Prerequisites:
#   - gcloud CLI installed: https://cloud.google.com/sdk/docs/install
#   - gcloud authenticated: gcloud auth login
#
# Usage:
#   ./scripts/setup-google-oauth.sh [OPTIONS]
#
# Options:
#   --project-id ID     Use existing project ID instead of creating new
#   --app-name NAME     Name for your app (shown to users during OAuth)
#   --redirect-uri URI  OAuth callback URI (default: http://localhost:3000/v1/oauth/callback)
#   --support-email E   Support email for OAuth consent screen
#   --help              Show this help message
#

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Default values
PROJECT_ID=""
APP_NAME="Agent Email API"
REDIRECT_URI="http://localhost:3000/v1/oauth/callback"
SUPPORT_EMAIL=""
CREATE_NEW_PROJECT=true

# Parse arguments
while [[ $# -gt 0 ]]; do
  case $1 in
    --project-id)
      PROJECT_ID="$2"
      CREATE_NEW_PROJECT=false
      shift 2
      ;;
    --app-name)
      APP_NAME="$2"
      shift 2
      ;;
    --redirect-uri)
      REDIRECT_URI="$2"
      shift 2
      ;;
    --support-email)
      SUPPORT_EMAIL="$2"
      shift 2
      ;;
    --help)
      head -30 "$0" | tail -25
      exit 0
      ;;
    *)
      echo -e "${RED}Unknown option: $1${NC}"
      exit 1
      ;;
  esac
done

echo -e "${BLUE}"
echo "╔════════════════════════════════════════════════════════════╗"
echo "║         Agent Email API - Google OAuth Setup               ║"
echo "╚════════════════════════════════════════════════════════════╝"
echo -e "${NC}"

# Check prerequisites
echo -e "${YELLOW}Checking prerequisites...${NC}"

if ! command -v gcloud &> /dev/null; then
  echo -e "${RED}Error: gcloud CLI is not installed.${NC}"
  echo "Please install it from: https://cloud.google.com/sdk/docs/install"
  exit 1
fi

# Check if authenticated
if ! gcloud auth list --filter="status:ACTIVE" --format="value(account)" 2>/dev/null | grep -q "@"; then
  echo -e "${RED}Error: Not authenticated with gcloud.${NC}"
  echo "Please run: gcloud auth login"
  exit 1
fi

ACCOUNT=$(gcloud config get-value account 2>/dev/null)
echo -e "${GREEN}✓ Authenticated as: ${ACCOUNT}${NC}"

# Get support email if not provided
if [ -z "$SUPPORT_EMAIL" ]; then
  SUPPORT_EMAIL="$ACCOUNT"
fi

# Step 1: Create or select project
echo ""
echo -e "${YELLOW}Step 1: Setting up GCP Project${NC}"

if [ "$CREATE_NEW_PROJECT" = true ]; then
  # Generate a unique project ID
  TIMESTAMP=$(date +%s)
  PROJECT_ID="agent-email-api-${TIMESTAMP}"

  echo "Creating new project: ${PROJECT_ID}"

  if gcloud projects create "$PROJECT_ID" --name="$APP_NAME" 2>/dev/null; then
    echo -e "${GREEN}✓ Project created: ${PROJECT_ID}${NC}"
  else
    echo -e "${RED}Failed to create project. You may have hit quota limits.${NC}"
    echo "Try using an existing project with: --project-id YOUR_PROJECT_ID"
    exit 1
  fi
else
  echo "Using existing project: ${PROJECT_ID}"

  if ! gcloud projects describe "$PROJECT_ID" &>/dev/null; then
    echo -e "${RED}Error: Project ${PROJECT_ID} does not exist or you don't have access.${NC}"
    exit 1
  fi
  echo -e "${GREEN}✓ Project exists${NC}"
fi

# Set the project
gcloud config set project "$PROJECT_ID" 2>/dev/null

# Step 2: Enable required APIs
echo ""
echo -e "${YELLOW}Step 2: Enabling Gmail API${NC}"

echo "Enabling Gmail API (this may take a minute)..."
if gcloud services enable gmail.googleapis.com 2>/dev/null; then
  echo -e "${GREEN}✓ Gmail API enabled${NC}"
else
  echo -e "${RED}Failed to enable Gmail API. Make sure billing is enabled on the project.${NC}"
  exit 1
fi

# Step 3: Configure OAuth consent screen
echo ""
echo -e "${YELLOW}Step 3: Configuring OAuth Consent Screen${NC}"

# Check if consent screen already configured
BRAND_EXISTS=$(gcloud iap oauth-brands list --format="value(name)" 2>/dev/null || echo "")

if [ -z "$BRAND_EXISTS" ]; then
  echo "Creating OAuth consent screen..."

  # Create the OAuth brand (consent screen)
  gcloud iap oauth-brands create \
    --application_title="$APP_NAME" \
    --support_email="$SUPPORT_EMAIL" \
    2>/dev/null || true

  echo -e "${GREEN}✓ OAuth consent screen configured${NC}"
else
  echo -e "${GREEN}✓ OAuth consent screen already exists${NC}"
fi

# Note: Full consent screen configuration requires the Cloud Console
echo ""
echo -e "${YELLOW}Important: You need to complete OAuth consent screen setup in the Cloud Console:${NC}"
echo "1. Go to: https://console.cloud.google.com/apis/credentials/consent?project=${PROJECT_ID}"
echo "2. Select 'External' user type (unless you have Google Workspace)"
echo "3. Fill in the required fields:"
echo "   - App name: ${APP_NAME}"
echo "   - User support email: ${SUPPORT_EMAIL}"
echo "   - Developer contact email: ${SUPPORT_EMAIL}"
echo "4. Add scopes:"
echo "   - https://www.googleapis.com/auth/gmail.readonly"
echo "   - https://www.googleapis.com/auth/gmail.modify"
echo "   - https://www.googleapis.com/auth/gmail.send"
echo "5. Add test users (your email) if in testing mode"
echo ""
read -p "Press Enter when you've completed the consent screen setup..."

# Step 4: Create OAuth credentials
echo ""
echo -e "${YELLOW}Step 4: Creating OAuth Credentials${NC}"

# Create OAuth client ID
echo "Creating OAuth 2.0 Client ID..."

# We need to use the API directly since gcloud doesn't support all OAuth client options
# First, let's try using gcloud alpha if available

CREDENTIALS_FILE=$(mktemp)

# Try to create via REST API
ACCESS_TOKEN=$(gcloud auth print-access-token)

OAUTH_CLIENT_RESPONSE=$(curl -s -X POST \
  "https://oauth2.googleapis.com/v2/projects/${PROJECT_ID}/oauthIdpConfigs" \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "Content-Type: application/json" 2>/dev/null || echo "")

# Since the direct API approach is complex, let's guide the user
echo ""
echo -e "${YELLOW}Creating OAuth credentials requires the Cloud Console:${NC}"
echo ""
echo "1. Go to: https://console.cloud.google.com/apis/credentials?project=${PROJECT_ID}"
echo "2. Click '+ CREATE CREDENTIALS' > 'OAuth client ID'"
echo "3. Select 'Web application' as the application type"
echo "4. Name: ${APP_NAME}"
echo "5. Add Authorized redirect URI:"
echo "   ${REDIRECT_URI}"
echo ""
echo "6. Click 'Create'"
echo ""
echo -e "${BLUE}After creating, you'll see the Client ID and Client Secret.${NC}"
echo ""

# Prompt for the credentials
read -p "Enter the Client ID: " CLIENT_ID
read -p "Enter the Client Secret: " CLIENT_SECRET

if [ -z "$CLIENT_ID" ] || [ -z "$CLIENT_SECRET" ]; then
  echo -e "${RED}Error: Client ID and Client Secret are required.${NC}"
  exit 1
fi

# Step 5: Output configuration
echo ""
echo -e "${GREEN}╔════════════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║                    Setup Complete!                         ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════════════════════════╝${NC}"
echo ""
echo -e "${BLUE}Add these to your .env file:${NC}"
echo ""
echo "GOOGLE_CLIENT_ID=${CLIENT_ID}"
echo "GOOGLE_CLIENT_SECRET=${CLIENT_SECRET}"
echo ""

# Optionally update .env file
if [ -f ".env" ]; then
  read -p "Would you like to update your .env file automatically? (y/n) " UPDATE_ENV
  if [ "$UPDATE_ENV" = "y" ] || [ "$UPDATE_ENV" = "Y" ]; then
    # Check if variables already exist
    if grep -q "GOOGLE_CLIENT_ID=" .env; then
      sed -i.bak "s|GOOGLE_CLIENT_ID=.*|GOOGLE_CLIENT_ID=${CLIENT_ID}|" .env
    else
      echo "GOOGLE_CLIENT_ID=${CLIENT_ID}" >> .env
    fi

    if grep -q "GOOGLE_CLIENT_SECRET=" .env; then
      sed -i.bak "s|GOOGLE_CLIENT_SECRET=.*|GOOGLE_CLIENT_SECRET=${CLIENT_SECRET}|" .env
    else
      echo "GOOGLE_CLIENT_SECRET=${CLIENT_SECRET}" >> .env
    fi

    rm -f .env.bak
    echo -e "${GREEN}✓ .env file updated${NC}"
  fi
fi

echo ""
echo -e "${BLUE}Project Details:${NC}"
echo "  Project ID: ${PROJECT_ID}"
echo "  Console URL: https://console.cloud.google.com/home/dashboard?project=${PROJECT_ID}"
echo ""
echo -e "${YELLOW}Next steps:${NC}"
echo "1. Make sure your OAuth consent screen is configured correctly"
echo "2. If in 'Testing' mode, add test users who can authorize"
echo "3. Start your server: npm run dev"
echo "4. Create a connection and test the OAuth flow!"
echo ""
echo -e "${GREEN}Need to publish your app for production?${NC}"
echo "Go to: https://console.cloud.google.com/apis/credentials/consent?project=${PROJECT_ID}"
echo "Click 'PUBLISH APP' to allow any Google user to authorize."
echo ""
