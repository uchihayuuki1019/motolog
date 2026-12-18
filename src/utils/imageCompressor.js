/**
 * クライアント側画像圧縮ユーティリティ（Canvas API）
 * 長辺 1200px 以下・JPEG 品質 0.8 に自動圧縮してストレージ容量を節約する。
 */

export function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Blob を Data URL に変換
 */
export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
    reader.readAsDataURL(blob);
  });
}

/**
 * 画像ソースを読み込む（createImageBitmap 優先で EXIF 向きを自動補正）
 */
async function loadImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // 非対応ブラウザや一部形式では Image にフォールバック
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`画像をデコードできませんでした: ${file.name || 'image'}`));
    };
    img.src = url;
  });
}

/**
 * 画像ファイルを長辺 maxDimension 以下・JPEG quality に圧縮する
 * @param {File|Blob} file
 * @param {{ maxDimension?: number, quality?: number }} options
 */
export async function compressImageFile(file, options = {}) {
  const maxDimension = options.maxDimension || 1200;
  const quality = options.quality ?? 0.8;

  const { source, width: origW, height: origH, cleanup } = await loadImageSource(file);

  try {
    let targetW = origW;
    let targetH = origH;
    const longest = Math.max(origW, origH);

    if (longest > maxDimension) {
      const scale = maxDimension / longest;
      targetW = Math.max(1, Math.round(origW * scale));
      targetH = Math.max(1, Math.round(origH * scale));
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Canvas 2D コンテキストの初期化に失敗しました');
    }

    // 透過PNG等をJPEG化する際の黒背景防止のため白で塗りつぶす
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, targetW, targetH);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('JPEG エンコードに失敗しました'));
        },
        'image/jpeg',
        quality
      );
    });

    const dataUrl = await blobToDataUrl(blob);
    const originalSize = file.size || 0;
    const compressedSize = blob.size;
    const reductionPercent =
      originalSize > 0
        ? Math.max(0, Math.round(((originalSize - compressedSize) / originalSize) * 100))
        : 0;

    return {
      blob,
      dataUrl,
      mimeType: 'image/jpeg',
      originalName: file.name || 'photo.jpg',
      originalSize,
      compressedSize,
      originalWidth: origW,
      originalHeight: origH,
      width: targetW,
      height: targetH,
      reductionPercent,
      quality,
      maxDimension,
    };
  } finally {
    cleanup();
  }
}

function formatLocalDateYmd(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return '';
  const y = dateObj.getFullYear();
  if (y < 1970 || y > 2100) return '';
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeExifDateString(raw) {
  const s = String(raw || '').trim();
  const match = s.match(/^(\d{4})[:\-/](\d{2})[:\-/](\d{2})/);
  if (!match) return '';
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const check = new Date(y, m - 1, d);
  if (check.getFullYear() !== y || check.getMonth() !== m - 1 || check.getDate() !== d) {
    return '';
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function readAsciiFromView(view, start, length) {
  const end = Math.min(view.byteLength, start + length);
  let out = '';
  for (let i = start; i < end; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

/**
 * JPEG バイナリ（ArrayBuffer）の APP1 EXIF ヘッダから撮影日（YYYY-MM-DD）を抽出する純粋JS実装
 * - TIFF バイトオーダー II（リトルエンディアン）/ MM（ビッグエンディアン）両対応
 * - 優先順: ExifIFD 0x9003 (DateTimeOriginal) → 0x9004 (DateTimeDigitized) → IFD0 0x0132 (DateTime)
 */
export function parseExifDateFromBuffer(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 12) return '';
  const view = new DataView(arrayBuffer);
  // JPEG SOI (0xFFD8) チェック
  if (view.getUint16(0, false) !== 0xffd8) return '';

  let offset = 2;
  const len = view.byteLength;

  while (offset + 4 <= len) {
    if (view.getUint8(offset) !== 0xff) break;
    while (offset < len && view.getUint8(offset) === 0xff) offset++;
    if (offset >= len) break;
    const marker = view.getUint8(offset);
    offset++;

    // SOS (0xDA) / EOI (0xD9) 到達でヘッダ走査終了
    if (marker === 0xda || marker === 0xd9) break;
    // パラメータ長を持たないスタンドアロンマーカー
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;

    if (offset + 2 > len) break;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2) break;
    const segStart = offset + 2;
    const segEnd = Math.min(len, offset + segLen);

    if (marker === 0xe1 && segStart + 14 <= segEnd) {
      // "Exif\0\0" 識別子チェック
      if (
        view.getUint32(segStart, false) === 0x45786966 &&
        view.getUint16(segStart + 4, false) === 0x0000
      ) {
        const tiffStart = segStart + 6;
        if (tiffStart + 8 > segEnd) return '';
        const byteOrder = view.getUint16(tiffStart, false);
        const littleEndian = byteOrder === 0x4949;
        if (!littleEndian && byteOrder !== 0x4d4d) return '';
        if (view.getUint16(tiffStart + 2, littleEndian) !== 0x002a) return '';

        const ifd0Rel = view.getUint32(tiffStart + 4, littleEndian);
        const ifd0Offset = tiffStart + ifd0Rel;

        const readIfdTags = (ifdOffset, wantedTags) => {
          const found = {};
          if (ifdOffset < tiffStart || ifdOffset + 2 > segEnd) return found;
          const count = view.getUint16(ifdOffset, littleEndian);
          for (let i = 0; i < count; i++) {
            const entry = ifdOffset + 2 + i * 12;
            if (entry + 12 > segEnd) break;
            const tag = view.getUint16(entry, littleEndian);
            if (!wantedTags.has(tag)) continue;
            const type = view.getUint16(entry + 2, littleEndian);
            const numValues = view.getUint32(entry + 4, littleEndian);
            if (type === 2 && numValues > 0) {
              // ASCII 文字列
              const strOffset =
                numValues <= 4
                  ? entry + 8
                  : tiffStart + view.getUint32(entry + 8, littleEndian);
              if (strOffset >= tiffStart && strOffset < segEnd) {
                found[tag] = readAsciiFromView(view, strOffset, Math.min(numValues, 32));
              }
            } else if ((type === 4 || type === 3) && numValues === 1) {
              found[tag] =
                type === 4
                  ? view.getUint32(entry + 8, littleEndian)
                  : view.getUint16(entry + 8, littleEndian);
            }
          }
          return found;
        };

        const ifd0 = readIfdTags(ifd0Offset, new Set([0x0132, 0x8769]));
        let dateOriginal = '';
        let dateDigitized = '';
        const dateTime = normalizeExifDateString(ifd0[0x0132]);

        if (typeof ifd0[0x8769] === 'number' && ifd0[0x8769] > 0) {
          const exifIfd = readIfdTags(tiffStart + ifd0[0x8769], new Set([0x9003, 0x9004]));
          dateOriginal = normalizeExifDateString(exifIfd[0x9003]);
          dateDigitized = normalizeExifDateString(exifIfd[0x9004]);
        }

        return dateOriginal || dateDigitized || dateTime || '';
      }
    }

    offset += segLen;
  }

  return '';
}

/**
 * 圧縮前の元 File オブジェクトから撮影日（YYYY-MM-DD）を自動取得する
 * 優先順:
 *   1. EXIF DateTimeOriginal (0x9003)
 *   2. EXIF DateTimeDigitized (0x9004)
 *   3. EXIF DateTime (0x0132)
 *   4. file.lastModified（妥当な日時の場合）
 *   5. 当日のローカル日付
 */
export async function extractPhotoDateFromFile(file) {
  const todayStr = formatLocalDateYmd(new Date());
  if (!file) return todayStr;

  try {
    const slice = typeof file.slice === 'function' ? file.slice(0, 131072) : file;
    if (typeof slice.arrayBuffer === 'function') {
      const buf = await slice.arrayBuffer();
      const exifDate = parseExifDateFromBuffer(buf);
      if (exifDate) return exifDate;
    }
  } catch {
    // EXIF 解析失敗時はフォールバックへ進む
  }

  if (typeof file.lastModified === 'number' && Number.isFinite(file.lastModified) && file.lastModified > 0) {
    const lmDate = formatLocalDateYmd(new Date(file.lastModified));
    if (lmDate) return lmDate;
  }

  return todayStr;
}
