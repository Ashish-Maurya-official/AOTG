declare const __dirname: string;
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  checkI18nSource,
  checkReleasePlaceholders,
  runGuardrails,
  scanSourceTextForBrandLiterals,
} = require('../../../scripts/checkGuardrails');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

describe('CI guardrail checks', () => {
  it('passes guardrails across the active repository', () => {
    const result = runGuardrails({ rootDir: REPO_ROOT, checkBrand: true, release: false });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.checkedFiles).toBeGreaterThan(20);
  });

  it('flags hardcoded display brand literals while allowing compatibility identifiers', () => {
    const badFile = `
      import React from 'react';
      import { Text } from 'react-native';
      const STORAGE_KEY = '@aotg/pals_v1';
      const DEEP_LINK = 'aotg://chat';
      const LEGACY_FORMAT = 'aotg_backup_v1';
      export function Sample() {
        return <Text>AI On The Go · Zero-Cloud</Text>;
      }
      export const TITLE = 'Welcome to AOTG';
    `;
    const findings = scanSourceTextForBrandLiterals('src/components/Sample.tsx', badFile);
    expect(findings.length).toBe(2);
    expect(findings.map((f: { rule: string }) => f.rule)).toEqual(
      expect.arrayContaining(['legacy privacy claim (Zero-Cloud)', 'hardcoded brand acronym (AOTG)']),
    );
  });

  it('detects missing keys, duplicate keys, and placeholder mismatches in i18n dictionaries', () => {
    const brokenI18n = `
      export interface TranslationDictionary {
        hello: string;
        countLabel: string;
      }
      const EN_DICT: TranslationDictionary = {
        hello: 'Hello',
        countLabel: '{count} items',
      };
      const HI_DICT: TranslationDictionary = {
        hello: 'नमस्ते',
        hello: 'नमस्ते',
        countLabel: 'आइटम',
      };
      const ES_DICT: TranslationDictionary = {
        hello: 'Hola',
        countLabel: '{count} elementos',
      };
      const AR_DICT: TranslationDictionary = {
        hello: 'مرحبا',
      };
    `;
    const errors = checkI18nSource(brokenI18n);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Duplicate key "hello" in HI_DICT'),
        expect.stringContaining('Placeholder mismatch in HI_DICT.countLabel'),
        expect.stringContaining('AR_DICT is missing translation for key "countLabel"'),
      ]),
    );
  });

  it('flags placeholder iOS bundle identifiers and missing release metadata in release mode', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guardrail-rel-'));
    try {
      fs.mkdirSync(path.join(tempDir, 'ios', 'AOTG.xcodeproj'), { recursive: true });
      fs.mkdirSync(path.join(tempDir, 'assets', 'branding'), { recursive: true });
      fs.writeFileSync(
        path.join(tempDir, '.env'),
        'BRAND_NAME="Test Brand"\nBRAND_LOGO="assets/branding/logo.png"\nPUBLIC_API_ORIGIN=""\nPRIVACY_CONTACT_EMAIL=""\n',
      );
      fs.writeFileSync(
        path.join(tempDir, 'ios', 'AOTG.xcodeproj', 'project.pbxproj'),
        'PRODUCT_BUNDLE_IDENTIFIER = "org.reactjs.native.example.$(PRODUCT_NAME:rfc1034identifier)";',
      );
      const errors = checkReleasePlaceholders(tempDir, true);
      expect(errors.length).toBeGreaterThanOrEqual(1);
      expect(errors.some((e: string) => e.includes('org.reactjs.native.example'))).toBe(true);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
