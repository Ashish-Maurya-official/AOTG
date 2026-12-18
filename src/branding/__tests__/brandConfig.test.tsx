import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import BrandLogo from '../../components/BrandLogo';
import {
  brand,
  BRAND_LOGO_128,
  BRAND_LOGO_256,
  BRAND_LOGO_512,
  TEST_BRAND_FIXTURE,
} from '../brandConfig';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { decodePngRgba, encodePng } = require('../../../scripts/brandPng');
const {
  escapeAndroidXmlString,
  parseDotEnvFile,
  syncBrand,
} = require('../../../scripts/syncBrand');

function makeSyntheticLogoPng(size = 512, fillRgba: [number, number, number, number], centerRgba: [number, number, number, number]) {
  const rgba = new Uint8Array(size * size * 4);
  const c = size / 2;
  const rInner = size * 0.28;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const inCenter = Math.hypot(x - c, y - c) <= rInner;
      const px = inCenter ? centerRgba : fillRgba;
      rgba[idx] = px[0];
      rgba[idx + 1] = px[1];
      rgba[idx + 2] = px[2];
      rgba[idx + 3] = px[3];
    }
  }
  return encodePng(size, size, rgba);
}

describe('Centralized brand config, BrandLogo, and asset generation', () => {
  it('exposes generated brand config, deterministic fixture shape, and static logo assets', () => {
    expect(brand.name.length).toBeGreaterThan(0);
    expect(brand.logoFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(TEST_BRAND_FIXTURE.name).toBe('AOTG');
    expect(BRAND_LOGO_128).toBeDefined();
    expect(BRAND_LOGO_256).toBeDefined();
    expect(BRAND_LOGO_512).toBeDefined();

    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(<BrandLogo size={64} />);
    });
    const img = tree.root.findByType(require('react-native').Image);
    expect(img.props.source).toBe(BRAND_LOGO_128);
    expect(img.props.accessibilityLabel).toBe(`${brand.name} logo`);

    act(() => {
      tree.update(<BrandLogo size={200} accessibilityLabel="Custom Brand" />);
    });
    expect(tree.root.findByType(require('react-native').Image).props.source).toBe(BRAND_LOGO_256);
    expect(tree.root.findByType(require('react-native').Image).props.accessibilityLabel).toBe('Custom Brand');
    act(() => {
      tree.unmount();
    });
  });

  it('escapes XML special chars including ampersands and supports clean dual-brand rebuilds', () => {
    expect(escapeAndroidXmlString('North & South AI')).toBe('North &amp; South AI');
    expect(escapeAndroidXmlString('@Lead')).toBe('\\@Lead');

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-sync-test-'));
    try {
      const assetsDir = path.join(tmpRoot, 'assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      const logoOne = path.join(assetsDir, 'logo1.png');
      const logoTwo = path.join(assetsDir, 'logo2.png');
      fs.writeFileSync(logoOne, makeSyntheticLogoPng(512, [10, 12, 16, 255], [240, 245, 250, 255]));
      fs.writeFileSync(logoTwo, makeSyntheticLogoPng(512, [245, 245, 245, 255], [16, 90, 210, 255]));

      fs.writeFileSync(
        path.join(tmpRoot, '.env.example'),
        'BRAND_NAME="Default Brand"\nBRAND_LOGO="assets/logo1.png"\nPUBLIC_API_ORIGIN=""\nPRIVACY_CONTACT_EMAIL=""\n',
      );
      fs.writeFileSync(
        path.join(tmpRoot, '.env'),
        'BRAND_NAME="Vertex & Studio Local Assistant Long Edition"\nBRAND_LOGO="assets/logo2.png"\nPUBLIC_API_ORIGIN="https://policy.vertex.example"\nPRIVACY_CONTACT_EMAIL="privacy@vertex.example"\n',
      );

      expect(parseDotEnvFile(path.join(tmpRoot, '.env')).BRAND_NAME).toBe(
        'Vertex & Studio Local Assistant Long Edition',
      );

      const first = syncBrand({ rootDir: tmpRoot });
      expect(first.brandName).toBe('Vertex & Studio Local Assistant Long Edition');
      expect(syncBrand({ rootDir: tmpRoot, checkOnly: true }).status).toBe('up-to-date');

      const xmlStrings = fs.readFileSync(
        path.join(tmpRoot, 'android/app/src/brandGenerated/res/values/brand_strings.xml'),
        'utf8',
      );
      expect(xmlStrings).toContain('<string name="app_name">Vertex &amp; Studio Local Assistant Long Edition</string>');
      expect(xmlStrings).toContain('Vertex &amp; Studio Local Assistant Long Edition Voice</string>');

      const generatedTs = fs.readFileSync(path.join(tmpRoot, 'src/branding/generated/brand.ts'), 'utf8');
      const expectedFp2 = crypto.createHash('sha256').update(fs.readFileSync(logoTwo)).digest('hex');
      expect(generatedTs).toContain(expectedFp2);
      expect(generatedTs).toContain('"Vertex & Studio Local Assistant Long Edition"');

      const xcconfig = fs.readFileSync(path.join(tmpRoot, 'ios/AOTG/Generated/Brand.xcconfig'), 'utf8');
      expect(xcconfig).toContain('BRAND_DISPLAY_NAME = Vertex & Studio Local Assistant Long Edition');

      const decodedAdaptiveFg = decodePngRgba(
        fs.readFileSync(
          path.join(tmpRoot, 'android/app/src/brandGenerated/res/mipmap-mdpi/ic_launcher_foreground.png'),
        ),
      );
      expect(decodedAdaptiveFg.width).toBe(108);
      expect(decodedAdaptiveFg.height).toBe(108);

      // Process env override wins over .env and invalidates fingerprint cleanly
      const second = syncBrand({
        rootDir: tmpRoot,
        overrides: {
          BRAND_NAME: 'AOTG',
          BRAND_LOGO: 'assets/logo1.png',
        },
      });
      expect(second.brandName).toBe('AOTG');
      expect(second.changed).toBeGreaterThan(0);

      // Replacing artwork bytes at same path invalidates checkOnly until rebuilt
      fs.writeFileSync(logoOne, makeSyntheticLogoPng(512, [20, 40, 60, 255], [220, 220, 120, 255]));
      expect(() =>
        syncBrand({
          rootDir: tmpRoot,
          checkOnly: true,
          overrides: { BRAND_NAME: 'AOTG', BRAND_LOGO: 'assets/logo1.png' },
        }),
      ).toThrow(/stale/i);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rejects empty brand, invalid logo, low-contrast flat image, and placeholder release inputs', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-validate-test-'));
    try {
      const assetsDir = path.join(tmpRoot, 'assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      const flatLogo = path.join(assetsDir, 'flat.png');
      fs.writeFileSync(flatLogo, makeSyntheticLogoPng(512, [30, 30, 30, 255], [30, 30, 30, 255]));
      const goodLogo = path.join(assetsDir, 'good.png');
      fs.writeFileSync(goodLogo, makeSyntheticLogoPng(512, [10, 10, 10, 255], [255, 255, 255, 255]));

      fs.writeFileSync(path.join(tmpRoot, '.env.example'), 'BRAND_NAME="Test"\nBRAND_LOGO="assets/flat.png"\n');
      expect(() => syncBrand({ rootDir: tmpRoot })).toThrow(/contrast|detail/i);

      expect(() =>
        syncBrand({
          rootDir: tmpRoot,
          production: true,
          overrides: {
            BRAND_NAME: 'ReleaseBrand',
            BRAND_LOGO: 'assets/good.png',
            PUBLIC_API_ORIGIN: 'https://aotg.example.invalid',
            PRIVACY_CONTACT_EMAIL: 'privacy@example.invalid',
          },
        }),
      ).toThrow(/placeholder|domain/i);

      expect(() =>
        syncBrand({
          rootDir: tmpRoot,
          overrides: {
            BRAND_NAME: '',
            BRAND_LOGO: 'assets/good.png',
          },
        }),
      ).toThrow(/BRAND_NAME must be non-empty/i);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
