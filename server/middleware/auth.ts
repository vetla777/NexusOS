import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';
import type { UserRole } from '../../src/types/nexus.ts';

export interface AuthenticatedRequest extends Request {
  user?: {
    uid: string;
    email?: string;
    emailVerified: boolean;
  };
  idToken?: string;
}

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function getFirebaseConfig(): { projectId: string; databaseId: string } {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('firebase-applet-config.json not found.');
  }
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
  if (!raw.projectId || raw.projectId === 'remixed-project-id') {
    throw new Error('Firebase projectId is not configured.');
  }
  return {
    projectId: raw.projectId,
    databaseId: raw.firestoreDatabaseId || '(default)',
  };
}

function getAdminAuth() {
  const { projectId } = getFirebaseConfig();
  const app = getApps().length ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}

export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Bearer authorization token.' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Empty authorization token.' });
    return;
  }

  try {
    const decoded = await getAdminAuth().verifyIdToken(token);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Verified email is required to access workspace APIs.' });
      return;
    }
    req.user = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: Boolean(decoded.email_verified),
    };
    req.idToken = token;
    next();
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Invalid or expired Firebase ID token.',
    });
  }
}

const VALID_ROLES: UserRole[] = [
  'ADMIN',
  'OWNER',
  'ANALYST',
  'OPERATIONS_MANAGER',
  'VIEWER',
];

export interface VerifiedWorkspaceMember {
  workspaceId: string;
  uid: string;
  role: UserRole;
  status: 'ACTIVE' | 'REVOKED';
}

/**
 * Verifies workspace membership and authoritative role directly against Firestore
 * using the caller's verified Firebase ID token, enforcing server-side workspace isolation.
 */
export async function verifyWorkspaceMembership(
  idToken: string,
  uid: string,
  workspaceId: string,
): Promise<VerifiedWorkspaceMember> {
  if (!workspaceId || typeof workspaceId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspaceId)) {
    throw new WorkspaceAuthError(400, 'Invalid workspaceId format.');
  }

  const { projectId, databaseId } = getFirebaseConfig();
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId,
  )}/databases/${encodeURIComponent(databaseId)}/documents/workspaces/${encodeURIComponent(
    workspaceId,
  )}/members/${encodeURIComponent(uid)}`;

  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (resp.status === 403 || resp.status === 404) {
    throw new WorkspaceAuthError(
      403,
      `Unauthorized workspace access: user is not an active member of workspace "${workspaceId}".`,
    );
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new WorkspaceAuthError(
      502,
      `Unable to verify workspace membership (${resp.status}): ${errText || resp.statusText}`,
    );
  }

  const docJson = (await resp.json()) as {
    fields?: {
      role?: { stringValue?: string };
      status?: { stringValue?: string };
      workspaceId?: { stringValue?: string };
    };
  };

  const status = docJson.fields?.status?.stringValue;
  const role = docJson.fields?.role?.stringValue as UserRole | undefined;
  const docWsId = docJson.fields?.workspaceId?.stringValue;

  if (docWsId && docWsId !== workspaceId) {
    throw new WorkspaceAuthError(403, 'Workspace membership mismatch detected.');
  }
  if (status !== 'ACTIVE') {
    throw new WorkspaceAuthError(403, 'Workspace membership is revoked or inactive.');
  }
  if (!role || !VALID_ROLES.includes(role)) {
    throw new WorkspaceAuthError(403, 'Workspace member role is invalid.');
  }

  return {
    workspaceId,
    uid,
    role,
    status: 'ACTIVE',
  };
}

export class WorkspaceAuthError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}
