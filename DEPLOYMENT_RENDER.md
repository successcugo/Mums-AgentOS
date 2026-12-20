# AgentOS — Multi-User Firestore Vault & Render Deployment Guide

## 1. Zero Per-Provider Render Env Vars
AgentOS stores **all integration credentials, OAuth Client IDs/Secrets, API keys, WooCommerce Store URLs, and connected OAuth tokens per user in Cloud Firestore** (`users/{uid}/credentials/{providerId}`), encrypted with AES-256-GCM.

This means:
- **Multiple Firebase users** can sign in and each connect their own independent WordPress, YouTube, Google Workspace, WooCommerce, Brevo, Paystack, GitHub, Notion, and Slack accounts.
- **Zero** provider keys or Firebase Admin private keys are required in Render Environment Variables.
- When a user authorizes **ChatGPT, Claude, or Gemini** via OAuth 2.1 at `https://mums-agentos.onrender.com/mcp`, that AI client accesses **only that authorizing user's** encrypted Firestore credentials and connected accounts.

## 2. Only Required Render Env Vars
`render.yaml` sets everything automatically:
- `NODE_ENV=production`
- `AGENTOS_MODE=live`
- `APP_BASE_URL=https://mums-agentos.onrender.com`
- `ALLOWED_ORIGINS=https://mums-agentos.onrender.com`
- `AGENTOS_OAUTH_ISSUER=https://mums-agentos.onrender.com`
- `AGENTOS_MCP_RESOURCE_URI=https://mums-agentos.onrender.com/mcp`
- `OAUTH_ENCRYPTION_KEY` (auto-generated once by Render; encrypts every user's stored Firestore secrets at rest and signs OAuth 2.1 tokens across restarts)

## 3. Connect ChatGPT Web App, Claude, or Gemini via OAuth 2.1
1. In **ChatGPT** → Settings → Connectors → Create custom MCP server:
   - **MCP Server URL:** `https://mums-agentos.onrender.com/mcp`
   - **Authentication:** `OAuth`
2. Sign in on the AgentOS consent screen using your verified Firebase Email & Password and choose the least-privilege scopes to grant.

## 4. Exact OAuth Callback URLs (Register in Your Provider Apps)
- Google Workspace: `https://mums-agentos.onrender.com/api/integrations/oauth/google_workspace/callback`
- YouTube: `https://mums-agentos.onrender.com/api/integrations/oauth/youtube/callback`
- WordPress.com: `https://mums-agentos.onrender.com/api/integrations/oauth/wordpress/callback`
- GitHub: `https://mums-agentos.onrender.com/api/integrations/oauth/github/callback`
- Notion: `https://mums-agentos.onrender.com/api/integrations/oauth/notion/callback`
- Slack: `https://mums-agentos.onrender.com/api/integrations/oauth/slack/callback`

## 5. Firebase Authorized Domains
Add `mums-agentos.onrender.com` under **Firebase Console → Authentication → Settings → Authorized domains**.
