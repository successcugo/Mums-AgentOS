import { computeCanonicalPayloadHash, redactSensitiveText } from '../security/crypto.ts';
import { findToolByName } from './toolRegistry.ts';
import { getAppConfig } from '../config.ts';

export interface CallerContext {
  clientId: string;
  scopes: string[];
  allowedProjectIds: string[];
  isAdmin: boolean;
  mode: 'demo' | 'live';
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  outcome: 'allowed' | 'blocked' | 'approval_required' | 'demo_executed';
  reason: string;
  riskLevel: number;
  payloadHash: string;
  mode: 'demo' | 'live';
  result?: Record<string, unknown>;
}

export function evaluateAndExecuteTool(
  toolName: string,
  args: Record<string, unknown>,
  caller: CallerContext,
): PolicyEvaluationResult {
  const cfg = getAppConfig();
  const payloadHash = computeCanonicalPayloadHash({ toolName, args });
  const tool = findToolByName(toolName);

  if (!tool) {
    return {
      allowed: false,
      outcome: 'blocked',
      reason: `Tool "${toolName}" is not registered in the AgentOS Tool Registry.`,
      riskLevel: 4,
      payloadHash,
      mode: cfg.mode,
    };
  }

  // 1. Scope check (least privilege)
  const missingScopes = tool.requiredScopes.filter((s) => !caller.scopes.includes(s));
  if (missingScopes.length > 0 && !caller.isAdmin) {
    return {
      allowed: false,
      outcome: 'blocked',
      reason: `Missing required OAuth scopes: ${missingScopes.join(', ')}.`,
      riskLevel: tool.riskLevel,
      payloadHash,
      mode: cfg.mode,
    };
  }

  // 2. Project isolation check
  const requestedProjectId =
    typeof args['projectId'] === 'string' ? args['projectId'] : null;
  if (
    requestedProjectId &&
    caller.allowedProjectIds.length > 0 &&
    !caller.allowedProjectIds.includes('*') &&
    !caller.allowedProjectIds.includes(requestedProjectId)
  ) {
    return {
      allowed: false,
      outcome: 'blocked',
      reason: `Project isolation denied access to "${requestedProjectId}". Grant does not include this project.`,
      riskLevel: tool.riskLevel,
      payloadHash,
      mode: cfg.mode,
    };
  }

  // 3. Risk assessment & Level 4 admin gate
  if (tool.riskLevel === 4 && !caller.isAdmin) {
    return {
      allowed: false,
      outcome: 'blocked',
      reason: 'Level 4 administrative operation requires an authorized human administrator.',
      riskLevel: 4,
      payloadHash,
      mode: cfg.mode,
    };
  }

  // 4. Level 3 human approval gate (never bypassable in Demo or Live mode)
  if (tool.riskLevel === 3) {
    return {
      allowed: false,
      outcome: 'approval_required',
      reason: `Level 3 sensitive action "${tool.name}" requires explicit human approval bound to payload hash ${payloadHash.slice(0, 19)}….`,
      riskLevel: 3,
      payloadHash,
      mode: cfg.mode,
      result: {
        status: 'approval_required',
        approvalPolicy: tool.approvalPolicy,
        payloadHash,
        boundTool: tool.name,
        note: 'Agents may request approval and poll status, never self-approve. Real external publishing, sending, or payments are blocked in Demo mode.',
      },
    };
  }

  // 5. Demo-safe execution for Level 1 & Level 2
  const sanitizedArgs = JSON.parse(redactSensitiveText(JSON.stringify(args)));
  return {
    allowed: true,
    outcome: 'demo_executed',
    reason: `Executed "${tool.name}" inside the AgentOS Demo sandbox (no external live mutation performed).`,
    riskLevel: tool.riskLevel,
    payloadHash,
    mode: cfg.mode,
    result: {
      status: 'completed_demo',
      tool: tool.name,
      domain: tool.domain,
      version: tool.version,
      riskLevel: tool.riskLevel,
      mode: cfg.mode,
      idempotent: tool.idempotent,
      payloadHash,
      echoedArguments: sanitizedArgs,
      message:
        tool.connectorDependency
          ? `Simulated ${tool.connectorDependency} response in Demo mode. Connect real provider credentials to enable live calls.`
          : 'Simulated enterprise tool output in Demo mode. Durable state is managed in Firestore.',
      timestamp: new Date().toISOString(),
    },
  };
}
