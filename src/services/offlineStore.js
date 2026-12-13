/**
 * MotoLog オフラインファースト用ローカル永続ストア（IndexedDB）
 * - snapshots ストア: ユーザーごとの全データ（設定・車両・給油・整備・旅・共有・プロフィール）
 * - outbox ストア: 圏外・オフライン時の書き込み未同期キュー（FIFO・Blob写真対応）
 */

const DB_NAME = 'motolog_offline_db_v1';
const DB_VERSION = 1;
const STORE_SNAPSHOTS = 'snapshots';
const STORE_OUTBOX = 'outbox';
const LAST_USER_KEY = 'motolog_last_auth_user_v1';

let dbPromise = null;

function generateOpId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `op-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isIndexedDbSupported() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openOfflineDb() {
  if (!isIndexedDbSupported()) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
          db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'userId' });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          const outbox = db.createObjectStore(STORE_OUTBOX, { keyPath: 'opId' });
          outbox.createIndex('by_user', 'userId', { unique: false });
          outbox.createIndex('by_created', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        console.warn('[MotoLog] IndexedDB open failed:', req.error);
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        console.warn('[MotoLog] IndexedDB open blocked');
        dbPromise = null;
        resolve(null);
      };
    } catch (err) {
      console.warn('[MotoLog] IndexedDB unavailable:', err);
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function runTx(storeName, mode, executor) {
  return openOfflineDb().then((db) => {
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let resultValue = null;
        const maybeReq = executor(store, (val) => {
          resultValue = val;
        });
        if (maybeReq && typeof maybeReq === 'object' && 'onsuccess' in maybeReq) {
          maybeReq.onsuccess = () => {
            resultValue = maybeReq.result;
          };
        }
        tx.oncomplete = () => resolve(resultValue);
        tx.onerror = () => {
          console.warn(`[MotoLog] IndexedDB tx error (${storeName}):`, tx.error);
          resolve(null);
        };
        tx.onabort = () => {
          console.warn(`[MotoLog] IndexedDB tx abort (${storeName}):`, tx.error);
          resolve(null);
        };
      } catch (err) {
        console.warn(`[MotoLog] IndexedDB tx exception (${storeName}):`, err);
        resolve(null);
      }
    });
  });
}

/**
 * 圧縮済み写真オブジェクトを IndexedDB に安全に保存できる形へ正規化（Blob + DataURL 保持）
 */
export function serializePhotoForOutbox(photo) {
  if (!photo || typeof photo !== 'object') return null;
  return {
    blob: photo.blob instanceof Blob ? photo.blob : null,
    dataUrl: typeof photo.dataUrl === 'string' ? photo.dataUrl : '',
    width: Number(photo.width) || 0,
    height: Number(photo.height) || 0,
    originalSize: Number(photo.originalSize) || 0,
    compressedSize: Number(photo.compressedSize) || 0,
  };
}

/**
 * 直前にログイン済みだったユーザー情報を保存・復元（完全オフライン起動用）
 */
export function saveLastAuthUser(user) {
  if (!user?.id) return;
  try {
    localStorage.setItem(
      LAST_USER_KEY,
      JSON.stringify({
        id: String(user.id),
        email: String(user.email || ''),
        savedAt: new Date().toISOString(),
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function clearLastAuthUser() {
  try {
    localStorage.removeItem(LAST_USER_KEY);
  } catch {
    // ignore
  }
}

export function loadLastAuthUser() {
  try {
    const raw = localStorage.getItem(LAST_USER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.id) {
        return { id: String(parsed.id), email: String(parsed.email || '') };
      }
    }
  } catch {
    // ignore
  }

  // フォールバック：Supabase Auth が localStorage に保存したセッションからユーザー情報を復元
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !/^sb-.*-auth-token$/.test(k)) continue;
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const u = parsed?.user || parsed?.currentSession?.user;
      if (u?.id) {
        return { id: String(u.id), email: String(u.email || '') };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * ユーザーごとの全データスナップショットを IndexedDB へ保存
 */
export async function saveOfflineSnapshot(userId, snapshot) {
  const uid = String(userId || '').trim();
  if (!uid || !snapshot) return false;
  const record = {
    userId: uid,
    updatedAt: new Date().toISOString(),
    settings: snapshot.settings || null,
    bikes: Array.isArray(snapshot.bikes) ? snapshot.bikes : [],
    fuelLogs: Array.isArray(snapshot.fuelLogs) ? snapshot.fuelLogs : [],
    maintenanceLogs: Array.isArray(snapshot.maintenanceLogs) ? snapshot.maintenanceLogs : [],
    tripLogs: Array.isArray(snapshot.tripLogs) ? snapshot.tripLogs : [],
    bikeMembers: Array.isArray(snapshot.bikeMembers) ? snapshot.bikeMembers : [],
    profiles: Array.isArray(snapshot.profiles) ? snapshot.profiles : [],
    tripMembers: Array.isArray(snapshot.tripMembers) ? snapshot.tripMembers : [],
    tripTableMissing: Boolean(snapshot.tripTableMissing),
    sharingTableMissing: Boolean(snapshot.sharingTableMissing),
    profilesTableMissing: Boolean(snapshot.profilesTableMissing),
    tripSharingTableMissing: Boolean(snapshot.tripSharingTableMissing),
  };
  await runTx(STORE_SNAPSHOTS, 'readwrite', (store) => store.put(record));
  return true;
}

/**
 * ユーザーごとのスナップショットを IndexedDB から読み込み
 */
export async function loadOfflineSnapshot(userId) {
  const uid = String(userId || '').trim();
  if (!uid) return null;
  const record = await runTx(STORE_SNAPSHOTS, 'readonly', (store) => store.get(uid));
  return record && typeof record === 'object' ? record : null;
}

/**
 * オフライン書き込み操作を未同期キュー（outbox）に追加
 */
export async function enqueueOfflineOp(userId, op) {
  const uid = String(userId || '').trim();
  if (!uid || !op?.type) return null;
  const entry = {
    opId: op.opId || generateOpId(),
    userId: uid,
    type: String(op.type),
    entityId: op.entityId != null ? String(op.entityId) : '',
    payload: op.payload ?? null,
    options: op.options ?? null,
    createdAt: Number(op.createdAt) || Date.now(),
    retryCount: Number(op.retryCount) || 0,
    lastError: String(op.lastError || ''),
  };
  await runTx(STORE_OUTBOX, 'readwrite', (store) => store.put(entry));
  return entry;
}

/**
 * 該当ユーザーの未同期キューを時系列順（FIFO）で全件取得
 */
export async function listOfflineOps(userId) {
  const uid = String(userId || '').trim();
  if (!uid) return [];
  const items = await runTx(STORE_OUTBOX, 'readonly', (store) => {
    const idx = store.index('by_user');
    return idx.getAll(uid);
  });
  if (!Array.isArray(items)) return [];
  return items.sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
}

/**
 * 未同期キュー件数を取得
 */
export async function countOfflineOps(userId) {
  const uid = String(userId || '').trim();
  if (!uid) return 0;
  const count = await runTx(STORE_OUTBOX, 'readonly', (store) => {
    const idx = store.index('by_user');
    return idx.count(uid);
  });
  return Number.isFinite(Number(count)) ? Number(count) : 0;
}

/**
 * 同期完了した未同期キューアイテムを削除
 */
export async function removeOfflineOp(opId) {
  if (!opId) return;
  await runTx(STORE_OUTBOX, 'readwrite', (store) => store.delete(String(opId)));
}

/**
 * 再送信失敗時のエラー・リトライ回数を記録
 */
export async function updateOfflineOpError(opId, errorMessage) {
  if (!opId) return;
  const existing = await runTx(STORE_OUTBOX, 'readonly', (store) => store.get(String(opId)));
  if (!existing) return;
  const next = {
    ...existing,
    retryCount: (Number(existing.retryCount) || 0) + 1,
    lastError: String(errorMessage || '').slice(0, 300),
  };
  await runTx(STORE_OUTBOX, 'readwrite', (store) => store.put(next));
}

/**
 * ネットワーク断・オフライン起因のエラーかどうかを判定
 * （RLS違反・SQL制約エラー等の論理エラーは false を返し、そのままユーザーに通知する）
 */
export function isLikelyNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err) return false;
  const code = String(err.code || '').trim();
  // PostgreSQL / PostgREST の明確なサーバーエラーコードはオフライン扱いしない
  if (/^(22|23|42|PGRST)/i.test(code)) {
    return false;
  }
  const name = String(err.name || '');
  const msg = String(err.message || err.error_description || err || '');
  if (name === 'TypeError' && /fetch|network|load|import/i.test(msg)) {
    return true;
  }
  return /failed to fetch|networkerror|load failed|network request failed|offline|internet_disconnected|timed out|timeout|supabase sdk|接続できません|オフライン|dynamically imported module/i.test(
    msg
  );
}
