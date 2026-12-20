function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderConsentPage(params: {
  consentId: string;
  clientName: string;
  redirectHost: string;
  resourceUri: string;
  scopes: string[];
  errorMessage?: string;
}): string {
  const scopeRows = params.scopes
    .map(
      (scope) => `
      <label class="scope-item">
        <input type="checkbox" name="scopes" value="${escapeHtml(scope)}" checked />
        <span>${escapeHtml(scope)}</span>
      </label>`,
    )
    .join('\n');

  const errorBlock = params.errorMessage
    ? `<div class="error" role="alert">${escapeHtml(params.errorMessage)}</div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Authorize MCP Client — AgentOS</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: #f8fafc;
      color: #0f172a;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .card {
      width: 100%;
      max-width: 460px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 28px;
    }
    .brand { font-size: 13px; font-weight: 700; color: #0f766e; letter-spacing: 0.02em; }
    h1 { margin: 8px 0 6px; font-size: 20px; font-weight: 600; color: #0f172a; }
    .sub { margin: 0 0 18px; font-size: 13px; color: #475569; line-height: 1.5; }
    .meta {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 12px;
      font-size: 12px;
      margin-bottom: 18px;
      word-break: break-all;
    }
    .meta div + div { margin-top: 6px; }
    .label { color: #64748b; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #0f172a; }
    .scopes-box {
      max-height: 170px;
      overflow-y: auto;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 10px 12px;
      margin-bottom: 18px;
    }
    .scope-item {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: #1e293b;
      padding: 4px 0;
    }
    label.field { display: block; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 4px; }
    input[type="email"], input[type="password"] {
      width: 100%;
      padding: 9px 11px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      font-size: 14px;
      margin-bottom: 12px;
      color: #0f172a;
    }
    .error {
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #991b1b;
      font-size: 12px;
      border-radius: 6px;
      padding: 10px 12px;
      margin-bottom: 14px;
    }
    .actions { display: flex; gap: 10px; margin-top: 8px; }
    button {
      flex: 1;
      padding: 10px 14px;
      font-size: 14px;
      font-weight: 600;
      border-radius: 6px;
      cursor: pointer;
      border: 1px solid transparent;
    }
    .primary { background: #0f766e; color: #ffffff; }
    .primary:hover { background: #115e59; }
    .secondary { background: #ffffff; color: #334155; border-color: #cbd5e1; }
    .note { margin-top: 16px; font-size: 11px; color: #64748b; line-height: 1.45; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">AgentOS OAuth 2.1</div>
    <h1>Authorize ${escapeHtml(params.clientName)}</h1>
    <p class="sub">Sign in with your verified AgentOS owner account to grant this AI client access to selected MCP tools.</p>

    <div class="meta">
      <div><span class="label">Callback host:</span> <span class="mono">${escapeHtml(params.redirectHost)}</span></div>
      <div><span class="label">MCP resource:</span> <span class="mono">${escapeHtml(params.resourceUri)}</span></div>
    </div>

    ${errorBlock}

    <form method="POST" action="/oauth/authorize/decision">
      <input type="hidden" name="consent_id" value="${escapeHtml(params.consentId)}" />

      <label class="field">Permissions to Grant (least privilege)</label>
      <div class="scopes-box">
        ${scopeRows}
      </div>

      <label class="field" for="email">Owner Email</label>
      <input id="email" name="email" type="email" autocomplete="email" required placeholder="you@example.com" />

      <label class="field" for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required placeholder="Enter your Firebase password" />

      <div class="actions">
        <button type="submit" name="decision" value="deny" class="secondary" formnovalidate>Deny</button>
        <button type="submit" name="decision" value="approve" class="primary">Authorize</button>
      </div>
    </form>

    <p class="note">
      Short-lived access tokens expire in 1 hour and are bound strictly to this MCP endpoint. Level 3 sensitive actions still require explicit human approval.
    </p>
  </div>
</body>
</html>`;
}

export function renderOAuthErrorPage(title: string, detail: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — AgentOS</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;margin:0;">
  <div style="max-width:440px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:24px;">
    <h1 style="margin:0 0 8px;font-size:18px;">${escapeHtml(title)}</h1>
    <p style="margin:0;font-size:13px;color:#475569;line-height:1.5;">${escapeHtml(detail)}</p>
  </div>
</body>
</html>`;
}
