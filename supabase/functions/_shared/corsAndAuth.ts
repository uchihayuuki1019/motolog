// Supabase Edge Functions 共通: CORS（許可オリジン制限）・JWT 認証検証・タイムアウト付き fetch
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'https://uchihayuuki1019.github.io',
  'http://localhost:5173',
  'http://localhost:8080',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:8080',
  'http://127.0.0.1:8798',
]);

function getAllowedOrigins(): Set<string> {
  const set = new Set(DEFAULT_ALLOWED_ORIGINS);
  const extra = Deno.env.get('ALLOWED_ORIGINS') || '';
  for (const item of extra.split(',')) {
    const clean = item.trim().replace(/\/+$/, '');
    if (clean) set.add(clean);
  }
  return set;
}

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = (req.headers.get('origin') || '').trim().replace(/\/+$/, '');
  const allowed = getAllowedOrigins();
  const matchedOrigin = origin && allowed.has(origin) ? origin : 'https://uchihayuuki1019.github.io';
  return {
    'Access-Control-Allow-Origin': matchedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export function isOriginAllowed(req: Request): boolean {
  const origin = (req.headers.get('origin') || '').trim().replace(/\/+$/, '');
  // ブラウザ外（curl等）で Origin が空の場合は JWT 検証に委ねる
  if (!origin) return true;
  return getAllowedOrigins().has(origin);
}

export function jsonResponse(
  req: Request,
  status: number,
  body: Record<string, unknown>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * 認証済みユーザー（有効な Supabase JWT）を検証する
 */
export async function requireAuthenticatedUser(
  req: Request
): Promise<{ ok: true; userId: string } | { ok: false; response: Response }> {
  if (!isOriginAllowed(req)) {
    return {
      ok: false,
      response: jsonResponse(req, 403, {
        ok: false,
        code: 'FORBIDDEN_ORIGIN',
        message: '許可されていないオリジンからのリクエストです。',
      }),
    };
  }

  const authHeader = req.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : '';
  if (!token) {
    return {
      ok: false,
      response: jsonResponse(req, 401, {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'ログイン（有効な認証トークン）が必要です。',
      }),
    };
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      ok: false,
      response: jsonResponse(req, 500, {
        ok: false,
        code: 'SERVER_CONFIG_ERROR',
        message: 'Supabase 環境変数が設定されていません。',
      }),
    };
  }

  const client = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user?.id) {
    return {
      ok: false,
      response: jsonResponse(req, 401, {
        ok: false,
        code: 'INVALID_JWT',
        message: '認証セッションが無効または期限切れです。再ログインしてください。',
      }),
    };
  }

  return { ok: true, userId: data.user.id };
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
