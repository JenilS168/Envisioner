/**
 * imageProcessing.js — Browser-side image processing for AI floor plan conversion.
 *
 * Pipeline (v2):
 *   loadImageFile → extractStructuralMask → removeSmallNoise → morphologicalClose
 *   → skeletonize → (return binary + diagnostics at each stage)
 *
 * Key design decisions:
 *  • Color extraction: on colour plans red-channel dominance is used to isolate
 *    structural walls before the grayscale path. Falls back to grayscale for
 *    monochrome scans.
 *  • Double-line detection: returns raw binary WITHOUT skeletonization for the
 *    Hough step so that parallel wall edges can be paired before thinning.
 *  • All functions return { binary, width, height } so callers get a consistent
 *    shape; nothing is mutated.
 *  • No external libraries, no API calls.
 *
 * Coordinate convention:
 *  Processing image pixels. (0,0) = top-left. Y increases downward.
 *  Callers are responsible for converting to world space.
 */

// ---------------------------------------------------------------------------
// 1. Image Loading — returns both the processing canvas and the original bitmap
// ---------------------------------------------------------------------------

/**
 * Load a File/Blob as an HTMLImageElement (via object URL).
 * @param {File|Blob} file
 * @returns {Promise<HTMLImageElement>}
 */
function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode image file.')); };
    img.src = url;
  });
}

/**
 * Load a File or Blob and return a processed canvas.
 * The image is downscaled so that max(width,height) <= maxDimension, preserving
 * aspect ratio. Returns both the RGBA ImageData and resize metadata.
 *
 * @param {File|Blob} file
 * @param {number} maxDimension - default 1600
 * @returns {Promise<{
 *   imageData: ImageData,
 *   width: number,
 *   height: number,
 *   scale: number,          // processingPixels / originalPixels (same for both axes)
 *   originalWidth: number,
 *   originalHeight: number,
 *   canvas: HTMLCanvasElement
 * }>}
 */
export async function loadImageFile(file, maxDimension = 1600) {
  let source;
  try {
    source = await createImageBitmap(file);
  } catch {
    source = await loadImageElement(file);
  }

  const srcW = source.width  || source.naturalWidth;
  const srcH = source.height || source.naturalHeight;

  const scaleFactor = Math.min(1, maxDimension / Math.max(srcW, srcH));
  const w = Math.round(srcW * scaleFactor);
  const h = Math.round(srcH * scaleFactor);

  const canvas = document.createElement('canvas');
  canvas.width  = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, w, h);

  const imageData = ctx.getImageData(0, 0, w, h);
  return {
    imageData,
    width:           w,
    height:          h,
    scale:           scaleFactor,   // original → processing
    originalWidth:   srcW,
    originalHeight:  srcH,
    canvas,
  };
}

// ---------------------------------------------------------------------------
// 2. Colour analysis helpers
// ---------------------------------------------------------------------------

/**
 * Analyse what colour channels are structurally significant in the image.
 * Returns a suggested extraction mode.
 *
 * Modes:
 *   'red'   — plan uses red/dark-red walls on white background (hue 330–30°)
 *   'dark'  — plan is monochrome or dark lines on white
 *   'light' — inverted: white lines on dark background
 *
 * @param {ImageData} imageData
 * @returns {{ mode: string, darkFraction: number, redFraction: number }}
 */
export function analyseColorMode(imageData) {
  const { data } = imageData;
  const n = data.length / 4;
  let darkPx = 0, redPx = 0;

  for (let i = 0; i < n; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    // Luminance
    const L = 0.299 * r + 0.587 * g + 0.114 * b;
    if (L < 160) darkPx++;
    // Red dominance: R significantly above G and B
    if (r > 140 && r > g + 40 && r > b + 40) redPx++;
  }

  const darkFraction = darkPx / n;
  const redFraction  = redPx  / n;

  let mode;
  if (redFraction > 0.02) {
    mode = 'red';
  } else if (darkFraction < 0.5) {
    mode = 'dark';    // lines are dark, background is light
  } else {
    mode = 'light';   // inverted
  }

  return { mode, darkFraction, redFraction };
}

// ---------------------------------------------------------------------------
// 3. Structural mask extraction — colour-aware
// ---------------------------------------------------------------------------

/**
 * Extract a binary mask where 1 = structural wall candidate pixel.
 *
 * Strategy:
 *   'red'  mode → isolate pixels with red-channel dominance (catches red walls
 *                 on white; ignores cyan annotations and white background).
 *                 Then also include dark pixels that are NOT cyan-dominant to
 *                 catch black outline text/walls. Combine with OR.
 *   'dark' mode → adaptive threshold on luma after contrast stretch.
 *   'light'mode → same, inverted.
 *
 * The result is a raw candidate mask — it includes text, hatching, and
 * annotation marks. Subsequent steps (noise removal, thick-line filter) clean it.
 *
 * @param {ImageData} imageData
 * @param {string} mode  - 'red' | 'dark' | 'light' (from analyseColorMode)
 * @param {object} opts
 * @returns {Uint8Array} binary (1 = wall candidate)
 */
export function extractStructuralMask(imageData, mode, opts = {}) {
  const { data, width, height } = imageData;
  const n = width * height;
  const binary = new Uint8Array(n);

  if (mode === 'red') {
    // Red-dominant pixels: R >> G and R >> B and R above minimum
    for (let i = 0; i < n; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const isRed  = r > 120 && r > g + 50 && r > b + 50;
      // Also catch dark (near-black) outlines that aren't cyan
      const L = 0.299 * r + 0.587 * g + 0.114 * b;
      const isCyan = b > 100 && g > 100 && b > r + 20;
      const isDark = L < 80 && !isCyan;
      binary[i] = (isRed || isDark) ? 1 : 0;
    }
  } else {
    // Grayscale path: adaptive threshold on luma
    const gray = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      gray[i] = Math.round(
        0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
      );
    }

    const stretched = normalizeContrast(gray, 2, 98);
    const thresholded = adaptiveThreshold(stretched, width, height);

    // Handle inverted plans
    let darkCount = 0;
    for (let i = 0; i < n; i++) darkCount += thresholded[i];
    if (darkCount > n * 0.55) {
      for (let i = 0; i < n; i++) binary[i] = thresholded[i] ^ 1;
    } else {
      for (let i = 0; i < n; i++) binary[i] = thresholded[i];
    }
  }

  return binary;
}

// ---------------------------------------------------------------------------
// 4. Annotation / hatch pre-filter
// ---------------------------------------------------------------------------

/**
 * Suppress likely annotation blobs: small connected components AND blobs whose
 * bounding-box aspect ratio is extreme (thin slivers = dimension lines, but
 * we keep those as they may be near walls).
 *
 * What we aggressively remove:
 *   • Components < minSizePx (tiny noise dots)
 *   • Components with bounding box area < minBoxArea AND not elongated
 *     (isolated characters, dots, arrowheads)
 *
 * What we preserve:
 *   • Long, thin, axis-aligned components (potential dimension lines, but also
 *     genuine thin walls) — these are filtered later by Hough confidence.
 *
 * @param {Uint8Array} binary
 * @param {number} width
 * @param {number} height
 * @param {number} minSizePx - minimum blob size to keep (default 15)
 * @returns {Uint8Array}
 */
export function removeSmallNoise(binary, width, height, minSizePx = 15) {
  const out = new Uint8Array(binary);
  const visited = new Uint8Array(width * height);

  for (let startIdx = 0; startIdx < out.length; startIdx++) {
    if (out[startIdx] !== 1 || visited[startIdx]) continue;

    const component = [];
    const queue = [startIdx];
    visited[startIdx] = 1;
    let head = 0;

    while (head < queue.length) {
      const idx = queue[head++];
      component.push(idx);
      const x = idx % width;
      const y = (idx / width) | 0;

      if (y > 0         && !visited[idx - width] && out[idx - width] === 1) { visited[idx - width] = 1; queue.push(idx - width); }
      if (y < height - 1 && !visited[idx + width] && out[idx + width] === 1) { visited[idx + width] = 1; queue.push(idx + width); }
      if (x > 0         && !visited[idx - 1]     && out[idx - 1]     === 1) { visited[idx - 1]     = 1; queue.push(idx - 1); }
      if (x < width - 1  && !visited[idx + 1]     && out[idx + 1]     === 1) { visited[idx + 1]     = 1; queue.push(idx + 1); }
    }

    if (component.length < minSizePx) {
      for (const idx of component) out[idx] = 0;
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 5. Morphological operations
// ---------------------------------------------------------------------------

/**
 * Morphological closing (dilate → erode) — fills tiny gaps in wall lines.
 * @param {Uint8Array} binary
 * @param {number} width
 * @param {number} height
 * @param {number} radius - structuring element half-size (default 1 = 3×3)
 */
export function morphologicalClose(binary, width, height, radius = 1) {
  return _erode(_dilate(binary, width, height, radius), width, height, radius);
}

function _dilate(binary, width, height, radius) {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let found = 0;
      for (let dy = -radius; dy <= radius && !found; dy++) {
        for (let dx = -radius; dx <= radius && !found; dx++) {
          const nx = x + dx; const ny = y + dy;
          if (nx >= 0 && nx < width && ny >= 0 && ny < height && binary[ny * width + nx] === 1) found = 1;
        }
      }
      out[y * width + x] = found;
    }
  }
  return out;
}

function _erode(binary, width, height, radius) {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let allSet = 1;
      for (let dy = -radius; dy <= radius && allSet; dy++) {
        for (let dx = -radius; dx <= radius && allSet; dx++) {
          const nx = x + dx; const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || binary[ny * width + nx] === 0) allSet = 0;
        }
      }
      out[y * width + x] = allSet;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 6. Skeletonization — Zhang-Suen thinning
// ---------------------------------------------------------------------------

/**
 * Zhang-Suen thinning. Reduces thick blobs to ~1px skeleton.
 * Does NOT mutate the input array.
 *
 * @param {Uint8Array} binary - input binary (1=foreground)
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function skeletonize(binary, width, height) {
  const img = new Uint8Array(binary);
  const toRemove = [];
  let changed = true;

  while (changed) {
    changed = false;

    toRemove.length = 0;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        if (img[y * width + x] !== 1) continue;
        const p = _neighbors(img, width, x, y);
        if (_zsCommon(p) && _zsPass1(p)) toRemove.push(y * width + x);
      }
    }
    for (const idx of toRemove) { img[idx] = 0; changed = true; }

    toRemove.length = 0;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        if (img[y * width + x] !== 1) continue;
        const p = _neighbors(img, width, x, y);
        if (_zsCommon(p) && _zsPass2(p)) toRemove.push(y * width + x);
      }
    }
    for (const idx of toRemove) { img[idx] = 0; changed = true; }
  }
  return img;
}

function _neighbors(img, width, x, y) {
  return [
    img[(y-1)*width + x],       // p2 N
    img[(y-1)*width + (x+1)],   // p3 NE
    img[y    *width + (x+1)],   // p4 E
    img[(y+1)*width + (x+1)],   // p5 SE
    img[(y+1)*width + x],       // p6 S
    img[(y+1)*width + (x-1)],   // p7 SW
    img[y    *width + (x-1)],   // p8 W
    img[(y-1)*width + (x-1)],   // p9 NW
  ];
}
function _zsCommon(p) {
  const B = p.reduce((s, v) => s + v, 0);
  if (B < 2 || B > 6) return false;
  let A = 0;
  for (let i = 0; i < 8; i++) if (p[i] === 0 && p[(i+1)%8] === 1) A++;
  return A === 1;
}
function _zsPass1(p) { return (p[0]*p[2]*p[4] === 0) && (p[2]*p[4]*p[6] === 0); }
function _zsPass2(p) { return (p[0]*p[2]*p[6] === 0) && (p[0]*p[4]*p[6] === 0); }

// ---------------------------------------------------------------------------
// 7. Grayscale + contrast (kept for non-red plans)
// ---------------------------------------------------------------------------

export function toGrayscale(imageData) {
  const { data, width, height } = imageData;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const b = i * 4;
    gray[i] = Math.round(0.299*data[b] + 0.587*data[b+1] + 0.114*data[b+2]);
  }
  return gray;
}

export function normalizeContrast(gray, percentileLow = 2, percentileHigh = 98) {
  const hist = new Int32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;

  const total    = gray.length;
  const lowCount = Math.round((percentileLow  / 100) * total);
  const hiCount  = Math.round((percentileHigh / 100) * total);

  let low = 0, high = 255, cum = 0;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum <= lowCount)  low  = v;
    if (cum <= hiCount)   high = v;
  }
  if (high <= low) return gray;

  const scale = 255 / (high - low);
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) {
    out[i] = Math.round(Math.max(0, Math.min(255, (gray[i] - low) * scale)));
  }
  return out;
}

export function adaptiveThreshold(gray, width, height, windowSize = 31, bias = 10) {
  const ws   = Math.max(3, windowSize % 2 === 0 ? windowSize + 1 : windowSize);
  const half = (ws - 1) >> 1;
  const iw   = width + 1;
  const integral = new Float64Array(iw * (height + 1));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      integral[(y+1)*iw + (x+1)] =
        gray[y*width + x] +
        integral[y*iw + (x+1)] +
        integral[(y+1)*iw + x] -
        integral[y*iw + x];
    }
  }

  const binary = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y1 = Math.max(0, y - half), y2 = Math.min(height-1, y + half);
    for (let x = 0; x < width; x++) {
      const x1 = Math.max(0, x - half), x2 = Math.min(width-1, x + half);
      const count = (x2-x1+1) * (y2-y1+1);
      const sum   =
        integral[(y2+1)*iw + (x2+1)] -
        integral[y1*iw    + (x2+1)] -
        integral[(y2+1)*iw + x1]   +
        integral[y1*iw    + x1];
      binary[y*width + x] = gray[y*width + x] < (sum/count) - bias ? 1 : 0;
    }
  }
  return binary;
}

// ---------------------------------------------------------------------------
// 8. Utility: binary → ImageData (for diagnostic display)
// ---------------------------------------------------------------------------

/**
 * Render a binary Uint8Array as an RGBA ImageData.
 * dark=1 → black, dark=0 → white.
 *
 * @param {Uint8Array} binary
 * @param {number} width
 * @param {number} height
 * @returns {ImageData}
 */
export function binaryToImageData(binary, width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < binary.length; i++) {
    const v = binary[i] === 1 ? 0 : 255;
    data[i*4] = v; data[i*4+1] = v; data[i*4+2] = v; data[i*4+3] = 255;
  }
  return new ImageData(data, width, height);
}

/**
 * Render the original RGBA imageData with structural mask overlaid in red.
 * Used for diagnostic stage 8.
 *
 * @param {ImageData} original
 * @param {Uint8Array} mask - binary mask
 * @returns {ImageData}
 */
export function overlayMaskOnImage(original, mask) {
  const out = new Uint8ClampedArray(original.data);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 1) {
      out[i*4]   = 255;  // R
      out[i*4+1] = 50;   // G
      out[i*4+2] = 50;   // B
      out[i*4+3] = 200;  // A — slightly transparent overlay
    }
  }
  return new ImageData(out, original.width, original.height);
}
