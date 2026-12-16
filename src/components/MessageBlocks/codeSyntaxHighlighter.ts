export type CodeTokenKind =
    | 'plain'
    | 'comment'
    | 'control'
    | 'keyword'
    | 'constant'
    | 'string'
    | 'number'
    | 'type'
    | 'function'
    | 'property'
    | 'tag'
    | 'attribute'
    | 'operator';

export interface CodeToken {
    kind: CodeTokenKind;
    text: string;
}

export type CodePalette = Record<CodeTokenKind, string>;

const DARK_CODE_PALETTE: Omit<CodePalette, 'plain'> = {
    comment: '#8B949E',
    control: '#C586C0',
    keyword: '#569CD6',
    constant: '#4FC1FF',
    string: '#CE9178',
    number: '#B5CEA8',
    type: '#4EC9B0',
    function: '#DCDCAA',
    property: '#9CDCFE',
    tag: '#569CD6',
    attribute: '#9CDCFE',
    operator: '#D4D4D4',
};

const LIGHT_CODE_PALETTE: Omit<CodePalette, 'plain'> = {
    comment: '#6E7781',
    control: '#AF00DB',
    keyword: '#0550AE',
    constant: '#0070C1',
    string: '#A31515',
    number: '#098658',
    type: '#267F99',
    function: '#795E26',
    property: '#0451A5',
    tag: '#800000',
    attribute: '#0451A5',
    operator: '#383A42',
};

const PLAIN_TEXT_LANGS = new Set(['txt', 'plaintext', 'text', 'csv']);
const HASH_COMMENT_LANGS = new Set([
    'py', 'python', 'sh', 'bash', 'zsh', 'shell', 'yaml', 'yml',
    'toml', 'ini', 'rb', 'ruby', 'r', 'perl', 'makefile', 'dockerfile', 'php',
]);
const C_PREPROCESSOR_LANGS = new Set(['c', 'cpp', 'c++', 'h', 'hpp', 'objc', 'objective_c', 'cs', 'csharp']);
const SLASH_COMMENT_LANGS = new Set([
    'js', 'javascript', 'jsx', 'ts', 'typescript', 'tsx', 'mjs', 'cjs',
    'kt', 'kotlin', 'java', 'swift', 'c', 'cpp', 'c++', 'h', 'hpp',
    'cs', 'csharp', 'go', 'rs', 'rust', 'dart', 'php', 'scss', 'less',
    'objc', 'objective_c', 'jsonc', 'glsl', 'hlsl', 'cuda',
]);
const DASH_COMMENT_LANGS = new Set(['sql', 'lua', 'hs', 'haskell']);
const MARKUP_LANGS = new Set(['html', 'xml', 'svg', 'jsx', 'tsx']);
const CSS_LANGS = new Set(['css', 'scss', 'less', 'sass']);
const SQL_LANGS = new Set(['sql']);
const SHELL_LANGS = new Set(['sh', 'bash', 'zsh', 'shell']);
const TRIPLE_QUOTE_LANGS = new Set(['py', 'python', 'kt', 'kotlin', 'scala', 'groovy', 'ex', 'elixir']);
const CASE_INSENSITIVE_LANGS = new Set(['sql']);
const MAX_HIGHLIGHT_LENGTH = 50000;

const CONTROL_KEYWORDS = new Set([
    'import', 'export', 'from', 'as', 'return', 'yield', 'await',
    'if', 'else', 'elif', 'switch', 'case', 'default', 'match', 'when',
    'for', 'while', 'do', 'break', 'continue', 'loop',
    'try', 'catch', 'finally', 'throw', 'throws', 'except', 'raise',
    'with', 'defer', 'go', 'select', 'goto',
    'fi', 'done', 'esac', 'then',
    'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER',
    'ON', 'GROUP', 'BY', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'UNION',
    'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'RETURNING',
    'CREATE', 'ALTER', 'DROP', 'TABLE', 'INDEX', 'VIEW', 'TRIGGER',
]);

const DECLARATION_KEYWORDS = new Set([
    'const', 'let', 'var', 'val', 'function', 'def', 'fn', 'fun', 'func',
    'class', 'struct', 'interface', 'type', 'enum', 'trait', 'impl', 'protocol',
    'extends', 'implements', 'package', 'module', 'namespace', 'using',
    'public', 'private', 'protected', 'internal', 'open', 'final', 'abstract',
    'static', 'readonly', 'constinit', 'constexpr', 'override', 'virtual',
    'async', 'suspend', 'inline', 'operator', 'extern', 'pub', 'mut', 'ref',
    'new', 'delete', 'typeof', 'instanceof', 'keyof', 'sizeof', 'lambda',
    'in', 'of', 'is', 'not', 'and', 'or', 'local', 'export',
    'true', 'false', 'null', 'undefined', 'nil', 'none', 'True', 'False', 'None',
    'this', 'self', 'super', 'Self', 'NaN', 'Infinity',
    'AND', 'OR', 'NOT', 'NULL', 'IS', 'IN', 'AS', 'DISTINCT', 'EXISTS',
    'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'CONSTRAINT', 'DEFAULT', 'CASCADE',
    'TRUE', 'FALSE', 'BEGIN', 'COMMIT', 'ROLLBACK', 'TRANSACTION',
]);

const BUILTIN_TYPES = new Set([
    'void', 'string', 'number', 'boolean', 'object', 'any', 'unknown', 'never',
    'bigint', 'symbol', 'int', 'int8', 'int16', 'int32', 'int64',
    'uint', 'uint8', 'uint16', 'uint32', 'uint64', 'uintptr',
    'i8', 'i16', 'i32', 'i64', 'i128', 'isize',
    'u8', 'u16', 'u32', 'u64', 'u128', 'usize',
    'f32', 'f64', 'float', 'double', 'decimal', 'char', 'byte', 'short', 'long',
    'bool', 'str', 'bytes', 'list', 'dict', 'set', 'tuple', 'rune',
    'VARCHAR', 'TEXT', 'INTEGER', 'INT', 'BIGINT', 'BOOLEAN', 'TIMESTAMP', 'JSONB',
]);

const NON_CALL_KEYWORDS = new Set([
    'if', 'elif', 'for', 'while', 'switch', 'catch', 'with', 'when',
    'return', 'throw', 'typeof', 'sizeof', 'await', 'yield', 'not', 'and', 'or',
    'SELECT', 'WHERE', 'VALUES', 'IN', 'SET',
]);

const IDENTIFIER_START_RE = /[A-Za-z_$]/;
const IDENTIFIER_CHAR_RE = /[A-Za-z0-9_$]/;
const DIGIT_RE = /[0-9]/;
const OPERATOR_CHARS = new Set(['=', '+', '-', '*', '/', '%', '!', '&', '|', '^', '~', '<', '>', '?', ':']);
const PASCAL_CASE_RE = /^[A-Z][A-Za-z0-9_]*$/;
const SCREAMING_SNAKE_RE = /^[A-Z][A-Z0-9_]+$/;
const CSS_UNIT_RE = /^(?:px|rem|em|vh|vw|vmin|vmax|ch|ex|pt|pc|cm|mm|in|deg|rad|turn|s|ms|%)\b/;
const UNTAGGED_C_DIRECTIVE_RE = /^#(?:include|define|undef|ifdef|ifndef|if|elif|else|endif|pragma|line|error|warning)\b/;

export function getCodePalette(isDark: boolean, baseTextColor: string): CodePalette {
    const palette = isDark ? DARK_CODE_PALETTE : LIGHT_CODE_PALETTE;
    return {
        plain: isDark ? '#E5E7EB' : baseTextColor,
        ...palette,
    };
}

function pushToken(tokens: CodeToken[], kind: CodeTokenKind, text: string): void {
    if (!text) return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind) {
        last.text += text;
        return;
    }
    tokens.push({ kind, text });
}

function skipHorizontalSpace(code: string, index: number): number {
    let pos = index;
    while (pos < code.length && (code[pos] === ' ' || code[pos] === '\t')) {
        pos++;
    }
    return pos;
}

function readToEndOfLine(code: string, start: number): number {
    const newlineIdx = code.indexOf('\n', start);
    return newlineIdx === -1 ? code.length : newlineIdx;
}

function readUntil(code: string, start: number, closing: string): number {
    const closeIdx = code.indexOf(closing, start);
    return closeIdx === -1 ? code.length : closeIdx + closing.length;
}

function readQuotedString(code: string, start: number, quote: string, allowMultiline: boolean): number {
    let i = start + 1;
    while (i < code.length) {
        const ch = code[i];
        if (ch === '\\') {
            i += 2;
            continue;
        }
        if (ch === quote) {
            return i + 1;
        }
        if (ch === '\n' && !allowMultiline) {
            return i;
        }
        i++;
    }
    return code.length;
}

function readTripleQuotedString(code: string, start: number, quote: string): number {
    const delimiter = quote.repeat(3);
    let i = start + 3;
    while (i < code.length) {
        if (code[i] === '\\') {
            i += 2;
            continue;
        }
        if (code.startsWith(delimiter, i)) {
            return i + 3;
        }
        i++;
    }
    return code.length;
}

function readNumberLiteral(code: string, start: number, isCss: boolean): number {
    let i = start;
    if (code[i] === '0' && i + 1 < code.length) {
        const next = code[i + 1].toLowerCase();
        if (next === 'x' || next === 'b' || next === 'o') {
            i += 2;
            while (i < code.length && /[0-9a-fA-F_]/.test(code[i])) {
                i++;
            }
            if (code[i] === 'n') i++;
            return i;
        }
    }

    if (code[i] === '.') {
        i++;
    }
    while (i < code.length && (DIGIT_RE.test(code[i]) || code[i] === '_')) {
        i++;
    }
    if (code[i] === '.' && i + 1 < code.length && DIGIT_RE.test(code[i + 1])) {
        i++;
        while (i < code.length && (DIGIT_RE.test(code[i]) || code[i] === '_')) {
            i++;
        }
    }
    if (i < code.length && (code[i] === 'e' || code[i] === 'E')) {
        let expPos = i + 1;
        if (code[expPos] === '+' || code[expPos] === '-') {
            expPos++;
        }
        if (expPos < code.length && DIGIT_RE.test(code[expPos])) {
            i = expPos;
            while (i < code.length && (DIGIT_RE.test(code[i]) || code[i] === '_')) {
                i++;
            }
        }
    }
    if (i < code.length && (code[i] === 'n' || code[i] === 'f' || code[i] === 'L')) {
        i++;
    } else if (isCss) {
        const unitMatch = CSS_UNIT_RE.exec(code.slice(i));
        if (unitMatch) {
            i += unitMatch[0].length;
        } else if (code[i] === '%') {
            i++;
        }
    }
    return i;
}

function findPrevNonSpaceChar(code: string, index: number): string {
    let pos = index - 1;
    while (pos >= 0 && (code[pos] === ' ' || code[pos] === '\t')) {
        pos--;
    }
    return pos >= 0 ? code[pos] : '';
}

function looksLikeArrowOrFunctionDecl(code: string, afterIdent: number): boolean {
    let pos = skipHorizontalSpace(code, afterIdent);
    if (code[pos] === '?') {
        pos = skipHorizontalSpace(code, pos + 1);
    }
    if (code[pos] !== '=') {
        return false;
    }
    pos = skipHorizontalSpace(code, pos + 1);
    if (code.startsWith('async', pos) && !IDENTIFIER_CHAR_RE.test(code[pos + 5] || '')) {
        pos = skipHorizontalSpace(code, pos + 5);
    }
    return code[pos] === '(';
}

function classifyIdentifier(
    word: string,
    code: string,
    start: number,
    end: number,
    lang: string,
): CodeTokenKind {
    const normalizedWord = CASE_INSENSITIVE_LANGS.has(lang) ? word.toUpperCase() : word;
    const prevChar = findPrevNonSpaceChar(code, start);
    const afterSpaces = skipHorizontalSpace(code, end);
    const nextChar = code[afterSpaces] || '';

    const afterMemberDot = prevChar === '.' || (start >= 2 && code.slice(0, start).trimEnd().endsWith('?.'));

    if (!afterMemberDot) {
        if (CONTROL_KEYWORDS.has(normalizedWord)) {
            return 'control';
        }
        if (DECLARATION_KEYWORDS.has(normalizedWord)) {
            return 'keyword';
        }
    }

    if (nextChar === '(' && !NON_CALL_KEYWORDS.has(normalizedWord)) {
        return 'function';
    }

    if (!afterMemberDot && looksLikeArrowOrFunctionDecl(code, end)) {
        return 'function';
    }

    if (BUILTIN_TYPES.has(normalizedWord)) {
        return 'type';
    }

    if (afterMemberDot) {
        if (PASCAL_CASE_RE.test(word) && /[a-z]/.test(word)) {
            return 'type';
        }
        return 'property';
    }

    if (SCREAMING_SNAKE_RE.test(word) && (word.includes('_') || word.length >= 2)) {
        return 'constant';
    }

    if (PASCAL_CASE_RE.test(word) && /[a-z]/.test(word)) {
        return 'type';
    }

    if (
        nextChar === ':' &&
        code[afterSpaces + 1] !== ':' &&
        (prevChar === '' || prevChar === '\n' || prevChar === '{' || prevChar === ',' || prevChar === '(' || prevChar === ';')
    ) {
        return 'property';
    }

    return 'plain';
}

function isJsxOrMarkupTagStart(code: string, index: number, lang: string): boolean {
    if (!MARKUP_LANGS.has(lang)) return false;
    const next = code[index + 1];
    if (!next) return false;
    if (next === '/') {
        return /[A-Za-z>]/.test(code[index + 2] || '');
    }
    if (!/[A-Za-z]/.test(next)) return false;

    if (lang === 'jsx' || lang === 'tsx') {
        const prev = findPrevNonSpaceChar(code, index);
        if (prev && /[A-Za-z0-9_$)\]]/.test(prev)) {
            return false;
        }
    }
    return true;
}

function scanTag(
    code: string,
    start: number,
    tokens: CodeToken[],
    lang: string,
): number {
    let i = start;
    pushToken(tokens, 'operator', code[i] === '<' && code[i + 1] === '/' ? '</' : '<');
    i += code[i + 1] === '/' ? 2 : 1;

    const tagStart = i;
    while (i < code.length && /[A-Za-z0-9_.:$-]/.test(code[i])) {
        i++;
    }
    if (i > tagStart) {
        const tagName = code.slice(tagStart, i);
        const tagKind: CodeTokenKind =
            (lang === 'jsx' || lang === 'tsx') && /^[A-Z]/.test(tagName) ? 'type' : 'tag';
        pushToken(tokens, tagKind, tagName);
    }

    while (i < code.length) {
        const ch = code[i];
        if (ch === '>') {
            pushToken(tokens, 'operator', '>');
            return i + 1;
        }
        if (ch === '/' && code[i + 1] === '>') {
            pushToken(tokens, 'operator', '/>');
            return i + 2;
        }
        if (/\s/.test(ch)) {
            const wsStart = i;
            while (i < code.length && /\s/.test(code[i])) i++;
            pushToken(tokens, 'plain', code.slice(wsStart, i));
            continue;
        }
        if (ch === '"' || ch === "'") {
            const strEnd = readQuotedString(code, i, ch, true);
            pushToken(tokens, 'string', code.slice(i, strEnd));
            i = strEnd;
            continue;
        }
        if (ch === '{') {
            pushToken(tokens, 'plain', '{');
            i++;
            let depth = 1;
            const exprStart = i;
            while (i < code.length && depth > 0) {
                if (code[i] === '"' || code[i] === "'") {
                    i = readQuotedString(code, i, code[i], false);
                    continue;
                }
                if (code[i] === '`') {
                    i = readQuotedString(code, i, '`', true);
                    continue;
                }
                if (code[i] === '{') depth++;
                else if (code[i] === '}') depth--;
                if (depth > 0) i++;
            }
            const inner = code.slice(exprStart, i);
            if (inner) {
                for (const token of tokenizeRange(inner, lang)) {
                    pushToken(tokens, token.kind, token.text);
                }
            }
            if (i < code.length && code[i] === '}') {
                pushToken(tokens, 'plain', '}');
                i++;
            }
            continue;
        }
        if (/[A-Za-z_:]/.test(ch)) {
            const attrStart = i;
            while (i < code.length && /[A-Za-z0-9_.:-]/.test(code[i])) i++;
            pushToken(tokens, 'attribute', code.slice(attrStart, i));
            continue;
        }
        if (ch === '=') {
            pushToken(tokens, 'operator', '=');
            i++;
            continue;
        }
        pushToken(tokens, 'plain', ch);
        i++;
    }

    return i;
}

function scanTemplateLiteral(
    code: string,
    start: number,
    tokens: CodeToken[],
    lang: string,
): number {
    let i = start + 1;
    let literalStart = start;

    while (i < code.length) {
        const ch = code[i];
        if (ch === '\\') {
            i += 2;
            continue;
        }
        if (ch === '`') {
            pushToken(tokens, 'string', code.slice(literalStart, i + 1));
            return i + 1;
        }
        if (ch === '$' && code[i + 1] === '{') {
            pushToken(tokens, 'string', code.slice(literalStart, i));
            pushToken(tokens, 'control', '${');
            i += 2;
            const exprStart = i;
            let depth = 1;
            while (i < code.length && depth > 0) {
                const ec = code[i];
                if (ec === '"' || ec === "'") {
                    i = readQuotedString(code, i, ec, false);
                    continue;
                }
                if (ec === '`') {
                    // Consume nested template string cleanly
                    const nestedTokens: CodeToken[] = [];
                    i = scanTemplateLiteral(code, i, nestedTokens, lang);
                    continue;
                }
                if (ec === '{') depth++;
                else if (ec === '}') depth--;
                if (depth > 0) i++;
            }
            const exprText = code.slice(exprStart, i);
            if (exprText) {
                for (const token of tokenizeRange(exprText, lang)) {
                    pushToken(tokens, token.kind, token.text);
                }
            }
            if (i < code.length && code[i] === '}') {
                pushToken(tokens, 'control', '}');
                i++;
            }
            literalStart = i;
            continue;
        }
        i++;
    }

    pushToken(tokens, 'string', code.slice(literalStart));
    return code.length;
}

function tokenizeRange(code: string, lang: string): CodeToken[] {
    const tokens: CodeToken[] = [];
    const allowSlashComments = !lang || SLASH_COMMENT_LANGS.has(lang);
    const allowBlockComments = !lang || SLASH_COMMENT_LANGS.has(lang) || CSS_LANGS.has(lang) || SQL_LANGS.has(lang);
    const allowHashComments = !lang || HASH_COMMENT_LANGS.has(lang);
    const allowDashComments = DASH_COMMENT_LANGS.has(lang);
    const allowTripleQuotes = !lang || TRIPLE_QUOTE_LANGS.has(lang);
    const allowTemplateStrings = !lang || !SQL_LANGS.has(lang);
    const allowMultilineStrings = CSS_LANGS.has(lang) || SQL_LANGS.has(lang) || MARKUP_LANGS.has(lang);
    const isCss = CSS_LANGS.has(lang);
    const isCPre = C_PREPROCESSOR_LANGS.has(lang);
    const isShell = SHELL_LANGS.has(lang);

    let i = 0;
    while (i < code.length) {
        const ch = code[i];

        // 1. Whitespace
        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
            const wsStart = i;
            while (i < code.length && (code[i] === ' ' || code[i] === '\t' || code[i] === '\n' || code[i] === '\r')) {
                i++;
            }
            pushToken(tokens, 'plain', code.slice(wsStart, i));
            continue;
        }

        // 2. Comments (always highest priority before strings/operators)
        if (code.startsWith('<!--', i)) {
            const end = readUntil(code, i + 4, '-->');
            pushToken(tokens, 'comment', code.slice(i, end));
            i = end;
            continue;
        }
        if (allowBlockComments && ch === '/' && code[i + 1] === '*') {
            const end = readUntil(code, i + 2, '*/');
            pushToken(tokens, 'comment', code.slice(i, end));
            i = end;
            continue;
        }
        if (allowSlashComments && ch === '/' && code[i + 1] === '/') {
            const end = readToEndOfLine(code, i + 2);
            pushToken(tokens, 'comment', code.slice(i, end));
            i = end;
            continue;
        }
        if (allowDashComments && ch === '-' && code[i + 1] === '-') {
            const end = readToEndOfLine(code, i + 2);
            pushToken(tokens, 'comment', code.slice(i, end));
            i = end;
            continue;
        }
        if (ch === '#') {
            if (isCPre) {
                const directiveMatch = /^#[A-Za-z_]+/.exec(code.slice(i));
                if (directiveMatch) {
                    pushToken(tokens, 'control', directiveMatch[0]);
                    i += directiveMatch[0].length;
                    continue;
                }
            } else if (!lang) {
                const directiveMatch = UNTAGGED_C_DIRECTIVE_RE.exec(code.slice(i));
                if (directiveMatch) {
                    pushToken(tokens, 'control', directiveMatch[0]);
                    i += directiveMatch[0].length;
                    continue;
                }
            }
            const hexMatch = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.exec(code.slice(i));
            if (hexMatch && (isCss || !allowHashComments || !lang)) {
                pushToken(tokens, 'number', hexMatch[0]);
                i += hexMatch[0].length;
                continue;
            }
            if (allowHashComments) {
                const end = readToEndOfLine(code, i + 1);
                pushToken(tokens, 'comment', code.slice(i, end));
                i = end;
                continue;
            }
        }

        // 3. Strings (single, double, triple-quoted, template literals)
        if ((ch === '"' || ch === "'") && allowTripleQuotes && code.startsWith(ch.repeat(3), i)) {
            const end = readTripleQuotedString(code, i, ch);
            pushToken(tokens, 'string', code.slice(i, end));
            i = end;
            continue;
        }
        if (ch === '"' || ch === "'") {
            const end = readQuotedString(code, i, ch, allowMultilineStrings);
            pushToken(tokens, 'string', code.slice(i, end));
            i = end;
            continue;
        }
        if (ch === '`' && allowTemplateStrings) {
            i = scanTemplateLiteral(code, i, tokens, lang);
            continue;
        }

        // 4. HTML / XML / JSX Tags
        if (ch === '<' && isJsxOrMarkupTagStart(code, i, lang)) {
            i = scanTag(code, i, tokens, lang);
            continue;
        }

        // 5. Decorators / Annotations (@Component, @Override, @property)
        if (ch === '@' && IDENTIFIER_START_RE.test(code[i + 1] || '')) {
            let end = i + 2;
            while (end < code.length && IDENTIFIER_CHAR_RE.test(code[end])) {
                end++;
            }
            pushToken(tokens, 'function', code.slice(i, end));
            i = end;
            continue;
        }

        // 6. Shell variables ($HOME, ${VAR}) & CLI flags (--save-dev)
        if (isShell && ch === '$') {
            let end = i + 1;
            if (code[end] === '{') {
                const close = code.indexOf('}', end + 1);
                end = close === -1 ? code.length : close + 1;
            } else {
                while (end < code.length && /[A-Za-z0-9_?!*@#$-]/.test(code[end])) {
                    end++;
                }
            }
            pushToken(tokens, 'property', code.slice(i, end));
            i = end;
            continue;
        }
        if (isShell && ch === '-' && /[A-Za-z-]/.test(code[i + 1] || '')) {
            let end = i + 1;
            while (end < code.length && /[A-Za-z0-9_-]/.test(code[end])) {
                end++;
            }
            pushToken(tokens, 'property', code.slice(i, end));
            i = end;
            continue;
        }

        // 7. Numbers
        if (
            DIGIT_RE.test(ch) ||
            (ch === '.' && DIGIT_RE.test(code[i + 1] || ''))
        ) {
            const end = readNumberLiteral(code, i, isCss);
            pushToken(tokens, 'number', code.slice(i, end));
            i = end;
            continue;
        }

        // 8. Arrow operator (`=>`)
        if (ch === '=' && code[i + 1] === '>') {
            pushToken(tokens, 'keyword', '=>');
            i += 2;
            continue;
        }

        // 9. Identifiers, Keywords, Types, Functions, Properties
        if (IDENTIFIER_START_RE.test(ch)) {
            let end = i + 1;
            while (end < code.length && (IDENTIFIER_CHAR_RE.test(code[end]) || (isCss && code[end] === '-'))) {
                end++;
            }
            const word = code.slice(i, end);
            const kind = isCss && code[skipHorizontalSpace(code, end)] === ':'
                ? 'property'
                : classifyIdentifier(word, code, i, end, lang);
            pushToken(tokens, kind, word);
            i = end;
            continue;
        }

        // 10. Operators
        if (OPERATOR_CHARS.has(ch)) {
            let end = i + 1;
            while (end < code.length && OPERATOR_CHARS.has(code[end])) {
                end++;
            }
            pushToken(tokens, 'operator', code.slice(i, end));
            i = end;
            continue;
        }

        // 11. Punctuation / fallback
        pushToken(tokens, 'plain', ch);
        i++;
    }

    return tokens;
}

/**
 * Conservative heuristic language guesser for untagged code fences.
 * Returns '' when signals are weak or ambiguous so prose/unknown text isn't mislabeled.
 */
export function detectCodeLanguage(code: string): string {
    const trimmed = code?.trim() || '';
    if (trimmed.length < 8) return '';
    const sample = trimmed.slice(0, 1500);

    // 1. Shebangs
    if (/^#!(?:\/usr\/bin\/env\s+)?(?:ba|z)?sh\b/i.test(sample)) return 'bash';
    if (/^#!(?:\/usr\/bin\/env\s+)?python\d?/i.test(sample)) return 'python';
    if (/^#!(?:\/usr\/bin\/env\s+)?(?:node|deno|bun)\b/i.test(sample)) return 'js';

    // 2. HTML (exclude JSX markers like className= or arrow functions)
    if (
        /^<(?:!doctype\s+html|html|head|body)\b/i.test(sample) ||
        (/^<(?:div|section|article|main|header|footer|nav|table|ul|ol|form|button|h[1-6]|p)\b[^>]*>/i.test(
            sample,
        ) &&
            /<\/(?:div|section|article|main|header|footer|nav|table|ul|ol|form|button|h[1-6]|p)>/i.test(
                sample,
            ) &&
            !/\bclassName=|=>|import\s+React\b/.test(sample))
    ) {
        return 'html';
    }

    // 3. SQL statements
    if (
        /^(?:--[^\n]*\n\s*)*\s*(?:SELECT\s+[\s\S]+?\s+FROM|INSERT\s+INTO\s+|UPDATE\s+[A-Za-z_"`[\]\w.]+\s+SET\s+|DELETE\s+FROM\s+|CREATE\s+(?:TABLE|INDEX|VIEW|DATABASE)\s+|ALTER\s+TABLE\s+|WITH\s+[A-Za-z_]\w*\s+AS\s*\()/i.test(
            sample,
        )
    ) {
        return 'sql';
    }

    // 4. Python (skip brace-heavy C/JS lookalikes)
    if (
        /(?:^|\n)\s*(?:def\s+[a-zA-Z_]\w*\s*\([^)]*\)\s*(?:->\s*[^:\n]+)?\s*:|class\s+[A-Z]\w*(?:\([^)]*\))?\s*:|from\s+[a-zA-Z_][\w.]*\s+import\s+|if\s+__name__\s*==\s*['"]__main__['"]\s*:)/.test(
            sample,
        ) &&
        !/;\s*(?:\n|$)/.test(sample)
    ) {
        return 'python';
    }

    // 5. CSS stylesheets
    if (
        /(?:^|\n)\s*(?:[.#@:][A-Za-z_][\w-]*(?:\s*,\s*[.#]?[A-Za-z_][\w-]*)*|body|html)\s*\{[^}]*:[ \t]*[^;{}\n]+;[^}]*\}/.test(
            sample,
        ) &&
        !/\b(?:const|let|var|function|return)\b|=>/.test(sample)
    ) {
        return 'css';
    }

    // 6. C/C++ preprocessor headers
    if (
        /(?:^|\n)\s*#include\s*[<"][^>"]+[>"]/.test(sample) &&
        /\b(?:int|void|char|auto|std::|printf|cout|return)\b/.test(sample)
    ) {
        return 'cpp';
    }

    // 7. TypeScript / JavaScript
    const hasJsDecl =
        /(?:^|\n)\s*(?:import\s+(?:type\s+)?[\w{},\s*]+\s+from\s+|export\s+(?:default\s+|async\s+)?(?:const|let|function|class|interface|type)\b|const\s+[A-Za-z_$]\w*\s*=|async\s+function\s+[A-Za-z_$]|function\s+[A-Za-z_$]\w*\s*\()/.test(
            sample,
        );
    if (hasJsDecl) {
        if (
            /\b(?:interface\s+[A-Z]\w*|type\s+[A-Z]\w*\s*=|enum\s+[A-Z]\w*)\b|:\s*(?:string|number|boolean|unknown|never|void|Record<|Promise<)/.test(
                sample,
            )
        ) {
            return 'ts';
        }
        return 'js';
    }

    // 8. Shell / Bash commands
    if (
        /(?:^|\n)\s*(?:\$\s+)?(?:export\s+[A-Z_][A-Z0-9_]*=|echo\s+|npm\s+(?:install|run|test)|pnpm\s+|yarn\s+|npx\s+|git\s+|docker\s+|kubectl\s+|curl\s+|brew\s+|apt(?:-get)?\s+|chmod\s+)/.test(
            sample,
        ) &&
        (/(?:&&|\|\||\\$|\$[A-Z_{]|--[a-z])/m.test(sample) || sample.split('\n').length >= 2)
    ) {
        return 'bash';
    }

    return '';
}

export function tokenizeCode(code: string, language?: string): CodeToken[] {
    if (!code) return [];
    const rawLang = (language || '').trim().toLowerCase();
    if (PLAIN_TEXT_LANGS.has(rawLang) || code.length > MAX_HIGHLIGHT_LENGTH) {
        return [{ kind: 'plain', text: code }];
    }
    const normalizedLang = rawLang || detectCodeLanguage(code);
    return tokenizeRange(code, normalizedLang);
}
