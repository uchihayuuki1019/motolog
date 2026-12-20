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
 * 大幅縮小時のジャギー・モアレを抑えるため、縮小率が 2.2 倍を超える場合は 2 段階で縮小描画する
 */
function renderResizedToJpegBlob(source, origW, origH, targetW, targetH, quality) {
  let drawSource = source;
  let stepCanvas = null;

  const downscaleRatio = Math.max(origW / Math.max(1, targetW), origH / Math.max(1, targetH));
  if (downscaleRatio > 2.2) {
    const midW = Math.max(targetW + 1, Math.min(origW - 1, Math.round(targetW * 2)));
    const midH = Math.max(targetH + 1, Math.min(origH - 1, Math.round(targetH * 2)));
    if (midW > targetW && midH > targetH) {
      stepCanvas = document.createElement('canvas');
      stepCanvas.width = midW;
      stepCanvas.height = midH;
      const stepCtx = stepCanvas.getContext('2d', { alpha: false });
      if (stepCtx) {
        stepCtx.fillStyle = '#ffffff';
        stepCtx.fillRect(0, 0, midW, midH);
        stepCtx.imageSmoothingEnabled = true;
        stepCtx.imageSmoothingQuality = 'high';
        stepCtx.drawImage(source, 0, 0, midW, midH);
        drawSource = stepCanvas;
      }
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Canvas 2D コンテキストの初期化に失敗しました');
  }

  // 透過PNG等をJPEG化する際の黒背景防止のため白で塗りつぶす（色空間は sRGB 維持）
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(drawSource, 0, 0, targetW, targetH);

  // 中間キャンバス解放
  if (stepCanvas) {
    stepCanvas.width = 0;
    stepCanvas.height = 0;
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        canvas.width = 0;
        canvas.height = 0;
        if (b) resolve(b);
        else reject(new Error('JPEG エンコードに失敗しました'));
      },
      'image/jpeg',
      quality
    );
  });
}

function computeTargetDimensions(origW, origH, maxDimension) {
  let targetW = origW;
  let targetH = origH;
  const longest = Math.max(origW, origH);
  if (longest > maxDimension) {
    const scale = maxDimension / longest;
    targetW = Math.max(1, Math.round(origW * scale));
    targetH = Math.max(1, Math.round(origH * scale));
  }
  return { width: targetW, height: targetH };
}

/**
 * 画像ファイルを長辺 maxDimension 以下・JPEG quality に圧縮する
 * options.generateThumbnail = true の場合、同じデコード済みソースからサムネイルも同時生成する
 * @param {File|Blob} file
 * @param {{
 *   maxDimension?: number,
 *   quality?: number,
 *   generateThumbnail?: boolean,
 *   thumbMaxDimension?: number,
 *   thumbQuality?: number,
 * }} options
 */
export async function compressImageFile(file, options = {}) {
  const maxDimension = options.maxDimension || 2048;
  const quality = options.quality ?? 0.86;
  const generateThumbnail = Boolean(options.generateThumbnail);
  const thumbMaxDimension = options.thumbMaxDimension || 480;
  const thumbQuality = options.thumbQuality ?? 0.8;

  const { source, width: origW, height: origH, cleanup } = await loadImageSource(file);

  try {
    const { width: targetW, height: targetH } = computeTargetDimensions(origW, origH, maxDimension);
    const blob = await renderResizedToJpegBlob(source, origW, origH, targetW, targetH, quality);
    const dataUrl = await blobToDataUrl(blob);

    let thumbnail = null;
    if (generateThumbnail) {
      const { width: thumbW, height: thumbH } = computeTargetDimensions(origW, origH, thumbMaxDimension);
      const thumbBlob = await renderResizedToJpegBlob(
        source,
        origW,
        origH,
        thumbW,
        thumbH,
        thumbQuality
      );
      const thumbDataUrl = await blobToDataUrl(thumbBlob);
      thumbnail = {
        blob: thumbBlob,
        dataUrl: thumbDataUrl,
        mimeType: 'image/jpeg',
        width: thumbW,
        height: thumbH,
        compressedSize: thumbBlob.size,
        quality: thumbQuality,
        maxDimension: thumbMaxDimension,
      };
    }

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
      ...(thumbnail ? { thumbnail } : {}),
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

function normalizeExifDateTimeString(raw) {
  const s = String(raw || '').trim();
  const match = s.match(/^(\d{4})[:\-/](\d{2})[:\-/](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) return { date: '', dateTime: '' };
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) {
    return { date: '', dateTime: '' };
  }
  const check = new Date(y, m - 1, d);
  if (check.getFullYear() !== y || check.getMonth() !== m - 1 || check.getDate() !== d) {
    return { date: '', dateTime: '' };
  }
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (match[4] != null && match[5] != null) {
    const hh = Number(match[4]);
    const mm = Number(match[5]);
    const ss = match[6] != null ? Number(match[6]) : 0;
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59) {
      const timeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
      return { date, dateTime: `${date}T${timeStr}` };
    }
  }
  return { date, dateTime: `${date}T00:00:00` };
}

function normalizeExifDateString(raw) {
  return normalizeExifDateTimeString(raw).date;
}

/**
 * DMS（度・分・秒の3要素配列）＋方角（N/S/E/W）を10進数度に変換し、妥当性検証を行う
 */
export function convertExifDmsToDecimal(dms, ref) {
  if (!Array.isArray(dms) || dms.length < 3) return null;
  const deg = Number(dms[0]);
  const min = Number(dms[1]);
  const sec = Number(dms[2]);
  if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(sec)) return null;
  if (deg < 0 || min < 0 || sec < 0) return null;
  const rawVal = deg + min / 60 + sec / 3600;
  if (!Number.isFinite(rawVal)) return null;
  const refChar = String(ref || '').trim().toUpperCase().slice(0, 1);
  if (refChar === 'S' || refChar === 'W') return -rawVal;
  return rawVal;
}

/**
 * 緯度・経度の妥当性検証（NaN / 範囲外 / (0, 0) を除外）
 */
export function validateGpsCoords(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;
  if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) return null;
  if (nLat === 0 && nLng === 0) return null;
  return {
    lat: Number(nLat.toFixed(6)),
    lng: Number(nLng.toFixed(6)),
  };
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
 * JPEG バイナリ（ArrayBuffer）の APP1 EXIF ヘッダから
 * 撮影日（YYYY-MM-DD）・撮影日時（YYYY-MM-DDTHH:MM:SS）・GPS座標（{lat, lng} | null）を抽出する純粋JS実装
 * - TIFF バイトオーダー II（リトルエンディアン）/ MM（ビッグエンディアン）両対応
 * - 日時優先順: ExifIFD 0x9003 (DateTimeOriginal) → 0x9004 (DateTimeDigitized) → IFD0 0x0132 (DateTime)
 * - GPS: IFD0 0x8825 (GPSInfoIFD) → 0x0001/0x0002 (LatRef/Lat), 0x0003/0x0004 (LngRef/Lng)
 */
export function parseExifMetaFromBuffer(arrayBuffer) {
  const empty = { date: '', takenAt: '', gps: null };
  if (!arrayBuffer || arrayBuffer.byteLength < 12) return empty;
  const view = new DataView(arrayBuffer);
  // JPEG SOI (0xFFD8) チェック
  if (view.getUint16(0, false) !== 0xffd8) return empty;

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
        if (tiffStart + 8 > segEnd) return empty;
        const byteOrder = view.getUint16(tiffStart, false);
        const littleEndian = byteOrder === 0x4949;
        if (!littleEndian && byteOrder !== 0x4d4d) return empty;
        if (view.getUint16(tiffStart + 2, littleEndian) !== 0x002a) return empty;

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
            } else if ((type === 5 || type === 10) && numValues > 0 && numValues <= 6) {
              // RATIONAL (unsigned: 5) / SRATIONAL (signed: 10)
              const valOffset = tiffStart + view.getUint32(entry + 8, littleEndian);
              if (valOffset >= tiffStart && valOffset + numValues * 8 <= segEnd) {
                const nums = [];
                let valid = true;
                for (let j = 0; j < numValues; j++) {
                  const p = valOffset + j * 8;
                  const num =
                    type === 10
                      ? view.getInt32(p, littleEndian)
                      : view.getUint32(p, littleEndian);
                  const den =
                    type === 10
                      ? view.getInt32(p + 4, littleEndian)
                      : view.getUint32(p + 4, littleEndian);
                  if (den === 0) {
                    valid = false;
                    break;
                  }
                  nums.push(num / den);
                }
                if (valid) found[tag] = nums;
              }
            }
          }
          return found;
        };

        const ifd0 = readIfdTags(ifd0Offset, new Set([0x0132, 0x8769, 0x8825]));
        let origParsed = { date: '', dateTime: '' };
        let digParsed = { date: '', dateTime: '' };
        const dtParsed = normalizeExifDateTimeString(ifd0[0x0132]);

        if (typeof ifd0[0x8769] === 'number' && ifd0[0x8769] > 0) {
          const exifIfd = readIfdTags(tiffStart + ifd0[0x8769], new Set([0x9003, 0x9004]));
          origParsed = normalizeExifDateTimeString(exifIfd[0x9003]);
          digParsed = normalizeExifDateTimeString(exifIfd[0x9004]);
        }

        let gps = null;
        if (typeof ifd0[0x8825] === 'number' && ifd0[0x8825] > 0) {
          const gpsIfd = readIfdTags(
            tiffStart + ifd0[0x8825],
            new Set([0x0001, 0x0002, 0x0003, 0x0004])
          );
          const latDec = convertExifDmsToDecimal(gpsIfd[0x0002], gpsIfd[0x0001]);
          const lngDec = convertExifDmsToDecimal(gpsIfd[0x0004], gpsIfd[0x0003]);
          if (latDec !== null && lngDec !== null) {
            gps = validateGpsCoords(latDec, lngDec);
          }
        }

        const date = origParsed.date || digParsed.date || dtParsed.date || '';
        const takenAt = origParsed.dateTime || digParsed.dateTime || dtParsed.dateTime || '';
        return { date, takenAt, gps };
      }
    }

    offset += segLen;
  }

  return empty;
}

/**
 * JPEG バイナリ（ArrayBuffer）の APP1 EXIF ヘッダから撮影日（YYYY-MM-DD）を抽出する純粋JS実装
 */
export function parseExifDateFromBuffer(arrayBuffer) {
  return parseExifMetaFromBuffer(arrayBuffer).date;
}

/**
 * 圧縮前の元 File オブジェクトから EXIF 撮影日時・GPS座標を一括抽出する
 * - GPS が取れない／不正値の場合は gps: null を返す
 */
export async function extractPhotoExifFromFile(file) {
  const todayStr = formatLocalDateYmd(new Date());
  if (!file) return { date: todayStr, takenAt: '', gps: null };

  try {
    const slice = typeof file.slice === 'function' ? file.slice(0, 262144) : file;
    if (typeof slice.arrayBuffer === 'function') {
      const buf = await slice.arrayBuffer();
      const meta = parseExifMetaFromBuffer(buf);
      if (meta.date || meta.gps) {
        let fallbackDate = meta.date;
        if (
          !fallbackDate &&
          typeof file.lastModified === 'number' &&
          Number.isFinite(file.lastModified) &&
          file.lastModified > 0
        ) {
          fallbackDate = formatLocalDateYmd(new Date(file.lastModified));
        }
        return {
          date: fallbackDate || todayStr,
          takenAt: meta.takenAt || (fallbackDate ? `${fallbackDate}T00:00:00` : ''),
          gps: meta.gps,
        };
      }
    }
  } catch {
    // EXIF 解析失敗時はフォールバックへ進む
  }

  if (
    typeof file.lastModified === 'number' &&
    Number.isFinite(file.lastModified) &&
    file.lastModified > 0
  ) {
    const lmObj = new Date(file.lastModified);
    const lmDate = formatLocalDateYmd(lmObj);
    if (lmDate) {
      const hh = String(lmObj.getHours()).padStart(2, '0');
      const mm = String(lmObj.getMinutes()).padStart(2, '0');
      const ss = String(lmObj.getSeconds()).padStart(2, '0');
      return { date: lmDate, takenAt: `${lmDate}T${hh}:${mm}:${ss}`, gps: null };
    }
  }

  return { date: todayStr, takenAt: '', gps: null };
}

/**
 * 圧縮前の元 File オブジェクトから撮影日（YYYY-MM-DD）を自動取得する
 */
export async function extractPhotoDateFromFile(file) {
  const meta = await extractPhotoExifFromFile(file);
  return meta.date;
}
