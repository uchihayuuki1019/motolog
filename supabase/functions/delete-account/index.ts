// MotoLog: アカウント完全削除（退会）Edge Function
// - Authorization ヘッダー（JWT）をサーバー側で検証し、必ずサーバー取得の user.id のみを対象とする
// - リクエストボディの { confirm: "DELETE" } を必須チェック
// - owner_admins 在籍者は誤削除防止のため 403 で保護
// - 全 Storage バケットの本人ファイルを再帰削除した後に auth.admin.deleteUser(user.id) を実行
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import {
  buildCorsHeaders,
  jsonResponse,
  requireAuthenticatedUser,
} from '../_shared/corsAndAuth.ts';

const STORAGE_TARGETS: Array<{ bucket: string; prefixes: (userId: string) => string[] }> = [
  {
    bucket: 'maintenance-photos',
    prefixes: (uid) => [uid, `avatars/${uid}`],
  },
  {
    bucket: 'feedback-attachments',
    prefixes: (uid) => [uid],
  },
];

const STORAGE_REMOVE_BATCH_SIZE = 100;

/**
 * 指定バケット・プレフィックス配下の全オブジェクトパスを再帰的に収集する
 */
async function listStorageFilesRecursively(
  adminClient: SupabaseClient,
  bucket: string,
  prefix: string,
  depth = 0
): Promise<string[]> {
  if (depth > 8) return [];
  const collected: string[] = [];
  let offset = 0;
  const limit = 100;

  while (true) {
    const { data, error } = await adminClient.storage.from(bucket).list(prefix, {
      limit,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error || !Array.isArray(data) || data.length === 0) {
      break;
    }

    for (const entry of data) {
      const name = String(entry?.name || '').trim();
      if (!name || name === '.emptyFolderPlaceholder') continue;
      const fullPath = prefix ? `${prefix}/${name}` : name;
      // Supabase Storage list ではフォルダは id === null（または metadata === null）で返る
      const isFolder = entry.id == null && entry.metadata == null;
      if (isFolder) {
        const children = await listStorageFilesRecursively(adminClient, bucket, fullPath, depth + 1);
        collected.push(...children);
      } else {
        collected.push(fullPath);
      }
    }

    if (data.length < limit) break;
    offset += limit;
  }

  return collected;
}

async function purgeUserStorageFiles(
  adminClient: SupabaseClient,
  userId: string
): Promise<{ deletedCount: number }> {
  let deletedCount = 0;

  for (const target of STORAGE_TARGETS) {
    const fileSet = new Set<string>();
    for (const prefix of target.prefixes(userId)) {
      const files = await listStorageFilesRecursively(adminClient, target.bucket, prefix);
      for (const f of files) fileSet.add(f);
    }

    const allFiles = Array.from(fileSet);
    for (let i = 0; i < allFiles.length; i += STORAGE_REMOVE_BATCH_SIZE) {
      const batch = allFiles.slice(i, i + STORAGE_REMOVE_BATCH_SIZE);
      const { error } = await adminClient.storage.from(target.bucket).remove(batch);
      if (error) {
        console.warn(`[delete-account] storage remove warning (${target.bucket}):`, error.message);
      } else {
        deletedCount += batch.length;
      }
    }
  }

  return { deletedCount };
}

/**
 * 念のため外部キー差異がある環境でも詰まらないよう、本人関連の参加・招待レコードを先行整理する
 * （他ユーザーの車両・旅ログ本体は一切削除しない）
 */
async function cleanupAuxiliaryUserRows(adminClient: SupabaseClient, userId: string): Promise<void> {
  const safeDelete = async (table: string, filterFn: (q: any) => any) => {
    try {
      const { error } = await filterFn(adminClient.from(table).delete());
      if (error && error.code !== '42P01' && error.code !== 'PGRST205') {
        console.warn(`[delete-account] pre-cleanup warning (${table}):`, error.message);
      }
    } catch (err) {
      console.warn(`[delete-account] pre-cleanup exception (${table}):`, err);
    }
  };

  await safeDelete('feedback_reports', (q) => q.eq('user_id', userId));
  await safeDelete('invitations', (q) => q.or(`inviter_id.eq.${userId},invitee_id.eq.${userId}`));
  await safeDelete('friendships', (q) =>
    q.or(`user_low.eq.${userId},user_high.eq.${userId},requested_by.eq.${userId}`)
  );
  await safeDelete('trip_members', (q) => q.eq('user_id', userId));
  await safeDelete('bike_members', (q) => q.eq('user_id', userId));
  await safeDelete('trip_invites', (q) => q.eq('created_by', userId));
  await safeDelete('bike_invites', (q) => q.eq('created_by', userId));
}

export async function handleDeleteAccountRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, 405, {
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      message: 'POST リクエストのみ受け付けています。',
    });
  }

  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) return auth.response;
  const userId = auth.userId;

  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object') {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    return jsonResponse(req, 400, {
      ok: false,
      code: 'INVALID_JSON',
      message: 'リクエスト形式が不正です。',
    });
  }

  if (body.confirm !== 'DELETE') {
    return jsonResponse(req, 400, {
      ok: false,
      code: 'CONFIRMATION_REQUIRED',
      message: 'アカウント削除の確認文字列が一致しません。',
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(req, 500, {
      ok: false,
      code: 'SERVER_CONFIG_ERROR',
      message: 'サーバー設定（SUPABASE_SERVICE_ROLE_KEY）が未構成です。',
    });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // オーナー管理アカウントの誤削除防止
  const { data: ownerRow, error: ownerErr } = await adminClient
    .from('owner_admins')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();

  if (ownerErr && ownerErr.code !== '42P01' && ownerErr.code !== 'PGRST205') {
    console.error('[delete-account] owner_admins check failed:', ownerErr.message);
    return jsonResponse(req, 500, {
      ok: false,
      code: 'OWNER_CHECK_FAILED',
      message: '管理者権限の確認に失敗したため削除を中断しました。',
    });
  }
  if (ownerRow?.user_id) {
    return jsonResponse(req, 403, {
      ok: false,
      code: 'OWNER_ACCOUNT_PROTECTED',
      message: '運営オーナーアカウントは安全保護のためアプリからは削除できません。',
    });
  }

  // 1. Storage 内の本人オブジェクト（メイン画像・サムネイル・アバター・フィードバック添付）を先行削除
  const { deletedCount } = await purgeUserStorageFiles(adminClient, userId);

  // 2. 関連テーブルの事前整理（ON DELETE CASCADE と併用して確実にクリーンアップ）
  await cleanupAuxiliaryUserRows(adminClient, userId);

  // 3. auth.users からユーザーを完全削除（関連テーブルは ON DELETE CASCADE で一括削除）
  const { error: deleteErr } = await adminClient.auth.admin.deleteUser(userId);
  if (deleteErr) {
    console.error('[delete-account] auth.admin.deleteUser failed:', deleteErr.message);
    return jsonResponse(req, 500, {
      ok: false,
      code: 'DELETE_USER_FAILED',
      message: 'アカウント削除処理に失敗しました。時間をおいて再度お試しください。',
    });
  }

  return jsonResponse(req, 200, {
    ok: true,
    deletedStorageFiles: deletedCount,
    message: 'アカウントと関連データを完全に削除しました。',
  });
}

if (import.meta.main) {
  Deno.serve(handleDeleteAccountRequest);
}
