/**
 * Security Rule Verification Matrix for NexusOS
 * Documents the 12 adversarial test cases enforced by firestore.rules.
 */
export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Shadow field injection on workspace create', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Cross-workspace workspaceId mismatch', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Owner identity spoofing on workspace create', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Viewer self-escalation to ADMIN role', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Viewer creating financial/sales records', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Audit log update or delete attempt', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Unverified email write attempt', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Document ID poisoning (>128 chars or invalid chars)', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Cross-workspace list query scraping', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'User PII document read by non-owner', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Client-forged createdAt timestamp', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Mutation of terminal ROLLED_BACK import status', expected: 'PERMISSION_DENIED' },
] as const;
