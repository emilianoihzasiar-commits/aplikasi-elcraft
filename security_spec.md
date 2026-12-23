# Security Spec — elcraft karyawan Permanent Cloud Firestore

## 1. Data Invariants
1. **Default Deny**: Every collection path is denied unless explicitly matched and authorized.
2. **Verified Owner / Admin Gate (Master Gate)**:
   - Only the verified owner account (`request.auth.token.email_verified == true && request.auth.token.email == 'leoiainjember15@gmail.com'`) or an explicitly registered UID in `/admins/{uid}` may read, list, create, update, or delete `/workspaces/elcraft` and its subcollections.
   - No anonymous access and no blanket `isSignedIn()` read/write access on workspace data or PII (`employees`, `attendance`, `violations`).
3. **Path Variable Hardening**: All `{workspaceId}`, `{recordId}`, and `{uid}` path variables on single-doc operations must pass `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `size() <= 128`). `{workspaceId}` must equal `'elcraft'`.
4. **No Shadow Fields & Strict Typing**: Every document write (`create` and `update`) must pass its dedicated `isValid[Entity]()` helper enforcing `keys().hasAll(...)`, `keys().hasOnly(...)`, type checks, string `.size()` limits, enum checks, and array `.size()` limits.
5. **Server Timestamp Integrity**: `updatedAt` (or `syncedAt` on records that already carry a string `updatedAt`) MUST equal `request.time`. On `/workspaces/{workspaceId}` updates, `createdAt` and `workspaceId` and `ownerEmail` are immutable.
6. **Parent Existence (Master Gate)**: Creating any subcollection record requires the parent `/workspaces/{workspaceId}` document to exist (checked via `exists()` or `existsAfter()` so initial batched bootstrap succeeds atomically).
7. **Admin Privilege Protection**: Clients can never self-create or modify `/admins/{uid}` — only the verified owner (`leoiainjember15@gmail.com`) can manage `/admins/{uid}`.

## 2. The "Dirty Dozen" Attack Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated read of `/workspaces/elcraft/employees/emp-anis`** (`request.auth == null`).
2. **Unverified email spoofing**: `token.email == 'leoiainjember15@gmail.com'`, `token.email_verified == false`.
3. **Non-owner signed-in Google user**: `token.email == 'attacker@gmail.com'`, `token.email_verified == true` attempting `get` or `list` on `/workspaces/elcraft/employees`.
4. **Shadow field injection on employee**: adding `{ "isAdmin": true }` to `employees/emp-anis`.
5. **ID poisoning**: writing to `employees/` with a 200-char or slash/space-containing ID (`"bad id!@#"`).
6. **Value poisoning (1MB string)**: setting `name` on a material or product to a 10,000-character string.
7. **Base64 image blob poisoning**: writing a 100KB `data:image/jpeg;base64,...` string into `photoUrl` (max 2048 bytes).
8. **Fake client timestamp**: sending `updatedAt: new Date('2099-01-01')` instead of `serverTimestamp()` (`request.time`).
9. **Wrong workspace ID**: writing to `/workspaces/other-store/products/prd-1`.
10. **Self-promotion in `/admins/{uid}`**: non-owner user creating `/admins/<their-uid>` with `{ role: 'owner' }`.
11. **Mutating immutable `ownerEmail` / `createdAt`** on `/workspaces/elcraft`.
12. **Unbounded array injection**: submitting a `beads` array with 500 elements on a product (max 100).
