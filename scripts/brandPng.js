'use strict';

const zlib = require('zlib');

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Precompute CRC-32 lookup table once.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode an 8-bit RGB, RGBA, Grayscale, or Gray+Alpha PNG buffer into normalized RGBA pixels.
 */
function decodePngRgba(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('File is not a valid PNG image.');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idats = [];

  while (pos + 12 <= buffer.length) {
    const len = buffer.readUInt32BE(pos);
    const type = buffer.subarray(pos + 4, pos + 8).toString('ascii');
    const dataEnd = pos + 8 + len;
    if (dataEnd + 4 > buffer.length) {
      throw new Error('Corrupt PNG chunk length.');
    }
    const data = buffer.subarray(pos + 8, dataEnd);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  if (width <= 0 || height <= 0) {
    throw new Error('PNG missing valid IHDR dimensions.');
  }
  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bit depth (${bitDepth}); use an 8-bit PNG.`);
  }
  if (interlace !== 0) {
    throw new Error('Interlaced PNG images are not supported; export a non-interlaced PNG.');
  }
  if (![0, 2, 4, 6].includes(colorType)) {
    throw new Error(
      `Unsupported PNG color type (${colorType}); export an 8-bit RGB or RGBA PNG.`,
    );
  }

  const raw = zlib.inflateSync(Buffer.concat(idats));
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const stride = 1 + width * channels;
  if (raw.length < stride * height) {
    throw new Error('PNG IDAT payload is truncated.');
  }

  const unfiltered = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * stride];
    const rowStart = y * width * channels;
    const prevRowStart = (y - 1) * width * channels;
    for (let x = 0; x < width * channels; x += 1) {
      const val = raw[y * stride + 1 + x];
      const a = x >= channels ? unfiltered[rowStart + x - channels] : 0;
      const b = y > 0 ? unfiltered[prevRowStart + x] : 0;
      const c = x >= channels && y > 0 ? unfiltered[prevRowStart + x - channels] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;
      unfiltered[rowStart + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  let hasTransparency = false;
  for (let i = 0; i < width * height; i += 1) {
    const dst = i * 4;
    if (colorType === 6) {
      const src = i * 4;
      rgba[dst] = unfiltered[src];
      rgba[dst + 1] = unfiltered[src + 1];
      rgba[dst + 2] = unfiltered[src + 2];
      rgba[dst + 3] = unfiltered[src + 3];
      if (unfiltered[src + 3] < 250) hasTransparency = true;
    } else if (colorType === 2) {
      const src = i * 3;
      rgba[dst] = unfiltered[src];
      rgba[dst + 1] = unfiltered[src + 1];
      rgba[dst + 2] = unfiltered[src + 2];
      rgba[dst + 3] = 255;
    } else if (colorType === 4) {
      const src = i * 2;
      rgba[dst] = unfiltered[src];
      rgba[dst + 1] = unfiltered[src];
      rgba[dst + 2] = unfiltered[src];
      rgba[dst + 3] = unfiltered[src + 1];
      if (unfiltered[src + 1] < 250) hasTransparency = true;
    } else {
      const v = unfiltered[i];
      rgba[dst] = v;
      rgba[dst + 1] = v;
      rgba[dst + 2] = v;
      rgba[dst + 3] = 255;
    }
  }

  return { width, height, rgba, hasTransparency };
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, data, opaqueRgb = false) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = opaqueRgb ? 2 : 6; // RGB or RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const ch = opaqueRgb ? 3 : 4;
  const stride = 1 + width * ch;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rawRow = y * stride;
    raw[rawRow] = 1; // Sub filter for compact deterministic compression
    const srcRow = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const srcIdx = srcRow + x * 4;
      for (let c = 0; c < ch; c += 1) {
        const cur = data[srcIdx + c];
        const prev = x > 0 ? data[srcIdx - 4 + c] : 0;
        raw[rawRow + 1 + x * ch + c] = (cur - prev) & 0xff;
      }
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function resizeRgba(srcRgba, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) {
    return new Uint8Array(srcRgba);
  }
  const out = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let dy = 0; dy < dstH; dy += 1) {
    const sy0 = dy * scaleY;
    const sy1 = (dy + 1) * scaleY;
    const iy0 = Math.max(0, Math.floor(sy0));
    const iy1 = Math.min(srcH - 1, Math.floor(sy1 - 1e-6));

    for (let dx = 0; dx < dstW; dx += 1) {
      const sx0 = dx * scaleX;
      const sx1 = (dx + 1) * scaleX;
      const ix0 = Math.max(0, Math.floor(sx0));
      const ix1 = Math.min(srcW - 1, Math.floor(sx1 - 1e-6));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let area = 0;

      for (let sy = iy0; sy <= iy1; sy += 1) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        for (let sx = ix0; sx <= ix1; sx += 1) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const idx = (sy * srcW + sx) * 4;
          const a = srcRgba[idx + 3];
          sumR += srcRgba[idx] * a * w;
          sumG += srcRgba[idx + 1] * a * w;
          sumB += srcRgba[idx + 2] * a * w;
          sumA += a * w;
          area += w;
        }
      }

      const dstIdx = (dy * dstW + dx) * 4;
      if (sumA > 1e-4 && area > 0) {
        out[dstIdx] = Math.round(sumR / sumA);
        out[dstIdx + 1] = Math.round(sumG / sumA);
        out[dstIdx + 2] = Math.round(sumB / sumA);
        out[dstIdx + 3] = Math.min(255, Math.round(sumA / area));
      } else {
        out[dstIdx] = 0;
        out[dstIdx + 1] = 0;
        out[dstIdx + 2] = 0;
        out[dstIdx + 3] = 0;
      }
    }
  }
  return out;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] || 0;
}

function sampleCornerBackground(rgba, width, height) {
  const rs = [];
  const gs = [];
  const bs = [];
  const edge = Math.max(4, Math.floor(Math.min(width, height) * 0.04));
  const corners = [
    [0, edge, 0, edge],
    [width - edge, width, 0, edge],
    [0, edge, height - edge, height],
    [width - edge, width, height - edge, height],
  ];
  for (const [x0, x1, y0, y1] of corners) {
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const idx = (y * width + x) * 4;
        if (rgba[idx + 3] < 200) continue;
        rs.push(rgba[idx]);
        gs.push(rgba[idx + 1]);
        bs.push(rgba[idx + 2]);
      }
    }
  }
  if (!rs.length) return { r: 9, g: 10, b: 13 };
  return { r: median(rs), g: median(gs), b: median(bs) };
}

function toHexColor({ r, g, b }) {
  const hex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/**
 * Validate artwork legibility and prepare adaptive foreground, background color, and monochrome silhouette.
 */
function prepareAdaptiveArtwork(decoded, companionMaskDecoded) {
  const { width, height, rgba, hasTransparency } = decoded;
  const bg = sampleCornerBackground(rgba, width, height);

  // Check overall image variance so completely flat / blank files are rejected.
  let lumMin = 255;
  let lumMax = 0;
  const step = Math.max(1, Math.floor(width / 128));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      if (rgba[idx + 3] < 32) continue;
      const lum = 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
      if (lum < lumMin) lumMin = lum;
      if (lum > lumMax) lumMax = lum;
    }
  }
  if (!hasTransparency && lumMax - lumMin < 24) {
    throw new Error(
      'BRAND_LOGO image lacks sufficient contrast/detail (almost uniform fill). Provide a higher-contrast logo PNG.',
    );
  }

  // Normalize to 256x256 work canvas for mask computation & coverage metrics.
  const workSize = 256;
  const workRgba = resizeRgba(rgba, width, height, workSize, workSize);
  const workAlpha = new Uint8Array(workSize * workSize);
  let fgPixels = 0;

  if (companionMaskDecoded) {
    const maskWork = resizeRgba(
      companionMaskDecoded.rgba,
      companionMaskDecoded.width,
      companionMaskDecoded.height,
      workSize,
      workSize,
    );
    for (let i = 0; i < workSize * workSize; i += 1) {
      const idx = i * 4;
      const a = companionMaskDecoded.hasTransparency
        ? maskWork[idx + 3]
        : 255 - Math.round((maskWork[idx] + maskWork[idx + 1] + maskWork[idx + 2]) / 3);
      workAlpha[i] = a;
      if (a > 64) fgPixels += 1;
    }
  } else if (hasTransparency) {
    for (let i = 0; i < workSize * workSize; i += 1) {
      const a = workRgba[i * 4 + 3];
      workAlpha[i] = a;
      if (a > 64) fgPixels += 1;
    }
  } else {
    const bgLum = 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b;
    for (let i = 0; i < workSize * workSize; i += 1) {
      const idx = i * 4;
      const dr = workRgba[idx] - bg.r;
      const dg = workRgba[idx + 1] - bg.g;
      const db = workRgba[idx + 2] - bg.b;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      const lum = 0.2126 * workRgba[idx] + 0.7152 * workRgba[idx + 1] + 0.0722 * workRgba[idx + 2];
      const delta = Math.max(dist, Math.abs(lum - bgLum));
      const a = delta <= 18 ? 0 : delta >= 56 ? 255 : Math.round(((delta - 18) / 38) * 255);
      workAlpha[i] = a;
      if (a > 64) fgPixels += 1;
    }
  }

  const coverage = fgPixels / (workSize * workSize);
  if (!hasTransparency && !companionMaskDecoded && (coverage < 0.04 || coverage > 0.9)) {
    throw new Error(
      `Flattened BRAND_LOGO cannot produce a legible adaptive/monochrome silhouette (coverage ${(coverage * 100).toFixed(1)}%). Supply a transparent PNG or a companion *_mask.png next to the logo.`,
    );
  }

  // Build 432x432 (xxxhdpi 108dp) adaptive foreground & monochrome canvases with 66/108 (~61%) safe inset.
  const canvasSize = 432;
  const fgCanvas = new Uint8Array(canvasSize * canvasSize * 4);
  const monoCanvas = new Uint8Array(canvasSize * canvasSize * 4);
  const safeSize = Math.round(canvasSize * (hasTransparency ? 0.66 : 0.72));
  const offset = Math.floor((canvasSize - safeSize) / 2);

  const safeIcon = resizeRgba(rgba, width, height, safeSize, safeSize);
  const safeMask = resizeRgba(
    (() => {
      const m = new Uint8Array(workSize * workSize * 4);
      for (let i = 0; i < workSize * workSize; i += 1) {
        m[i * 4 + 3] = workAlpha[i];
      }
      return m;
    })(),
    workSize,
    workSize,
    safeSize,
    safeSize,
  );

  for (let y = 0; y < safeSize; y += 1) {
    for (let x = 0; x < safeSize; x += 1) {
      const sIdx = (y * safeSize + x) * 4;
      const dIdx = ((y + offset) * canvasSize + (x + offset)) * 4;
      const maskAlpha = safeMask[sIdx + 3];
      const fgAlpha = hasTransparency ? safeIcon[sIdx + 3] : maskAlpha;

      fgCanvas[dIdx] = safeIcon[sIdx];
      fgCanvas[dIdx + 1] = safeIcon[sIdx + 1];
      fgCanvas[dIdx + 2] = safeIcon[sIdx + 2];
      fgCanvas[dIdx + 3] = fgAlpha;

      monoCanvas[dIdx] = 0;
      monoCanvas[dIdx + 1] = 0;
      monoCanvas[dIdx + 2] = 0;
      monoCanvas[dIdx + 3] = maskAlpha;
    }
  }

  return {
    adaptiveBgHex: toHexColor(hasTransparency ? { r: 9, g: 10, b: 13 } : bg),
    adaptiveBgRgb: hasTransparency ? { r: 9, g: 10, b: 13 } : bg,
    hasAdaptiveMask: true,
    fgCanvas,
    monoCanvas,
    canvasSize,
  };
}

function flattenOnBg(rgba, width, height, bgRgb) {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const idx = i * 4;
    const a = rgba[idx + 3] / 255;
    out[idx] = Math.round(rgba[idx] * a + bgRgb.r * (1 - a));
    out[idx + 1] = Math.round(rgba[idx + 1] * a + bgRgb.g * (1 - a));
    out[idx + 2] = Math.round(rgba[idx + 2] * a + bgRgb.b * (1 - a));
    out[idx + 3] = 255;
  }
  return out;
}

function maskCircleRgba(rgba, size, bgRgb) {
  const flat = flattenOnBg(rgba, size, size, bgRgb);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const radius = size / 2 - 0.5;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x - cx, y - cy);
      const idx = (y * size + x) * 4;
      if (d > radius + 0.6) {
        flat[idx] = 0;
        flat[idx + 1] = 0;
        flat[idx + 2] = 0;
        flat[idx + 3] = 0;
      } else if (d > radius - 0.6) {
        const edgeAlpha = Math.max(0, Math.min(1, radius + 0.6 - d));
        flat[idx + 3] = Math.round(255 * edgeAlpha);
      }
    }
  }
  return flat;
}

module.exports = {
  decodePngRgba,
  encodePng,
  resizeRgba,
  prepareAdaptiveArtwork,
  flattenOnBg,
  maskCircleRgba,
};
