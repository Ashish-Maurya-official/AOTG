#!/usr/bin/env node
/**
 * CI & release guardrail checks:
 *  1. Generated brand asset freshness (syncBrand --check)
 *  2. Display brand literals in runtime UI code (disallows hardcoded product names)
 *  3. i18n dictionary integrity (missing keys, duplicate keys, placeholder parity)
 *  4. Release placeholders and secret hygiene
 */

const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { readBrandEnv, syncBrand, validateBrandInputs } = require('./syncBrand');

const REPO_ROOT = path.resolve(__dirname, '..');

const DISPLAY_FORBIDDEN_PATTERNS = [
  { label: 'legacy privacy claim (Zero-Cloud)', re: /\bZero-Cloud\b/i },
  { label: 'legacy privacy claim (Zero-Egress)', re: /\bZero-Egress\b/i },
  { label: 'unrelated app brand (PocketPal)', re: /\bPocketPal\b/i },
  { label: 'hardcoded expanded brand name', re: /\bAI\s+On\s+The\s+Go\b/i },
  { label: 'hardcoded brand acronym (AOTG)', re: /\bAOTG\b/ },
];

const TECHNICAL_ID_RE =
  /^(?:@aotg\/|aotg:\/\/|aotg_|aotg\.|com\.ashish\.technologies\.aotg|AOTGLiveTools|AOTG-|AOTG\/|X-AOTG)/;

function walkTsFiles(dirPath, out = []) {
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === 'node_modules' ||
        entry.name === '__tests__' ||
        entry.name === 'generated' ||
        (dirPath.endsWith(`${path.sep}src`) && entry.name === 'branding')
      ) {
        continue;
      }
      walkTsFiles(full, out);
    } else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name) && !/\.test\.(?:ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function isInsideImportOrCompatKey(node) {
  let curr = node.parent;
  while (curr) {
    if (ts.isImportDeclaration(curr) || ts.isExportDeclaration(curr)) {
      return true;
    }
    if (ts.isCallExpression(curr) && ts.isIdentifier(curr.expression) && curr.expression.text === 'require') {
      return true;
    }
    if (ts.isTypeNode(curr) || ts.isLiteralTypeNode(curr)) {
      // Allow legacy wire-format union types like `'personalization_backup_v1' | 'aotg.personalization.v1'`
      return true;
    }
    curr = curr.parent;
  }
  return false;
}

function scanSourceTextForBrandLiterals(filePath, sourceText) {
  const findings = [];
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);

  function checkText(node, rawValue) {
    const trimmed = String(rawValue || '').trim();
    if (!trimmed) return;
    if (TECHNICAL_ID_RE.test(trimmed)) return;
    // Allow internal format version literals & deep links embedded in URL checks
    if (/^[a-z0-9_.-]+(?:_v\d+|\.v\d+)$/i.test(trimmed)) return;

    for (const rule of DISPLAY_FORBIDDEN_PATTERNS) {
      if (rule.re.test(trimmed)) {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        findings.push({
          file: filePath,
          line: pos.line + 1,
          rule: rule.label,
          sample: trimmed.slice(0, 80),
        });
        break;
      }
    }
  }

  function visit(node) {
    if (ts.isJsxText(node)) {
      checkText(node, node.text);
    } else if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      !isInsideImportOrCompatKey(node)
    ) {
      checkText(node, node.text);
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return findings;
}

function extractPlaceholders(text) {
  const out = new Set();
  const re = /\{([a-zA-Z0-9_]+)\}/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    out.add(match[1]);
  }
  return Array.from(out).sort();
}

function getPropertyKeyName(node) {
  if (!node) return null;
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) {
    return node.text;
  }
  return null;
}

function checkI18nSource(sourceText, filePath = 'src/i18n/index.ts') {
  const errors = [];
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);

  let interfaceKeys = null;
  const dicts = {};

  function visit(node) {
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'TranslationDictionary') {
      const seen = new Set();
      interfaceKeys = [];
      for (const member of node.members) {
        const name = getPropertyKeyName(member.name);
        if (!name) continue;
        if (seen.has(name)) {
          errors.push(`Duplicate key "${name}" in TranslationDictionary interface.`);
        } else {
          seen.add(name);
          interfaceKeys.push(name);
        }
      }
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const dictName = node.name.text;
      if (['EN_DICT', 'HI_DICT', 'ES_DICT', 'AR_DICT'].includes(dictName) && node.initializer) {
        let objExpr = node.initializer;
        if (ts.isAsExpression(objExpr) || ts.isSatisfiesExpression(objExpr)) {
          objExpr = objExpr.expression;
        }
        if (ts.isObjectLiteralExpression(objExpr)) {
          const map = new Map();
          for (const prop of objExpr.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const keyName = getPropertyKeyName(prop.name);
            if (!keyName) continue;
            if (map.has(keyName)) {
              errors.push(`Duplicate key "${keyName}" in ${dictName}.`);
              continue;
            }
            let value = '';
            if (ts.isStringLiteral(prop.initializer) || ts.isNoSubstitutionTemplateLiteral(prop.initializer)) {
              value = prop.initializer.text;
            }
            map.set(keyName, value);
          }
          dicts[dictName] = map;
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);

  if (!interfaceKeys || interfaceKeys.length === 0) {
    errors.push('Could not locate TranslationDictionary interface in src/i18n/index.ts.');
    return errors;
  }

  const requiredDicts = ['EN_DICT', 'HI_DICT', 'ES_DICT', 'AR_DICT'];
  let missingDict = false;
  for (const dictName of requiredDicts) {
    if (!dicts[dictName]) {
      errors.push(`Could not locate ${dictName} object literal in src/i18n/index.ts.`);
      missingDict = true;
    }
  }
  if (missingDict) return errors;

  const enDict = dicts.EN_DICT;
  for (const key of interfaceKeys) {
    if (!enDict.has(key)) {
      errors.push(`EN_DICT is missing TranslationDictionary key "${key}".`);
    }
  }

  for (const dictName of requiredDicts) {
    const map = dicts[dictName];
    for (const key of interfaceKeys) {
      if (!map.has(key)) {
        errors.push(`${dictName} is missing translation for key "${key}".`);
        continue;
      }
      const val = map.get(key);
      if (!val || !val.trim()) {
        errors.push(`${dictName}.${key} is empty.`);
      }
    }
    for (const key of map.keys()) {
      if (!interfaceKeys.includes(key)) {
        errors.push(`${dictName} has extra key "${key}" not declared in TranslationDictionary.`);
      }
    }
    if (dictName !== 'EN_DICT') {
      for (const key of interfaceKeys) {
        if (!enDict.has(key) || !map.has(key)) continue;
        const expectedVars = extractPlaceholders(enDict.get(key));
        const actualVars = extractPlaceholders(map.get(key));
        if (JSON.stringify(expectedVars) !== JSON.stringify(actualVars)) {
          errors.push(
            `Placeholder mismatch in ${dictName}.${key}: expected [${expectedVars.join(', ')}], got [${actualVars.join(', ')}].`,
          );
        }
      }
    }
  }

  return errors;
}

function checkReleasePlaceholders(rootDir, releaseMode) {
  const errors = [];
  const raw = readBrandEnv(rootDir);
  try {
    validateBrandInputs(raw, { rootDir, production: releaseMode });
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  if (releaseMode) {
    const pbxPath = path.join(rootDir, 'ios', 'AOTG.xcodeproj', 'project.pbxproj');
    if (fs.existsSync(pbxPath)) {
      const pbx = fs.readFileSync(pbxPath, 'utf8');
      if (pbx.includes('org.reactjs.native.example')) {
        errors.push(
          'ios/AOTG.xcodeproj/project.pbxproj still references placeholder bundle identifier org.reactjs.native.example.',
        );
      }
    }
  }
  return errors;
}

function scanMobileSecrets(files, rootDir) {
  const errors = [];
  const secretPatterns = [
    { label: 'hardcoded MongoDB connection URI', re: /mongodb(?:\+srv)?:\/\//i },
    { label: 'hardcoded upload signing password literal', re: /MYAPP_UPLOAD_STORE_PASSWORD\s*=\s*["'][^"']+["']/ },
  ];
  for (const fullPath of files) {
    const text = fs.readFileSync(fullPath, 'utf8');
    for (const rule of secretPatterns) {
      if (rule.re.test(text)) {
        errors.push(`${path.relative(rootDir, fullPath)}: contains ${rule.label}`);
      }
    }
  }
  return errors;
}

function runGuardrails({ rootDir = REPO_ROOT, checkBrand = true, release = false } = {}) {
  const errors = [];

  if (checkBrand) {
    try {
      syncBrand({ rootDir, production: release, checkOnly: true });
    } catch (err) {
      errors.push(`Generated brand assets check failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const tsFiles = [
    ...(fs.existsSync(path.join(rootDir, 'App.tsx')) ? [path.join(rootDir, 'App.tsx')] : []),
    ...walkTsFiles(path.join(rootDir, 'src')),
  ];

  for (const fullPath of tsFiles) {
    const sourceText = fs.readFileSync(fullPath, 'utf8');
    const rel = path.relative(rootDir, fullPath);
    for (const finding of scanSourceTextForBrandLiterals(rel, sourceText)) {
      errors.push(`${finding.file}:${finding.line}: ${finding.rule} (${JSON.stringify(finding.sample)})`);
    }
  }

  const i18nPath = path.join(rootDir, 'src', 'i18n', 'index.ts');
  if (fs.existsSync(i18nPath)) {
    const i18nText = fs.readFileSync(i18nPath, 'utf8');
    errors.push(...checkI18nSource(i18nText, 'src/i18n/index.ts'));
  }

  errors.push(...scanMobileSecrets(tsFiles, rootDir));
  errors.push(...checkReleasePlaceholders(rootDir, release));

  return {
    ok: errors.length === 0,
    checkedFiles: tsFiles.length,
    errors,
  };
}

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  const release =
    args.has('--release') ||
    args.has('--production') ||
    process.env.CI_RELEASE === '1';
  const res = runGuardrails({ release });
  if (!res.ok) {
    console.error(`[guardrails] failed (${res.errors.length} issue(s)):`);
    for (const err of res.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(`[guardrails] ok (${res.checkedFiles} source files verified${release ? ', release mode' : ''})`);
}

module.exports = {
  checkI18nSource,
  checkReleasePlaceholders,
  extractPlaceholders,
  runGuardrails,
  scanSourceTextForBrandLiterals,
};
