// Supabase Edge Function: resolve-maps-url
// Google マップ共有URL（maps.app.goo.gl 等）を厳格な SSRF 対策のもとで展開して最終 URL を返す
import {
  buildCorsHeaders,
  fetchWithTimeout,
  jsonResponse,
  requireAuthenticatedUser,
} from '../_shared/corsAndAuth.ts';

const ALLOWED_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'www.google.com',
  'google.com',
  'maps.google.com',
  'google.co.jp',
  'www.google.co.jp',
]);

const MAX_HOPS = 5;
const HOP_TIMEOUT_MS = 6000;

function extractFirstHttpsUrl(rawInput: string): string | null {
  const text = String(rawInput || '').trim();
  if (!text) return null;
  const match = text.match(/https:\/\/[^\s<>"'\]）)」』]+/i);
  if (!match) return null;
  return match[0].replace(/[.,;!?。、]+$/, '');
}

function validateAllowedMapsUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; code: string; message: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      code: 'INVALID_URL',
      message: '有効な URL 形式ではありません。',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'DISALLOWED_PROTOCOL',
      message: 'https:// の Google マップ URL のみ対応しています。',
    };
  }

  if (parsed.username || parsed.password || parsed.port) {
    return {
      ok: false,
      code: 'DISALLOWED_URL_FORMAT',
      message: '許可されていない URL 形式です。',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_MAPS_HOSTS.has(host)) {
    return {
      ok: false,
      code: 'DISALLOWED_HOST',
      message: `許可されていないドメインです（${host}）。Google マップの共有リンクを指定してください。`,
    };
  }

  return { ok: true, url: parsed };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, 405, {
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      message: 'POST リクエストのみ対応しています。',
    });
  }

  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) return auth.response;

  let body: { text?: string; url?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse(req, 400, {
      ok: false,
      code: 'INVALID_JSON',
      message: 'リクエスト本文の JSON が不正です。',
    });
  }

  const rawText = String(body?.url || body?.text || '').trim();
  if (rawText.length > 4000) {
    return jsonResponse(req, 400, {
      ok: false,
      code: 'INPUT_TOO_LONG',
      message: '入力テキストが長すぎます。',
    });
  }

  const extracted = extractFirstHttpsUrl(rawText);
  if (!extracted) {
    return jsonResponse(req, 400, {
      ok: false,
      code: 'URL_NOT_FOUND',
      message: '入力から https:// の URL を見つけられませんでした。',
    });
  }

  const initialCheck = validateAllowedMapsUrl(extracted);
  if (!initialCheck.ok) {
    return jsonResponse(req, 400, {
      ok: false,
      code: initialCheck.code,
      message: initialCheck.message,
    });
  }

  let currentUrl = initialCheck.url.toString();
  let hops = 0;

  try {
    for (let i = 0; i < MAX_HOPS; i += 1) {
      const check = validateAllowedMapsUrl(currentUrl);
      if (!check.ok) {
        return jsonResponse(req, 400, {
          ok: false,
          code: check.code,
          message: check.message,
        });
      }

      // 短縮リンクでないフル Google マップ URL に座標情報が含まれていればそのまま終了
      const host = check.url.hostname.toLowerCase();
      if (
        host !== 'maps.app.goo.gl' &&
        host !== 'goo.gl' &&
        (/\/maps\/(dir|place)\//i.test(check.url.pathname) || /@-?\d+\.\d+,-?\d+\.\d+/.test(currentUrl))
      ) {
        break;
      }

      const res = await fetchWithTimeout(
        currentUrl,
        {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent': 'MotoLogRouteResolver/1.0',
            Accept: 'text/html,application/xhtml+xml',
          },
        },
        HOP_TIMEOUT_MS
      );

      // レスポンスボディは消費せず即座にキャンセルしてメモリ節約
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        let nextUrlStr: string;
        try {
          nextUrlStr = new URL(location, currentUrl).toString();
        } catch {
          return jsonResponse(req, 400, {
            ok: false,
            code: 'INVALID_REDIRECT',
            message: 'リダイレクト先 URL が不正です。',
          });
        }
        const nextCheck = validateAllowedMapsUrl(nextUrlStr);
        if (!nextCheck.ok) {
          return jsonResponse(req, 400, {
            ok: false,
            code: nextCheck.code,
            message: 'リダイレクト先が許可されていないドメインでした。',
          });
        }
        currentUrl = nextCheck.url.toString();
        hops += 1;
        continue;
      }

      break;
    }

    return jsonResponse(req, 200, {
      ok: true,
      resolvedUrl: currentUrl,
      hops,
    });
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return jsonResponse(req, isAbort ? 504 : 502, {
      ok: false,
      code: isAbort ? 'UPSTREAM_TIMEOUT' : 'RESOLVE_FAILED',
      message: isAbort
        ? 'Google マップ URL の展開がタイムアウトしました。少し待ってから再試行してください。'
        : 'Google マップ URL の展開に失敗しました。',
    });
  }
});
