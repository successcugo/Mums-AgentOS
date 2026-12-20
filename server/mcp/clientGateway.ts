import { Router } from 'express';
import { z } from 'zod';
import { validateExternalUrlSyntax, validateExternalUrlWithDns } from '../security/urlGuard.ts';
import { createRateLimiter } from '../security/rateLimiter.ts';

const ValidateUrlSchema = z.object({
  endpointUrl: z.string().min(8).max(400),
  probeMetadata: z.boolean().optional(),
});

export function createMcpClientGatewayRouter(): Router {
  const router = Router();
  router.use(
    createRateLimiter({
      windowMs: 60_000,
      maxRequests: 30,
      keyPrefix: 'mcp-client',
    }),
  );

  // Validates remote MCP URLs against SSRF, loopback, RFC1918, and DNS rebinding risks
  router.post('/validate-endpoint', async (req, res) => {
    const parsed = ValidateUrlSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ valid: false, reason: 'Provide a valid endpoint URL.' });
      return;
    }

    const syntax = validateExternalUrlSyntax(parsed.data.endpointUrl);
    if (!syntax.valid || !syntax.normalizedUrl) {
      res.status(400).json(syntax);
      return;
    }

    const dnsCheck = await validateExternalUrlWithDns(syntax.normalizedUrl);
    if (!dnsCheck.valid) {
      res.status(400).json({
        valid: false,
        reason: dnsCheck.reason,
        securityCheck: 'ssrf_dns_guard_blocked',
      });
      return;
    }

    if (!parsed.data.probeMetadata) {
      res.status(200).json({
        valid: true,
        normalizedUrl: dnsCheck.normalizedUrl,
        hostname: dnsCheck.hostname,
        securityCheck: 'passed',
        discovery: null,
      });
      return;
    }

    // Attempt lightweight RFC 9728 Protected Resource Metadata discovery with strict timeout
    try {
      const origin = new URL(dnsCheck.normalizedUrl!).origin;
      const metaUrl = `${origin}/.well-known/oauth-protected-resource`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const response = await fetch(metaUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);

      if (response.status >= 300 && response.status < 400) {
        res.status(200).json({
          valid: true,
          normalizedUrl: dnsCheck.normalizedUrl,
          securityCheck: 'passed_redirect_blocked',
          discovery: {
            found: false,
            note: 'Remote endpoint returned a redirect, which is blocked during automated discovery for SSRF safety.',
          },
        });
        return;
      }

      if (!response.ok) {
        res.status(200).json({
          valid: true,
          normalizedUrl: dnsCheck.normalizedUrl,
          securityCheck: 'passed',
          discovery: {
            found: false,
            httpStatus: response.status,
            note: 'No Protected Resource Metadata found at /.well-known/oauth-protected-resource. Configure auth method manually.',
          },
        });
        return;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        res.status(200).json({
          valid: true,
          normalizedUrl: dnsCheck.normalizedUrl,
          securityCheck: 'passed',
          discovery: {
            found: false,
            note: 'Metadata endpoint did not return JSON.',
          },
        });
        return;
      }

      const rawMeta = (await response.json()) as Record<string, unknown>;
      res.status(200).json({
        valid: true,
        normalizedUrl: dnsCheck.normalizedUrl,
        securityCheck: 'passed',
        discovery: {
          found: true,
          resource: typeof rawMeta['resource'] === 'string' ? rawMeta['resource'] : null,
          authorizationServers: Array.isArray(rawMeta['authorization_servers'])
            ? rawMeta['authorization_servers'].slice(0, 5)
            : [],
          scopesSupported: Array.isArray(rawMeta['scopes_supported'])
            ? rawMeta['scopes_supported'].slice(0, 30)
            : [],
          trustWarning: 'External metadata and tool descriptions are untrusted input.',
        },
      });
    } catch {
      res.status(200).json({
        valid: true,
        normalizedUrl: dnsCheck.normalizedUrl,
        securityCheck: 'passed',
        discovery: {
          found: false,
          note: 'Remote host did not respond within 3.5 seconds during metadata discovery.',
        },
      });
    }
  });

  return router;
}
