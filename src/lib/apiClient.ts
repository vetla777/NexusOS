import { auth } from './firebase';

export async function apiPost<TResponse>(path: string, body: unknown): Promise<TResponse> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to run this operation.');
  }
  const token = await user.getIdToken();
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & TResponse;
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data;
}

export async function apiGet<TResponse>(path: string): Promise<TResponse> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to run this operation.');
  }
  const token = await user.getIdToken();
  const res = await fetch(path, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & TResponse;
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data;
}

