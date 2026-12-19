/**
 * 写真アップロード共通の重複検知ユーティリティ
 * - 第1段階: 圧縮前の元ファイルバイト列から SHA-256 完全一致判定（必須・自動スキップ）
 * - 第2段階: 9×8 グレースケール 64bit dHash のハミング距離 <= 2 による類似検知（確認ダイアログ）
 * - IndexedDB + メモリキャッシュでスコープ別にハッシュを保持（SQL変更不要・CORS/通信失敗時は安全フォールバック）
 */

const DEDUPE_DB_NAME = 'motolog_photo_dedupe_v1';
const DEDUPE_DB_VERSION = 1;
const DEDUPE_STORE_NAME = 'photo_hashes';

const memoryByScope = new Map(); // scopeKey -> Map(entryKey -> { sha256, dhash, fileSize, updatedAt })
const memoryByPath = new Map(); // path -> { sha256, dhash, fileSize, updatedAt }
let dbOpenPromise = null;

function openDedupeDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbOpenPromise) return dbOpenPromise;
  dbOpenPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DEDUPE_DB_NAME, DEDUPE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DEDUPE_STORE_NAME)) {
          const store = db.createObjectStore(DEDUPE_STORE_NAME, { keyPath: 'key' });
          store.createIndex('by_scope', 'scopeKey', { unique: false });
          store.createIndex('by_path', 'path', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbOpenPromise;
}

async function idbGetByScope(scopeKey) {
  const db = await openDedupeDb();
  if (!db || !scopeKey) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DEDUPE_STORE_NAME, 'readonly');
      const idx = tx.objectStore(DEDUPE_STORE_NAME).index('by_scope');
      const req = idx.getAll(IDBKeyRange.only(String(scopeKey)));
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbGetByPath(path) {
  const db = await openDedupeDb();
  if (!db || !path) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DEDUPE_STORE_NAME, 'readonly');
      const idx = tx.objectStore(DEDUPE_STORE_NAME).index('by_path');
      const req = idx.get(String(path));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutRecord(record) {
  const db = await openDedupeDb();
  if (!db || !record?.key) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DEDUPE_STORE_NAME, 'readwrite');
      tx.objectStore(DEDUPE_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * ArrayBuffer / Uint8Array から SHA-256 の 64 文字 HEX を計算する
 */
export async function computeSha256Hex(buffer) {
  if (!buffer) return '';
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength === 0) return '';
  if (typeof crypto !== 'undefined' && crypto?.subtle?.digest) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const arr = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < arr.length; i += 1) {
      hex += arr[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  return '';
}

/**
 * 9×8 グレースケールピクセル配列（72要素）から 64bit dHash（16文字 HEX）を計算する
 */
export function computeDHashFromGray9x8(gray72) {
  if (!gray72 || gray72.length < 72) return '';
  let hex = '';
  let nibble = 0;
  let bitPos = 0;
  for (let y = 0; y < 8; y += 1) {
    const rowOff = y * 9;
    for (let x = 0; x < 8; x += 1) {
      const bit = gray72[rowOff + x] > gray72[rowOff + x + 1] ? 1 : 0;
      nibble = (nibble << 1) | bit;
      bitPos += 1;
      if (bitPos === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bitPos = 0;
      }
    }
  }
  return hex;
}

/**
 * 2 つの 64bit HEX dHash のハミング距離（0〜64）を返す。比較不能時は 64 を返す。
 */
export function hammingDistanceHex64(hexA, hexB) {
  const a = String(hexA || '').trim().toLowerCase();
  const b = String(hexB || '').trim().toLowerCase();
  if (a.length !== 16 || b.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i += 1) {
    const va = parseInt(a[i], 16);
    const vb = parseInt(b[i], 16);
    if (Number.isNaN(va) || Number.isNaN(vb)) return 64;
    let xor = va ^ vb;
    while (xor) {
      dist += xor & 1;
      xor >>= 1;
    }
  }
  return dist;
}

/**
 * Blob / File から軽量 9×8 グレースケール dHash（64bit HEX）を計算する
 */
export async function computeBlobDHash(blob) {
  if (!blob || typeof document === 'undefined') return '';
  try {
    let source = null;
    let objectUrl = '';
    let shouldCloseBitmap = false;
    if (typeof createImageBitmap === 'function') {
      try {
        source = await createImageBitmap(blob);
        shouldCloseBitmap = true;
      } catch {
        source = null;
      }
    }
    if (!source) {
      objectUrl = URL.createObjectURL(blob);
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = objectUrl;
      });
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 9;
      canvas.height = 8;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return '';
      ctx.drawImage(source, 0, 0, 9, 8);
      const data = ctx.getImageData(0, 0, 9, 8).data;
      const gray = new Float32Array(72);
      for (let i = 0; i < 72; i += 1) {
        const off = i * 4;
        gray[i] = data[off] * 0.299 + data[off + 1] * 0.587 + data[off + 2] * 0.114;
      }
      return computeDHashFromGray9x8(gray);
    } finally {
      if (shouldCloseBitmap && source?.close) {
        try {
          source.close();
        } catch {
          // ignore
        }
      }
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    return '';
  }
}

/**
 * 圧縮前の元 File / Blob から SHA-256 と dHash を両方計算する
 */
export async function computePhotoFingerprints(fileOrBlob) {
  if (!fileOrBlob) return { sha256: '', dhash: '', fileSize: 0 };
  let sha256 = '';
  try {
    const buf = await fileOrBlob.arrayBuffer();
    sha256 = await computeSha256Hex(buf);
  } catch {
    sha256 = '';
  }
  const dhash = await computeBlobDHash(fileOrBlob);
  return {
    sha256,
    dhash,
    fileSize: Number(fileOrBlob.size || 0),
  };
}

/**
 * アップロード完了または保存した写真のハッシュをスコープ＆パス別に記憶する
 */
export async function rememberPhotoFingerprint({ scopeKey = '', path = '', sha256 = '', dhash = '', fileSize = 0 }) {
  const cleanScope = String(scopeKey || '').trim();
  const cleanPath = String(path || '').trim();
  if (!sha256 && !dhash) return;
  const updatedAt = Date.now();
  const entry = {
    sha256: String(sha256 || ''),
    dhash: String(dhash || ''),
    fileSize: Number(fileSize || 0),
    updatedAt,
  };
  if (cleanPath) {
    memoryByPath.set(cleanPath, entry);
  }
  if (cleanScope) {
    let scopeMap = memoryByScope.get(cleanScope);
    if (!scopeMap) {
      scopeMap = new Map();
      memoryByScope.set(cleanScope, scopeMap);
    }
    const entryKey = cleanPath || sha256 || dhash;
    scopeMap.set(entryKey, entry);
    await idbPutRecord({
      key: `${cleanScope}::${entryKey}`,
      scopeKey: cleanScope,
      path: cleanPath,
      ...entry,
    });
  } else if (cleanPath) {
    await idbPutRecord({
      key: `path::${cleanPath}`,
      scopeKey: '',
      path: cleanPath,
      ...entry,
    });
  }
}

/**
 * 指定スコープ内の既存写真ハッシュを取得する（未記録分はオンデマンドで軽量計算・CORS失敗時は安全フォールバック）
 */
async function collectExistingFingerprints(scopeKey, existingPhotos = [], inFormHashes = []) {
  const shaSet = new Set();
  const dhashList = [];
  const knownByPath = new Map();

  const addFp = (fp) => {
    if (!fp) return;
    if (fp.sha256) shaSet.add(fp.sha256);
    if (fp.dhash && fp.dhash.length === 16) dhashList.push(fp.dhash);
  };

  // 1. 同一フォーム内の既選択ハッシュ
  for (const h of inFormHashes || []) {
    addFp(h);
  }

  // 2. スコープ別メモリ＆IndexedDB キャッシュ
  if (scopeKey) {
    const memScope = memoryByScope.get(scopeKey);
    if (memScope) {
      for (const [k, fp] of memScope.entries()) {
        knownByPath.set(k, fp);
        addFp(fp);
      }
    }
    const stored = await idbGetByScope(scopeKey);
    for (const rec of stored) {
      const k = rec.path || rec.sha256 || rec.dhash;
      if (k && !knownByPath.has(k)) knownByPath.set(k, rec);
      addFp(rec);
    }
  }

  // 3. 既存写真メタデータ（sha256/dhash が既にあるものは即利用、無いものだけオンデマンド取得・上限 24 枚）
  let fetchedCount = 0;
  for (const item of existingPhotos || []) {
    if (!item) continue;
    const p = String(item.path || '').trim();
    const u = String(item.url || '').trim();
    if (item.sha256 || item.dhash) {
      addFp(item);
      continue;
    }
    if (p) {
      const memP = memoryByPath.get(p) || knownByPath.get(p);
      if (memP) {
        addFp(memP);
        continue;
      }
      const idbP = await idbGetByPath(p);
      if (idbP) {
        memoryByPath.set(p, idbP);
        addFp(idbP);
        continue;
      }
    }
    if (!u || fetchedCount >= 24) continue;
    // オンデマンド軽量取得（CORS/通信失敗時は無音フォールバック）
    fetchedCount += 1;
    try {
      const res = await fetch(u, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) continue;
      const blob = await res.blob();
      if (!blob || blob.size === 0) continue;
      const fp = await computePhotoFingerprints(blob);
      if (fp.sha256 || fp.dhash) {
        addFp(fp);
        await rememberPhotoFingerprint({
          scopeKey,
          path: p || u.slice(0, 180),
          sha256: fp.sha256,
          dhash: fp.dhash,
          fileSize: fp.fileSize,
        });
      }
    } catch {
      // CORS / オフライン等は無視してアップロードを妨げない
    }
  }

  return { shaSet, dhashList };
}

/**
 * 選択された File 配列に対して 2 段階重複検知（SHA-256 完全一致ブロック + dHash 類似確認）を実行する
 */
export async function filterDuplicatePhotoFiles(
  files,
  {
    scopeKey = '',
    existingPhotos = [],
    inFormHashes = [],
    dhashThreshold = 2,
    confirmSimilar = null,
  } = {}
) {
  const list = Array.from(files || []).filter(Boolean);
  if (list.length === 0) {
    return {
      accepted: [],
      exactDuplicateCount: 0,
      similarSkippedCount: 0,
      totalSkippedCount: 0,
      notificationMessage: '',
    };
  }

  const { shaSet, dhashList } = await collectExistingFingerprints(
    scopeKey,
    existingPhotos,
    inFormHashes
  );

  const accepted = [];
  let exactDuplicateCount = 0;
  let similarSkippedCount = 0;

  for (const file of list) {
    const fp = await computePhotoFingerprints(file);

    // 1) SHA-256 完全一致は必ずブロック（スキップ）
    if (fp.sha256 && shaSet.has(fp.sha256)) {
      exactDuplicateCount += 1;
      continue;
    }

    // 2) dHash ハミング距離 <= dhashThreshold の類似写真はユーザーに確認
    let minDist = 64;
    if (fp.dhash && dhashList.length > 0) {
      for (const existingDh of dhashList) {
        const d = hammingDistanceHex64(fp.dhash, existingDh);
        if (d < minDist) minDist = d;
        if (minDist === 0) break;
      }
    }

    if (minDist <= dhashThreshold) {
      let allowSimilar = false;
      if (typeof confirmSimilar === 'function') {
        allowSimilar = Boolean(await confirmSimilar({ file, distance: minDist }));
      } else if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        allowSimilar = window.confirm('よく似た写真がすでにあります。追加しますか？');
      }
      if (!allowSimilar) {
        similarSkippedCount += 1;
        continue;
      }
    }

    accepted.push({
      file,
      sha256: fp.sha256,
      dhash: fp.dhash,
      fileSize: fp.fileSize,
    });
    if (fp.sha256) shaSet.add(fp.sha256);
    if (fp.dhash) dhashList.push(fp.dhash);
  }

  const totalSkippedCount = exactDuplicateCount + similarSkippedCount;
  let notificationMessage = '';
  if (exactDuplicateCount > 0) {
    if (list.length === 1 && accepted.length === 0) {
      notificationMessage = '同じ写真がすでに追加されています';
    } else {
      notificationMessage = `同じ写真があるため ${exactDuplicateCount} 枚スキップしました`;
    }
  } else if (similarSkippedCount > 0) {
    notificationMessage =
      list.length === 1 && accepted.length === 0
        ? 'よく似た写真の追加をキャンセルしました'
        : `よく似た写真 ${similarSkippedCount} 枚をスキップしました`;
  }

  return {
    accepted,
    exactDuplicateCount,
    similarSkippedCount,
    totalSkippedCount,
    notificationMessage,
  };
}
