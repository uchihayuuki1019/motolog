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
