import { Router } from 'express';
import { getAppConfig } from './config.ts';

export function createHealthRouter(): Router {
  const router = Router();
  const startedAt = Date.now();

  // Lightweight liveness probe for UptimeRobot (zero DB / AI / external calls)
  router.get('/live', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'agentos',
      timestamp: new Date().toISOString(),
    });
  });

  // Readiness check exposing non-sensitive dependency flags only
  router.get('/ready', (_req, res) => {
    const cfg = getAppConfig();
    res.status(200).json({
      status: 'ready',
      mode: cfg.mode,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      checks: {
        process: 'ok',
        mcpRouter: 'ok',
        oauthMetadata: 'ok',
        encryptionKey: cfg.encryptionKeyConfigured ? 'configured' : 'ephemeral_warning',
        firebaseAdmin: cfg.firebaseAdminConfigured ? 'configured' : 'client_sdk_mode',
        geminiApi: cfg.geminiConfigured ? 'configured' : 'not_required_for_mvp',
      },
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
