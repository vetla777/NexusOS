# NexusOS Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Workspace Isolation**: Every business record lives under `/workspaces/{workspaceId}/<collection>/{docId}` and carries `workspaceId` and `ownerId`. Cross-workspace reads or writes are impossible.
2. **Master Gate RBAC**: Membership and role (`ADMIN`, `OWNER`, `ANALYST`, `OPERATIONS_MANAGER`, `VIEWER`) are verified from `/workspaces/{workspaceId}/members/{uid}`. Client claims cannot grant roles.
3. **PII Isolation**: User profile records at `/users/{userId}` are readable and writable only by `request.auth.uid == userId`.
4. **Immutable Audit Trail**: Documents in `/workspaces/{workspaceId}/auditLogs/{logId}` are append-only (`create` allowed for verified workspace members, `update` and `delete` unconditionally denied).
5. **Temporal Integrity**: `createdAt` must equal `request.time` on `create` and remain immutable on `update`; `updatedAt` must equal `request.time` on `update`.
6. **Role-Scoped Writes**:
   - `VIEWER`: read-only across all business collections.
   - `OPERATIONS_MANAGER`: read all workspace collections; write inventory, inventoryMovements, purchaseOrders, suppliers, operationsTasks, insights (review/resolve), recommendations (approve/reject).
   - `ANALYST`: read all workspace collections; write imports, scenarios, forecasts, sales, expenses, invoices, products, customers, agentRuns, recommendations, businessRelationships.
   - `ADMIN` / `OWNER`: full workspace administration including member management and profile configuration.

## 2. Dirty Dozen Adversarial Payloads
1. **Shadow Field Injection on Workspace Create**: `{ id: "w1", name: "Acme", ownerId: "u1", authorizedUids: ["u1"], isDemo: false, onboardingCompleted: false, isSuperAdmin: true, createdAt: time, updatedAt: time }` -> **DENIED** by `hasOnly(...)`.
2. **Cross-Workspace Spoofed `workspaceId`**: Creating `/workspaces/wsA/sales/s1` with `workspaceId: "wsB"` -> **DENIED** by `incoming().workspaceId == workspaceId`.
3. **Identity Spoofing (`ownerId` mismatch)**: Creating `/workspaces/wsA` with `ownerId: "victimUid"` -> **DENIED** by `incoming().ownerId == request.auth.uid`.
4. **Self-Assigned Admin Role**: Member with `VIEWER` role updating `/workspaces/wsA/members/viewerUid` with `{ role: "ADMIN" }` -> **DENIED** by `isWorkspaceAdminOrOwner(workspaceId)`.
5. **Viewer Mutation Attempt**: Member with `VIEWER` role creating a `Sale` or `Product` -> **DENIED** by role gate.
6. **Audit Log Tampering**: Owner attempting `update` or `delete` on `/workspaces/wsA/auditLogs/log1` -> **DENIED** by `allow update, delete: if false;`.
7. **Unverified Email Write**: Request with `request.auth.token.email_verified == false` attempting `create` -> **DENIED** by `isVerified()`.
8. **ID Poisoning (1KB+ Doc ID)**: Attempting `create` at `/workspaces/wsA/products/<1500 chars>` -> **DENIED** by `isValidId()`.
9. **Blanket List Scraping**: Listing `/workspaces/wsA/sales` without `authorizedUids` membership -> **DENIED** by `allow list` resource check.
10. **PII Cross-User Read**: User B attempting `get` on `/users/userA` -> **DENIED** by `request.auth.uid == userId`.
11. **Client Timestamp Forgery**: Creating a record with `createdAt` set to a past date instead of `request.time` -> **DENIED** by `incoming().createdAt == request.time`.
12. **Terminal State Mutation on Import Rollback**: Updating a `ROLLED_BACK` import back to `COMPLETED` -> **DENIED** by terminal state lock (`existing().status != 'ROLLED_BACK'`).
