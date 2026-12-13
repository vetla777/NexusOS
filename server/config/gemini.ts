import { GoogleGenAI } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

export function getGeminiApiKey(): string {
  const raw =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    '';
  return raw.trim().replace(/^["']|["']$/g, '').trim();
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in server environment variables. Configure it on the server to enable AI agents.',
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'nexusos-server/1.0',
        },
      },
    });
  }
  return cachedClient;
}

export function getGeminiModel(preferredModel?: string): string {
  const candidate = preferredModel?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
  const prohibited = new Set([
    'gemini-1.5-flash',
    'gemini-1.5-pro',
    'gemini-pro',
    'gemini-2.0-flash',
    'gemini-2.0-pro',
    'gemini-2.0-flash-thinking',
  ]);
  if (prohibited.has(candidate)) {
    return 'gemini-4-hydrogen';
  }
  return candidate;
}

export function classifyGeminiError(err: unknown): {
  statusCode: number;
  code: string;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown AI error');
  if (/GEMINI_API_KEY is not configured/i.test(raw)) {
    return {
      statusCode: 503,
      code: 'MISSING_API_KEY',
      message: raw,
    };
  }
  if (/PERMISSION_DENIED|API_KEY_INVALID|403|401/i.test(raw)) {
    return {
      statusCode: 403,
      code: 'AI_AUTH_ERROR',
      message:
        'Gemini API authentication failed. Verify your GEMINI_API_KEY in server environment variables.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    return {
      statusCode: 429,
      code: 'RATE_LIMITED',
      message:
        'Gemini API quota limit reached (429). Retry shortly or check your API billing quota.',
    };
  }
  if (/NOT_FOUND|404/i.test(raw)) {
    return {
      statusCode: 404,
      code: 'MODEL_NOT_FOUND',
      message: `Configured Gemini model ("${getGeminiModel()}") was not found. Update GEMINI_MODEL to a supported model such as gemini-4-hydrogen.`,
    };
  }
  return {
    statusCode: 500,
    code: 'AI_EXECUTION_ERROR',
    message: raw,
  };
}

export async function withGeminiRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /429|500|502|503|504|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 400 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}
