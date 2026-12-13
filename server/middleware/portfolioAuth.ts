import fs from 'fs';
import path from 'path';
import type { PortfolioRole, PortfolioWorkspaceAccess } from '../../src/types/nexus.ts';
import { verifyWorkspaceMembership, WorkspaceAuthError } from './auth.ts';

export class PortfolioAuthError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface VerifiedPortfolioMember {
  portfolioId: string;
  uid: string;
  role: PortfolioRole;
  assignedWorkspaceIds: string[];
  status: 'ACTIVE' | 'REVOKED';
}

const VALID_PORTFOLIO_ROLES: PortfolioRole[] = [
  'PORTFOLIO_OWNER',
  'PORTFOLIO_ADMIN',
  'COMPANY_ADMIN',
  'COMPANY_ANALYST',
  'COMPANY_VIEWER',
];

function getFirebaseConfig(): { projectId: string; databaseId: string } {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new PortfolioAuthError(500, 'firebase-applet-config.json not found.');
  }
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
    projectId?: string;
    firestoreDatabaseId?: string;
  };
  if (!raw.projectId || raw.projectId === 'remixed-project-id') {
    throw new PortfolioAuthError(500, 'Firebase projectId is not configured.');
  }
  return {
    projectId: raw.projectId,
    databaseId: raw.firestoreDatabaseId || '(default)',
  };
}

interface FirestoreFieldVal {
  stringValue?: string;
  arrayValue?: { values?: Array<{ stringValue?: string }> };
}

function readStringArray(field?: FirestoreFieldVal): string[] {
  const vals = field?.arrayValue?.values;
  if (!Array.isArray(vals)) return [];
  return vals
    .map((v) => v.stringValue)
    .filter((s): s is string => typeof s === 'string' && s.length > 0);
}

export async function verifyPortfolioAccess(
  idToken: string,
  uid: string,
  portfolioId: string,
): Promise<VerifiedPortfolioMember> {
  if (!portfolioId || typeof portfolioId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(portfolioId)) {
    throw new PortfolioAuthError(400, 'Invalid portfolioId format.');
  }

  const { projectId, databaseId } = getFirebaseConfig();
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId,
  )}/databases/${encodeURIComponent(databaseId)}/documents/portfolios/${encodeURIComponent(
    portfolioId,
  )}/portfolioMembers/${encodeURIComponent(uid)}`;

  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (resp.status === 403 || resp.status === 404) {
    throw new PortfolioAuthError(
      403,
      `Unauthorized portfolio access: user is not an active member of portfolio "${portfolioId}".`,
    );
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new PortfolioAuthError(
      502,
      `Unable to verify portfolio membership (${resp.status}): ${errText || resp.statusText}`,
    );
  }

  const docJson = (await resp.json()) as {
    fields?: {
      portfolioId?: FirestoreFieldVal;
      role?: FirestoreFieldVal;
      status?: FirestoreFieldVal;
      assignedWorkspaceIds?: FirestoreFieldVal;
    };
  };

  const docPortfolioId = docJson.fields?.portfolioId?.stringValue;
  const status = docJson.fields?.status?.stringValue;
  const role = docJson.fields?.role?.stringValue as PortfolioRole | undefined;
  const assignedWorkspaceIds = readStringArray(docJson.fields?.assignedWorkspaceIds);

  if (docPortfolioId && docPortfolioId !== portfolioId) {
    throw new PortfolioAuthError(403, 'Portfolio membership mismatch detected.');
  }
  if (status !== 'ACTIVE') {
    throw new PortfolioAuthError(403, 'Portfolio membership is revoked or inactive.');
  }
  if (!role || !VALID_PORTFOLIO_ROLES.includes(role)) {
    throw new PortfolioAuthError(403, 'Portfolio member role is invalid.');
  }

  return {
    portfolioId,
    uid,
    role,
    assignedWorkspaceIds,
    status: 'ACTIVE',
  };
}

export function isWorkspacePermittedInPortfolio(
  member: VerifiedPortfolioMember,
  accessRecord: Pick<PortfolioWorkspaceAccess, 'workspaceId' | 'portfolioId' | 'status' | 'allowedUids'>,
): boolean {
  if (member.status !== 'ACTIVE') return false;
  if (accessRecord.portfolioId !== member.portfolioId) return false;
  if (accessRecord.status !== 'ACTIVE') return false;
  if (!accessRecord.allowedUids.includes(member.uid)) return false;

  if (member.role === 'PORTFOLIO_OWNER' || member.role === 'PORTFOLIO_ADMIN') {
    return true;
  }
  return member.assignedWorkspaceIds.includes(accessRecord.workspaceId);
}

/**
 * Enforces double-locked cross-workspace authorization:
 * 1. User must hold an ACTIVE PortfolioMember record.
 * 2. PortfolioWorkspaceAccess link must be ACTIVE and permit this UID + role assignment.
 * 3. User must ALSO pass independent underlying workspace membership check in /workspaces/{workspaceId}/members/{uid}.
 */
export async function verifyPortfolioWorkspaceAuthorization(
  idToken: string,
  uid: string,
  member: VerifiedPortfolioMember,
  workspaceId: string,
): Promise<{ workspaceId: string; workspaceRole: string }> {
  if (!workspaceId || typeof workspaceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId)) {
    throw new PortfolioAuthError(400, `Invalid workspaceId "${workspaceId}".`);
  }

  const { projectId, databaseId } = getFirebaseConfig();
  const linkUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId,
  )}/databases/${encodeURIComponent(databaseId)}/documents/portfolios/${encodeURIComponent(
    member.portfolioId,
  )}/portfolioWorkspaceAccess/${encodeURIComponent(workspaceId)}`;

  const linkResp = await fetch(linkUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (linkResp.status === 403 || linkResp.status === 404) {
    throw new PortfolioAuthError(
      403,
      `Workspace "${workspaceId}" is not linked to portfolio "${member.portfolioId}" or access was revoked.`,
    );
  }

  if (!linkResp.ok) {
    throw new PortfolioAuthError(502, `Unable to verify portfolio workspace link (${linkResp.status}).`);
  }

  const linkJson = (await linkResp.json()) as {
    fields?: {
      workspaceId?: FirestoreFieldVal;
      portfolioId?: FirestoreFieldVal;
      status?: FirestoreFieldVal;
      allowedUids?: FirestoreFieldVal;
    };
  };

  const accessRecord: Pick<PortfolioWorkspaceAccess, 'workspaceId' | 'portfolioId' | 'status' | 'allowedUids'> = {
    workspaceId: linkJson.fields?.workspaceId?.stringValue || workspaceId,
    portfolioId: linkJson.fields?.portfolioId?.stringValue || member.portfolioId,
    status: (linkJson.fields?.status?.stringValue === 'ACTIVE' ? 'ACTIVE' : 'REVOKED'),
    allowedUids: readStringArray(linkJson.fields?.allowedUids),
  };

  if (!isWorkspacePermittedInPortfolio(member, accessRecord)) {
    throw new PortfolioAuthError(
      403,
      `Access denied for workspace "${workspaceId}" under portfolio role "${member.role}".`,
    );
  }

  try {
    const wsMember = await verifyWorkspaceMembership(idToken, uid, workspaceId);
    return { workspaceId, workspaceRole: wsMember.role };
  } catch (err) {
    if (err instanceof WorkspaceAuthError) {
      throw new PortfolioAuthError(
        err.statusCode,
        `Cross-workspace gate denied "${workspaceId}": ${err.message}`,
      );
    }
    throw err;
  }
}
