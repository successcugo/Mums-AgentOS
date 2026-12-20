# AgentOS Security Specification

## 1. Data Invariants
1. Every tenant record (`workspaces`, `projects`, `projectSpecs`, `agents`, `mcpServers`, `connectors`, `oauthGrants`, `workflows`, `tasks`, `approvals`, `knowledgeItems`, `calendarItems`, `assets`, `auditEvents`) must carry an immutable `ownerId` matching `request.auth.uid` on create and update.
2. PII (`email`) is strictly isolated in `/users/{userId}/private/info` and never exposed on `/users/{userId}` or list queries.
3. No raw OAuth access tokens, refresh tokens, API keys, or secrets may ever be written to client-readable Firestore collections.
4. `auditEvents` are strictly append-only (`allow update, delete: if false`).
5. Terminal statuses (`approvals.status == 'executed'`, `tasks.status == 'completed'`) cannot be mutated back by non-admins.
6. All `allow list` rules explicitly evaluate `resource.data.ownerId == request.auth.uid` (no blanket `isSignedIn()` reads).
7. Document IDs match `^[a-zA-Z0-9_\-]+$` with max length 128.
8. Every write requires `request.auth != null && request.auth.token.email_verified == true`.
9. Every `create` verifies `createdAt == request.time && updatedAt == request.time`, and every `update` verifies `updatedAt == request.time && incoming().createdAt == existing().createdAt`.
10. Bootstrapped admin override requires BOTH `request.auth.token.email == 'mercy.ugochukwu@gmail.com'` AND `request.auth.token.email_verified == true`.

## 2. Adversarial Test Matrix ("Dirty Dozen" Payloads)
1. **Identity Spoofing on Project Create**: `{ ownerId: "victim-uid", ... }` -> Denied (`incoming().ownerId == request.auth.uid`).
2. **Shadow Field Injection on Workspace Create**: `{ ownerId: uid, name: "Ops", mode: "demo", isAdmin: true, ... }` -> Denied (`hasOnly`).
3. **Unverified Admin Email Spoof**: `{ token: { email: "mercy.ugochukwu@gmail.com", email_verified: false } }` -> Denied (`email_verified == true`).
4. **Cross-Tenant List Query**: `getDocs(collection(db, "projects"))` without `where("ownerId", "==", uid)` -> Denied (`resource.data.ownerId == request.auth.uid`).
5. **PII Leak Read**: Non-owner reading `/users/victim-uid/private/info` -> Denied (`isOwner(userId)`).
6. **ID Poisoning**: Creating `/projects/` + `"a".repeat(200)` -> Denied (`isValidId(projectId)`).
7. **Value Poisoning on Approval Update**: Setting `summary` to 10KB string on update -> Denied (`isValidApproval` wraps update).
8. **Approval Self-Elevation / Tamper**: Changing `payloadHash` during approval update -> Denied (`affectedKeys().hasOnly(['status', 'decisionNote', 'decidedBy', 'updatedAt'])`).
9. **Terminal State Reversal**: Updating an approval from `executed` back to `pending` -> Denied (terminal state lock).
10. **Audit Log Deletion**: Calling `deleteDoc(doc(db, "auditEvents", id))` -> Denied (`allow delete: if false`).
11. **Backdated Timestamp Forge**: Passing `createdAt: "2020-01-01"` on create -> Denied (`incoming().createdAt == request.time`).
12. **Unbounded Array Exhaustion**: Passing 200 items in `agents.scopes` -> Denied (`data.scopes.size() <= 40`).

## 3. Notes on Admin Review
Review and test `firestore.rules` in the Firebase Emulator before opening AgentOS to external operators or production teams.
