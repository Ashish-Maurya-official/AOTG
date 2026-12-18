'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  decodePngRgba,
  encodePng,
  flattenOnBg,
  maskCircleRgba,
  prepareAdaptiveArtwork,
  resizeRgba,
} = require('./brandPng');

const REPO_ROOT = path.resolve(__dirname, '..');

function parseDotEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const text = fs.readFileSync(filePath, 'utf8');
  const result = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const normalized = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eqIdx = normalized.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = normalized.slice(0, eqIdx).trim();
    let val = normalized.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
      val = val.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else {
      const hashIdx = val.indexOf(' #');
      if (hashIdx >= 0) val = val.slice(0, hashIdx).trim();
    }
    result[key] = val;
  }
  return result;
}

function readBrandEnv(rootDir = REPO_ROOT, overrides = {}) {
  const exampleEnv = parseDotEnvFile(path.join(rootDir, '.env.example'));
  const rootEnv = parseDotEnvFile(path.join(rootDir, '.env'));
  const pick = (key) => {
    if (Object.prototype.hasOwnProperty.call(overrides, key) && overrides[key] !== undefined) {
      return String(overrides[key]);
    }
    if (Object.prototype.hasOwnProperty.call(process.env, key) && process.env[key] !== undefined) {
      return String(process.env[key]);
    }
    if (Object.prototype.hasOwnProperty.call(rootEnv, key)) {
      return String(rootEnv[key]);
    }
    if (Object.prototype.hasOwnProperty.call(exampleEnv, key)) {
      return String(exampleEnv[key]);
    }
    return '';
  };

  return {
    brandName: pick('BRAND_NAME').trim(),
    brandLogoRel: pick('BRAND_LOGO').trim(),
    publicApiOrigin: pick('PUBLIC_API_ORIGIN').trim().replace(/\/+$/, ''),
    privacyContactEmail: pick('PRIVACY_CONTACT_EMAIL').trim(),
  };
}

function isPlaceholderHostOrEmail(val) {
  return /(?:^|\.)(?:example\.com|example\.org|example\.invalid|placeholder|localhost)(?:$|[:/])/i.test(
    val,
  ) || /\.invalid(?:$|[:/])/i.test(val);
}

function validateBrandInputs(rawInputs, { rootDir = REPO_ROOT, production = false } = {}) {
  const errors = [];
  const { brandName, brandLogoRel, publicApiOrigin, privacyContactEmail } = rawInputs;

  if (!brandName) {
    errors.push('BRAND_NAME must be non-empty.');
  } else if (brandName.length > 60) {
    errors.push(`BRAND_NAME is too long (${brandName.length} chars; maximum 60).`);
  } else if (/[\r\n\t\0]/.test(brandName)) {
    errors.push('BRAND_NAME must not contain control characters or newlines.');
  }

  if (!brandLogoRel) {
    errors.push('BRAND_LOGO must be a relative path to a square >= 512px PNG.');
  }
  const resolvedLogoPath = brandLogoRel ? path.resolve(rootDir, brandLogoRel) : '';
  if (resolvedLogoPath) {
    const relFromRoot = path.relative(rootDir, resolvedLogoPath);
    if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      errors.push(`BRAND_LOGO (${brandLogoRel}) must reside inside the repository root.`);
    } else if (!fs.existsSync(resolvedLogoPath)) {
      errors.push(`BRAND_LOGO file does not exist: ${brandLogoRel}`);
    }
  }

  if (publicApiOrigin) {
    let parsed;
    try {
      parsed = new URL(publicApiOrigin);
    } catch {
      parsed = null;
    }
    if (!parsed) {
      errors.push(`PUBLIC_API_ORIGIN is not a valid URL: ${publicApiOrigin}`);
    } else {
      if (parsed.username || parsed.password) {
        errors.push('PUBLIC_API_ORIGIN must not embed username or password credentials.');
      }
      if (parsed.pathname && parsed.pathname !== '/') {
        errors.push('PUBLIC_API_ORIGIN must be an origin without a path suffix.');
      }
      if (production) {
        if (parsed.protocol !== 'https:') {
          errors.push('PUBLIC_API_ORIGIN must use https:// in production builds.');
        }
        if (isPlaceholderHostOrEmail(parsed.hostname)) {
          errors.push(`PUBLIC_API_ORIGIN cannot use a placeholder or localhost domain in production: ${publicApiOrigin}`);
        }
      }
    }
  } else if (production) {
    errors.push('PUBLIC_API_ORIGIN must be set in production builds.');
  }

  if (privacyContactEmail) {
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!emailRe.test(privacyContactEmail)) {
      errors.push(`PRIVACY_CONTACT_EMAIL is invalid: ${privacyContactEmail}`);
    } else if (production && isPlaceholderHostOrEmail(privacyContactEmail)) {
      errors.push(`PRIVACY_CONTACT_EMAIL cannot use a placeholder domain in production: ${privacyContactEmail}`);
    }
  } else if (production) {
    errors.push('PRIVACY_CONTACT_EMAIL must be set in production builds.');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid brand configuration:\n- ${errors.join('\n- ')}`);
  }

  const logoBytes = fs.readFileSync(resolvedLogoPath);
  const logoFingerprint = crypto.createHash('sha256').update(logoBytes).digest('hex');
  const decoded = decodePngRgba(logoBytes);

  if (decoded.width !== decoded.height) {
    throw new Error(
      `BRAND_LOGO (${brandLogoRel}) must be square, got ${decoded.width}x${decoded.height}.`,
    );
  }
  if (decoded.width < 512) {
    throw new Error(
      `BRAND_LOGO (${brandLogoRel}) must be at least 512x512 pixels, got ${decoded.width}x${decoded.height}.`,
    );
  }

  const ext = path.extname(resolvedLogoPath);
  const baseNoExt = resolvedLogoPath.slice(0, resolvedLogoPath.length - ext.length);
  const maskCandidates = [`${baseNoExt}_mask.png`, `${baseNoExt}.monochrome.png`];
  let companionMaskDecoded = null;
  let maskFingerprint = '';
  for (const candidate of maskCandidates) {
    if (fs.existsSync(candidate)) {
      const mBytes = fs.readFileSync(candidate);
      maskFingerprint = crypto.createHash('sha256').update(mBytes).digest('hex');
      companionMaskDecoded = decodePngRgba(mBytes);
      break;
    }
  }

  const adaptive = prepareAdaptiveArtwork(decoded, companionMaskDecoded);

  return {
    ...rawInputs,
    resolvedLogoPath,
    logoFingerprint,
    maskFingerprint,
    decoded,
    adaptive,
  };
}

function escapeAndroidXmlString(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '\\"')
    .replace(/'/g, "\\'")
    .replace(/^([@?])/, '\\$1');
}

function escapeXcconfigValue(str) {
  return String(str).replace(/\$/g, '$$()').replace(/\/\//g, '/$()/');
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeIfChanged(filePath, contentBuffer) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath);
    if (existing.equals(contentBuffer)) return false;
  }
  fs.writeFileSync(filePath, contentBuffer);
  return true;
}

function buildGeneratedArtifacts(validated, rootDir = REPO_ROOT) {
  const { brandName, publicApiOrigin, privacyContactEmail, logoFingerprint, decoded, adaptive } =
    validated;
  const master512 = resizeRgba(decoded.rgba, decoded.width, decoded.height, 512, 512);
  const master256 = resizeRgba(master512, 512, 512, 256, 256);
  const master128 = resizeRgba(master256, 256, 256, 128, 128);

  const outputs = new Map();
  const rel = (p) => path.relative(rootDir, path.join(rootDir, p));
  const putBuf = (relPath, buf) => outputs.set(rel(relPath), buf);
  const putStr = (relPath, text) => putBuf(relPath, Buffer.from(text, 'utf8'));

  // 1. React Native TypeScript & PNG assets
  putStr(
    'src/branding/generated/brand.ts',
    `// AUTO-GENERATED FILE — DO NOT EDIT. Run \`npm run prepare:brand\` to regenerate.\n` +
      `export interface GeneratedBrandConfig {\n` +
      `  readonly name: string;\n` +
      `  readonly publicApiOrigin: string;\n` +
      `  readonly privacyContactEmail: string;\n` +
      `  readonly logoFingerprint: string;\n` +
      `  readonly adaptiveBackgroundColor: string;\n` +
      `  readonly hasAdaptiveMask: boolean;\n` +
      `}\n\n` +
      `export const GENERATED_BRAND: GeneratedBrandConfig = {\n` +
      `  name: ${JSON.stringify(brandName)},\n` +
      `  publicApiOrigin: ${JSON.stringify(publicApiOrigin)},\n` +
      `  privacyContactEmail: ${JSON.stringify(privacyContactEmail)},\n` +
      `  logoFingerprint: ${JSON.stringify(logoFingerprint)},\n` +
      `  adaptiveBackgroundColor: ${JSON.stringify(adaptive.adaptiveBgHex)},\n` +
      `  hasAdaptiveMask: ${JSON.stringify(adaptive.hasAdaptiveMask)},\n` +
      `};\n`,
  );

  putStr(
    'src/branding/generated/brandAssets.ts',
    `// AUTO-GENERATED FILE — DO NOT EDIT. Run \`npm run prepare:brand\` to regenerate.\n` +
      `// Static literals allow Metro to resolve and fingerprint local artwork reliably.\n` +
      `export const GENERATED_BRAND_LOGO_128 = require('./brand-logo-128.png');\n` +
      `export const GENERATED_BRAND_LOGO_256 = require('./brand-logo-256.png');\n` +
      `export const GENERATED_BRAND_LOGO_512 = require('./brand-logo.png');\n`,
  );

  putBuf('src/branding/generated/brand-logo.png', encodePng(512, 512, master512));
  putBuf('src/branding/generated/brand-logo-256.png', encodePng(256, 256, master256));
  putBuf('src/branding/generated/brand-logo-128.png', encodePng(128, 128, master128));

  // 2. Android generated resources (isolated from main/res so zero duplicate symbols)
  putStr(
    'android/app/src/brandGenerated/res/values/brand_strings.xml',
    `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<!-- AUTO-GENERATED FILE — DO NOT EDIT. -->\n` +
      `<resources>\n` +
      `    <string name="app_name">${escapeAndroidXmlString(brandName)}</string>\n` +
      `    <string name="assistant_tile_label">${escapeAndroidXmlString(`${brandName} Voice`)}</string>\n` +
      `</resources>\n`,
  );
  putStr(
    'android/app/src/brandGenerated/res/values/brand_colors.xml',
    `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<!-- AUTO-GENERATED FILE — DO NOT EDIT. -->\n` +
      `<resources>\n` +
      `    <color name="brand_adaptive_bg">${adaptive.adaptiveBgHex}</color>\n` +
      `</resources>\n`,
  );

  const adaptiveXml =
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n` +
    `    <background android:drawable="@color/brand_adaptive_bg" />\n` +
    `    <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n` +
    `    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />\n` +
    `</adaptive-icon>\n`;
  putStr('android/app/src/brandGenerated/res/mipmap-anydpi-v26/ic_launcher.xml', adaptiveXml);
  putStr('android/app/src/brandGenerated/res/mipmap-anydpi-v26/ic_launcher_round.xml', adaptiveXml);

  const androidDensities = [
    ['mdpi', 48, 108],
    ['hdpi', 72, 162],
    ['xhdpi', 96, 216],
    ['xxhdpi', 144, 324],
    ['xxxhdpi', 192, 432],
  ];
  for (const [density, legacySize, adaptiveSize] of androidDensities) {
    const legacyPixels = resizeRgba(master512, 512, 512, legacySize, legacySize);
    const flatSquare = flattenOnBg(legacyPixels, legacySize, legacySize, adaptive.adaptiveBgRgb);
    const roundCircle = maskCircleRgba(legacyPixels, legacySize, adaptive.adaptiveBgRgb);
    const fgPixels = resizeRgba(
      adaptive.fgCanvas,
      adaptive.canvasSize,
      adaptive.canvasSize,
      adaptiveSize,
      adaptiveSize,
    );
    const monoPixels = resizeRgba(
      adaptive.monoCanvas,
      adaptive.canvasSize,
      adaptive.canvasSize,
      adaptiveSize,
      adaptiveSize,
    );

    putBuf(
      `android/app/src/brandGenerated/res/mipmap-${density}/ic_launcher.png`,
      encodePng(legacySize, legacySize, flatSquare, true),
    );
    putBuf(
      `android/app/src/brandGenerated/res/mipmap-${density}/ic_launcher_round.png`,
      encodePng(legacySize, legacySize, roundCircle),
    );
    putBuf(
      `android/app/src/brandGenerated/res/mipmap-${density}/ic_launcher_foreground.png`,
      encodePng(adaptiveSize, adaptiveSize, fgPixels),
    );
    putBuf(
      `android/app/src/brandGenerated/res/mipmap-${density}/ic_launcher_monochrome.png`,
      encodePng(adaptiveSize, adaptiveSize, monoPixels),
    );
  }

  // 3. iOS xcconfig + AppIcon + LaunchLogo
  putStr(
    'ios/AOTG/Generated/Brand.xcconfig',
    `// AUTO-GENERATED FILE — DO NOT EDIT. Run \`npm run prepare:brand\` to regenerate.\n` +
      `BRAND_DISPLAY_NAME = ${escapeXcconfigValue(brandName)}\n` +
      `BRAND_LOGO_FINGERPRINT = ${logoFingerprint}\n`,
  );

  const iosAppIcons = [
    ['AppIcon-20@2x.png', 40],
    ['AppIcon-20@3x.png', 60],
    ['AppIcon-29@2x.png', 58],
    ['AppIcon-29@3x.png', 87],
    ['AppIcon-40@2x.png', 80],
    ['AppIcon-40@3x.png', 120],
    ['AppIcon-60@2x.png', 120],
    ['AppIcon-60@3x.png', 180],
    ['AppIcon-1024.png', 1024],
  ];
  for (const [filename, size] of iosAppIcons) {
    const src = size === decoded.width ? decoded.rgba : resizeRgba(decoded.rgba, decoded.width, decoded.height, size, size);
    const opaque = flattenOnBg(src, size, size, adaptive.adaptiveBgRgb);
    putBuf(
      `ios/AOTG/Images.xcassets/AppIcon.appiconset/${filename}`,
      encodePng(size, size, opaque, true),
    );
  }

  putStr(
    'ios/AOTG/Images.xcassets/LaunchLogo.imageset/Contents.json',
    JSON.stringify(
      {
        images: [
          { filename: 'LaunchLogo.png', idiom: 'universal', scale: '1x' },
          { filename: 'LaunchLogo@2x.png', idiom: 'universal', scale: '2x' },
          { filename: 'LaunchLogo@3x.png', idiom: 'universal', scale: '3x' },
        ],
        info: { author: 'syncBrand', version: 1 },
      },
      null,
      2,
    ) + '\n',
  );
  putBuf(
    'ios/AOTG/Images.xcassets/LaunchLogo.imageset/LaunchLogo.png',
    encodePng(120, 120, resizeRgba(master256, 256, 256, 120, 120)),
  );
  putBuf(
    'ios/AOTG/Images.xcassets/LaunchLogo.imageset/LaunchLogo@2x.png',
    encodePng(240, 240, resizeRgba(master256, 256, 256, 240, 240)),
  );
  putBuf(
    'ios/AOTG/Images.xcassets/LaunchLogo.imageset/LaunchLogo@3x.png',
    encodePng(360, 360, resizeRgba(master512, 512, 512, 360, 360)),
  );

  // 4. Backend public config JSON (strictly public brand settings only — never DB/secret values)
  putStr(
    'backend/generated/brand.json',
    JSON.stringify(
      {
        brand_name: brandName,
        public_api_origin: publicApiOrigin,
        privacy_contact_email: privacyContactEmail,
        logo_fingerprint: logoFingerprint,
      },
      null,
      2,
    ) + '\n',
  );

  return outputs;
}

function computeInputDigest(validated) {
  return sha256(
    Buffer.from(
      JSON.stringify({
        brandName: validated.brandName,
        brandLogoRel: validated.brandLogoRel,
        publicApiOrigin: validated.publicApiOrigin,
        privacyContactEmail: validated.privacyContactEmail,
        logoFingerprint: validated.logoFingerprint,
        maskFingerprint: validated.maskFingerprint,
        scriptVersion: 1,
      }),
      'utf8',
    ),
  );
}

function syncBrand({
  rootDir = REPO_ROOT,
  production = false,
  checkOnly = false,
  overrides = {},
} = {}) {
  const raw = readBrandEnv(rootDir, overrides);
  const validated = validateBrandInputs(raw, { rootDir, production });
  const inputDigest = computeInputDigest(validated);
  const manifestPath = path.join(rootDir, 'src/branding/generated/.sync-manifest.json');

  if (checkOnly) {
    if (!fs.existsSync(manifestPath)) {
      throw new Error('Generated brand manifest missing. Run `npm run prepare:brand`.');
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.inputDigest !== inputDigest) {
      throw new Error('Generated brand outputs are stale compared to .env / BRAND_LOGO.');
    }
    for (const [relPath, expectedHash] of Object.entries(manifest.outputs || {})) {
      const absPath = path.join(rootDir, relPath);
      if (!fs.existsSync(absPath)) {
        throw new Error(`Missing generated brand file: ${relPath}`);
      }
      const actualHash = sha256(fs.readFileSync(absPath));
      if (actualHash !== expectedHash) {
        throw new Error(`Generated brand file modified or stale: ${relPath}`);
      }
    }
    return { status: 'up-to-date', brandName: validated.brandName, changed: 0 };
  }

  // Fast idempotent short-circuit if manifest matches AND all expected files match hashes
  if (fs.existsSync(manifestPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (prev.inputDigest === inputDigest && prev.outputs) {
        let allOk = true;
        for (const [relPath, expectedHash] of Object.entries(prev.outputs)) {
          const absPath = path.join(rootDir, relPath);
          if (!fs.existsSync(absPath) || sha256(fs.readFileSync(absPath)) !== expectedHash) {
            allOk = false;
            break;
          }
        }
        if (allOk) {
          return { status: 'cached', brandName: validated.brandName, changed: 0 };
        }
      }
    } catch {
      // Regenerate below
    }
  }

  const outputs = buildGeneratedArtifacts(validated, rootDir);
  let changed = 0;
  const outputHashes = {};
  for (const [relPath, content] of outputs.entries()) {
    const absPath = path.join(rootDir, relPath);
    if (writeIfChanged(absPath, content)) {
      changed += 1;
    }
    outputHashes[relPath] = sha256(content);
  }

  writeIfChanged(
    manifestPath,
    Buffer.from(
      JSON.stringify(
        {
          inputDigest,
          brandName: validated.brandName,
          logoFingerprint: validated.logoFingerprint,
          outputs: outputHashes,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    ),
  );

  return {
    status: changed > 0 ? 'updated' : 'verified',
    brandName: validated.brandName,
    changed,
  };
}

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const production =
    args.has('--production') ||
    process.env.BRAND_PRODUCTION === '1' ||
    process.env.CI_RELEASE === '1';
  const quiet = args.has('--quiet');

  try {
    const res = syncBrand({ production, checkOnly });
    if (!quiet) {
      console.log(`[brand] ${res.status}: ${res.brandName} (${res.changed} updated)`);
    }
  } catch (err) {
    console.error(`[brand] ERROR: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  parseDotEnvFile,
  readBrandEnv,
  validateBrandInputs,
  escapeAndroidXmlString,
  escapeXcconfigValue,
  syncBrand,
};
