import { splitInlineCodeSpans } from './codeFenceAndBreak';

const SUPERSCRIPTS: Record<string, string> = {
    '0': '⁰',
    '1': '¹',
    '2': '²',
    '3': '³',
    '4': '⁴',
    '5': '⁵',
    '6': '⁶',
    '7': '⁷',
    '8': '⁸',
    '9': '⁹',
    '+': '⁺',
    '-': '⁻',
    '=': '⁼',
    '(': '⁽',
    ')': '⁾',
    'n': 'ⁿ',
    'i': 'ⁱ',
};

const SUBSCRIPTS: Record<string, string> = {
    '0': '₀',
    '1': '₁',
    '2': '₂',
    '3': '₃',
    '4': '₄',
    '5': '₅',
    '6': '₆',
    '7': '₇',
    '8': '₈',
    '9': '₉',
    '+': '₊',
    '-': '₋',
    '=': '₌',
    '(': '₍',
    ')': '₎',
    'a': 'ₐ',
    'e': 'ₑ',
    'i': 'ᵢ',
    'j': 'ⱼ',
    'k': 'ₖ',
    'n': 'ₙ',
    'o': 'ₒ',
    'r': 'ᵣ',
    's': 'ₛ',
    't': 'ₜ',
    'x': 'ₓ',
};

const toMappedScript = (raw: string, map: Record<string, string>, fallbackPrefix: string): string => {
    const chars = [...raw];
    if (chars.length > 0 && chars.every((ch) => map[ch] !== undefined)) {
        return chars.map((ch) => map[ch]).join('');
    }
    return `${fallbackPrefix}${raw}`;
};

/** Reads one balanced `{...}` group starting at `openBraceIndex`, returning inner content and end index. */
function readBalancedBraces(text: string, openBraceIndex: number): { content: string; endIndex: number } | null {
    if (text[openBraceIndex] !== '{') return null;
    let depth = 0;
    let i = openBraceIndex;
    while (i < text.length) {
        const ch = text[i];
        if (ch === '\\' && i + 1 < text.length) {
            i += 2;
            continue;
        }
        if (ch === '{') {
            depth += 1;
        } else if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
                return {
                    content: text.slice(openBraceIndex + 1, i),
                    endIndex: i,
                };
            }
        }
        i += 1;
    }
    return null;
}

/** Replaces two-argument commands like `\frac{...}{...}` and `\binom{...}{...}` supporting arbitrary nested braces. */
function replaceTwoArgCommand(
    text: string,
    command: string,
    formatter: (arg1: string, arg2: string) => string,
): string {
    let out = '';
    let cursor = 0;
    while (cursor < text.length) {
        const idx = text.indexOf(command, cursor);
        if (idx === -1) {
            out += text.slice(cursor);
            break;
        }
        const afterCmd = idx + command.length;
        // Skip partial identifier matches like `\fracFoo`
        if (afterCmd < text.length && /[a-zA-Z]/.test(text[afterCmd])) {
            out += text.slice(cursor, afterCmd);
            cursor = afterCmd;
            continue;
        }
        let p = afterCmd;
        while (p < text.length && /\s/.test(text[p])) p += 1;
        const first = readBalancedBraces(text, p);
        if (!first) {
            out += text.slice(cursor, afterCmd);
            cursor = afterCmd;
            continue;
        }
        let q = first.endIndex + 1;
        while (q < text.length && /\s/.test(text[q])) q += 1;
        const second = readBalancedBraces(text, q);
        if (!second) {
            out += text.slice(cursor, afterCmd);
            cursor = afterCmd;
            continue;
        }
        out += text.slice(cursor, idx);
        const rec1 = replaceTwoArgCommand(first.content, command, formatter);
        const rec2 = replaceTwoArgCommand(second.content, command, formatter);
        out += formatter(rec1, rec2);
        cursor = second.endIndex + 1;
    }
    return out;
}

/** Replaces one-argument commands like `\sqrt{...}`, supporting nested braces and optional `[n]` on `\sqrt[n]{...}`. */
function replaceSqrtCommand(text: string): string {
    let out = '';
    let cursor = 0;
    while (cursor < text.length) {
        const idx = text.indexOf('\\sqrt', cursor);
        if (idx === -1) {
            out += text.slice(cursor);
            break;
        }
        const afterCmd = idx + 5;
        if (afterCmd < text.length && /[a-zA-Z]/.test(text[afterCmd])) {
            out += text.slice(cursor, afterCmd);
            cursor = afterCmd;
            continue;
        }
        out += text.slice(cursor, idx);
        let p = afterCmd;
        let rootPrefix = '';
        if (text[p] === '[') {
            const closeBracket = text.indexOf(']', p + 1);
            if (closeBracket !== -1 && closeBracket - p <= 12) {
                const rawRoot = text.slice(p + 1, closeBracket).trim();
                rootPrefix = toMappedScript(rawRoot, SUPERSCRIPTS, '');
                p = closeBracket + 1;
            }
        }
        while (p < text.length && /\s/.test(text[p])) p += 1;
        const group = readBalancedBraces(text, p);
        if (!group) {
            out += `${rootPrefix}√`;
            cursor = p;
            continue;
        }
        const inner = replaceSqrtCommand(group.content).trim();
        out += `${rootPrefix}√(${inner})`;
        cursor = group.endIndex + 1;
    }
    return out;
}

function applyAccent(inner: string, combiningChar: string, fallbackName: string): string {
    const clean = inner.trim();
    if ([...clean].length === 1) {
        return `${clean}${combiningChar}`;
    }
    return `${fallbackName}(${clean})`;
}

export const formatMathText = (content: string): string => {
    const withFracs = replaceTwoArgCommand(content, '\\frac', (num, den) => {
        const n = num.trim();
        const d = den.trim();
        const wrapN = /[\s+\-/]/.test(n) ? `(${n})` : n;
        const wrapD = /[\s+\-/]/.test(d) ? `(${d})` : d;
        return `${wrapN}/${wrapD}`;
    });
    const withBinom = replaceTwoArgCommand(withFracs, '\\binom', (n, k) => `C(${n.trim()}, ${k.trim()})`);
    const withSqrt = replaceSqrtCommand(withBinom);

    return withSqrt
        .replace(/\\(?:text|mathrm|operatorname)\{([^{}]*)\}/g, '$1')
        .replace(/\\hat\{([^{}]+)\}/g, (_, inner: string) => applyAccent(inner, '\u0302', 'hat'))
        .replace(/\\hat\s+([A-Za-z])/g, (_, ch: string) => `${ch}\u0302`)
        .replace(/\\bar\{([^{}]+)\}/g, (_, inner: string) => applyAccent(inner, '\u0304', 'bar'))
        .replace(/\\bar\s+([A-Za-z])/g, (_, ch: string) => `${ch}\u0304`)
        .replace(/\\vec\{([^{}]+)\}/g, (_, inner: string) => applyAccent(inner, '\u20D7', 'vec'))
        .replace(/\\vec\s+([A-Za-z])/g, (_, ch: string) => `${ch}\u20D7`)
        .replace(/\^\{\s*\\circ\s*\}/g, '°')
        .replace(/\^\s*\\circ/g, '°')
        .replace(/\\circ\b/g, '°')
        .replace(/\\deg(?:ree)?\b/g, '°')
        .replace(/\\%/g, '%')
        .replace(/\\\$/g, '$')
        .replace(/\\(?:ldots|cdots|dots)\b/g, '…')
        .replace(/\\[,;:!]/g, ' ')
        .replace(/\\leftrightarrow/g, '↔')
        .replace(/\\rightarrow|\\to\b/g, '→')
        .replace(/\\leftarrow/g, '←')
        .replace(/\\Leftrightarrow|\\iff\b/g, '⇔')
        .replace(/\\Rightarrow/g, '⇒')
        .replace(/\\Leftarrow/g, '⇐')
        .replace(/\\le(q)?\b/g, '≤')
        .replace(/\\ge(q)?\b/g, '≥')
        .replace(/\\ne(q)?\b/g, '≠')
        .replace(/\\approx/g, '≈')
        .replace(/\\simeq\b/g, '≃')
        .replace(/\\cong\b/g, '≅')
        .replace(/\\sim\b/g, '∼')
        .replace(/\\equiv/g, '≡')
        .replace(/\\propto/g, '∝')
        .replace(/\\times/g, '×')
        .replace(/\\div/g, '÷')
        .replace(/\\cdot/g, '·')
        .replace(/\\pm/g, '±')
        .replace(/\\mp\b/g, '∓')
        .replace(/\\infty/g, '∞')
        .replace(/\\sum\b/g, '∑')
        .replace(/\\prod\b/g, '∏')
        .replace(/\\int\b/g, '∫')
        .replace(/\\partial\b/g, '∂')
        .replace(/\\nabla\b/g, '∇')
        .replace(/\\notin\b/g, '∉')
        .replace(/\\in\b/g, '∈')
        .replace(/\\subseteq\b/g, '⊆')
        .replace(/\\subset\b/g, '⊂')
        .replace(/\\cup\b/g, '∪')
        .replace(/\\cap\b/g, '∩')
        .replace(/\\(?:emptyset|varnothing)\b/g, '∅')
        .replace(/\\forall\b/g, '∀')
        .replace(/\\exists\b/g, '∃')
        .replace(/\\therefore\b/g, '∴')
        .replace(/\\because\b/g, '∵')
        .replace(/\\angle\b/g, '∠')
        .replace(/\\triangle\b/g, '△')
        .replace(/\\perp\b/g, '⊥')
        .replace(/\\parallel\b/g, '∥')
        .replace(/\\alpha\b/g, 'α')
        .replace(/\\beta\b/g, 'β')
        .replace(/\\gamma\b/g, 'γ')
        .replace(/\\delta\b/g, 'δ')
        .replace(/\\varepsilon\b|\\epsilon\b/g, 'ε')
        .replace(/\\zeta\b/g, 'ζ')
        .replace(/\\eta\b/g, 'η')
        .replace(/\\theta\b/g, 'θ')
        .replace(/\\kappa\b/g, 'κ')
        .replace(/\\lambda\b/g, 'λ')
        .replace(/\\mu\b/g, 'μ')
        .replace(/\\nu\b/g, 'ν')
        .replace(/\\xi\b/g, 'ξ')
        .replace(/\\pi\b/g, 'π')
        .replace(/\\rho\b/g, 'ρ')
        .replace(/\\sigma\b/g, 'σ')
        .replace(/\\tau\b/g, 'τ')
        .replace(/\\varphi\b|\\phi\b/g, 'φ')
        .replace(/\\chi\b/g, 'χ')
        .replace(/\\psi\b/g, 'ψ')
        .replace(/\\omega\b/g, 'ω')
        .replace(/\\Gamma\b/g, 'Γ')
        .replace(/\\Delta\b/g, 'Δ')
        .replace(/\\Theta\b/g, 'Θ')
        .replace(/\\Lambda\b/g, 'Λ')
        .replace(/\\Pi\b/g, 'Π')
        .replace(/\\Sigma\b/g, 'Σ')
        .replace(/\\Upsilon\b/g, 'Υ')
        .replace(/\\Phi\b/g, 'Φ')
        .replace(/\\Psi\b/g, 'Ψ')
        .replace(/\\Omega\b/g, 'Ω')
        .replace(/\\(log|ln|max|min|sin|cos|tan)\b/g, '$1')
        .replace(/\^\{([^{}]+)\}/g, (_, inner: string) => toMappedScript(inner.trim(), SUPERSCRIPTS, '^'))
        .replace(/\^([0-9ni+-])/g, (_, ch: string) => SUPERSCRIPTS[ch] ?? `^${ch}`)
        .replace(/_\{([^{}]+)\}/g, (_, inner: string) => toMappedScript(inner.trim(), SUBSCRIPTS, '_'))
        .replace(/_([0-9aeijknoqrstx+-])/g, (_, ch: string) => SUBSCRIPTS[ch] ?? `_${ch}`)
        .replace(/ {2,}/g, ' ')
        .trim();
};

export const isValidInlineDollarMath = (inner: string): boolean => {
    if (!inner || /^\s|\s$/.test(inner) || inner.includes('\n')) {
        return false;
    }
    if (/^\d[\d,.\s]*(?:k|m|b)?(?:\s+[a-z]+.*)?$/i.test(inner) && !/[=+\-*/^_{}\\]/.test(inner)) {
        return false;
    }
    return true;
};

function sanitizeProseSegment(segment: string, maxSourceIndex?: number): string {
    // Unwrap unit/scalar LaTeX wrappers like "$21.5 \text{ °C}$", "23^\circ\text{C}", or "size $0$".
    let out = segment
        .replace(/\$(-?\d+(?:[.,]\d+)?)\s*(?:\\circ|\^\{\s*\\circ\s*\}|\^\s*\\circ)\s*(?:\\text\{([^{}]*)\}|([CFK]))?\$/g, (_, n: string, t?: string, u?: string) => `${n}°${(t || u || '').replace(/°/g, '').trim()}`)
        .replace(/\$(-?\d+(?:[.,]\d+)?)\s*\\text\{([^{}]*)\}\$/g, (_, n: string, unit: string) => `${n} ${unit.trim()}`.replace(/\s+°/, '°'))
        .replace(/\$(-?\d+(?:[.,]\d+)?)\s*\\%\$/g, '$1%')
        .replace(/(?<!\d)\$(\d+(?:\.\d+)?)\$(?!\w)/g, '$1')
        .replace(/(-?\d+(?:[.,]\d+)?)\s*(?:\^\{\s*\\circ\s*\}|\^\s*\\circ|\\circ)\s*(?:\\text\{([^{}]*)\}|([CFK]))/g, (_, n: string, t?: string, u?: string) => `${n}°${(t || u || '').replace(/°/g, '').trim()}`)
        .replace(/(-?\d+(?:[.,]\d+)?)\s*\\text\{\s*([^{}]*°[^{}]*)\}/g, '$1$2')
        .replace(/\\text\{\s*([^}]*°[^}]*)\}/g, '$1')
        .replace(/\\(?:ldots|cdots|dots)\b/g, '…')
        .replace(/(\d)\s*\\%/g, '$1%');

    // Repair unpaired bold-colon markers on list/paragraph labels (e.g. "- Rain:** text").
    out = out
        .split('\n')
        .map((line) => {
            const pairCount = (line.match(/\*\*/g) ?? []).length;
            if (pairCount % 2 !== 1) return line;
            if (/^(\s*(?:[-*+]|\d+\.)\s+)([^*\n]{2,60}:\*\*)/.test(line)) {
                return line.replace(/^(\s*(?:[-*+]|\d+\.)\s+)([^*\n]{2,60}:\*\*)/, '$1**$2');
            }
            if (/^(\s*)([^*\n\s][^*\n]{1,50}:\*\*)/.test(line)) {
                return line.replace(/^(\s*)([^*\n\s][^*\n]{1,50}:\*\*)/, '$1**$2');
            }
            return line;
        })
        .join('\n');

    if (typeof maxSourceIndex === 'number' && maxSourceIndex >= 0) {
        out = out
            .replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (_full, group: string) => {
                const kept = group
                    .split(',')
                    .map((n) => parseInt(n.trim(), 10))
                    .filter((n) => Number.isInteger(n) && n >= 1 && n <= maxSourceIndex);
                return kept.length ? `[${kept.join(', ')}]` : '';
            })
            .replace(/[ \t]+\[/g, ' [')
            .replace(/[ \t]+([.,;:])/g, '$1')
            .replace(/[ \t]{2,}/g, ' ');
    }
    return out;
}

/**
 * Normalizes unit LaTeX wrappers, broken bold-colon labels, and out-of-range inline citations
 * without disturbing fenced code blocks or display math blocks.
 */
export function sanitizeResponseOutput(raw: string, maxSourceIndex?: number): string {
    if (!raw) return raw;
    const parts = raw.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])/g);
    return parts
        .map((part, idx) => {
            if (idx % 2 === 1) return part;
            return splitInlineCodeSpans(part)
                .map((seg) => (seg.type === 'code' ? seg.raw : sanitizeProseSegment(seg.text, maxSourceIndex)))
                .join('');
        })
        .join('')
        .trim();
}
