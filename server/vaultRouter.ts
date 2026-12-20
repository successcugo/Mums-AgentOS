import { Router } from 'express';
import { z } from 'zod';
import {
  deleteUserCredential,
  isValidProviderId,
  listUserCredentialSummaries,
  saveUserCredential,
  verifyFirebaseBearerHeader,
} from './security/firestoreVault.ts';
import { validateSafeStoreUrl } from './integrationsRouter.ts';

const SaveCredentialSchema = z.object({
  clientId: z.string().max(400).optional(),
  clientSecret: z.string().max(600).optional(),
  apiKey: z.string().max(600).optional(),
  consumerKey: z.string().max(400).optional(),
  consumerSecret: z.string().max(600).optional(),
  storeUrl: z.string().max(400).optional(),
  accountLabel: z.string().max(160).optional(),
});

export function createVaultRouter(): Router {
  const router = Router();

  // List non-secret summaries of the signed-in user's saved credentials
  router.get('/credentials', async (req, res) => {
    const authUser = await verifyFirebaseBearerHeader(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'unauthorized', message: 'Valid verified Firebase sign-in token required.' });
      return;
    }
    try {
      const items = await listUserCredentialSummaries(authUser.uid, authUser.idToken);
      res.json({ uid: authUser.uid, items });
    } catch (err) {
      res.status(500).json({
        error: 'vault_read_failed',
        message: err instanceof Error ? err.message : 'Unable to read credentials from Firestore.',
      });
    }
  });

  // Save/update encrypted credentials for one provider under the signed-in user's Firestore vault
  router.put('/credentials/:providerId', async (req, res) => {
    const authUser = await verifyFirebaseBearerHeader(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'unauthorized', message: 'Valid verified Firebase sign-in token required.' });
      return;
    }
    const providerId = String(req.params['providerId'] || '');
    if (!isValidProviderId(providerId)) {
      res.status(400).json({ error: 'invalid_provider', message: 'Invalid provider ID.' });
      return;
    }
    const parsed = SaveCredentialSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_payload', message: 'Check credential field lengths and format.' });
      return;
    }

    if (parsed.data.storeUrl && parsed.data.storeUrl.trim()) {
      if (!validateSafeStoreUrl(parsed.data.storeUrl)) {
        res.status(400).json({
          error: 'invalid_store_url',
          message: 'Store URL must be a public HTTPS URL (no localhost or private IPs).',
        });
        return;
      }
    }

    try {
      const summary = await saveUserCredential(authUser.uid, providerId, authUser.idToken, {
        fieldsPatch: {
          clientId: parsed.data.clientId,
          clientSecret: parsed.data.clientSecret,
          apiKey: parsed.data.apiKey,
          consumerKey: parsed.data.consumerKey,
          consumerSecret: parsed.data.consumerSecret,
          storeUrl: parsed.data.storeUrl,
        },
        accountLabel: parsed.data.accountLabel,
      });
      res.status(200).json({ ok: true, item: summary });
    } catch (err) {
      res.status(500).json({
        error: 'vault_save_failed',
        message: err instanceof Error ? err.message : 'Unable to save encrypted credentials to Firestore.',
      });
    }
  });

  // Delete all stored credentials & tokens for one provider under the signed-in user
  router.delete('/credentials/:providerId', async (req, res) => {
    const authUser = await verifyFirebaseBearerHeader(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'unauthorized', message: 'Valid verified Firebase sign-in token required.' });
      return;
    }
    const providerId = String(req.params['providerId'] || '');
    if (!isValidProviderId(providerId)) {
      res.status(400).json({ error: 'invalid_provider', message: 'Invalid provider ID.' });
      return;
    }
    try {
      const deleted = await deleteUserCredential(authUser.uid, providerId, authUser.idToken);
      res.status(200).json({ ok: deleted });
    } catch (err) {
      res.status(500).json({
        error: 'vault_delete_failed',
        message: err instanceof Error ? err.message : 'Unable to delete credentials from Firestore.',
      });
    }
  });

  return router;
}
