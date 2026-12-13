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

export const formatMathText = (content: string): string => {
    return content
        .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, num: string, den: string) => {
            const n = num.trim();
            const d = den.trim();
            const wrapN = /[\s+-]/.test(n) ? `(${n})` : n;
            const wrapD = /[\s+-]/.test(d) ? `(${d})` : d;
            return `${wrapN}/${wrapD}`;
        })
        .replace(/\\(?:text|mathrm|operatorname)\{([^{}]*)\}/g, '$1')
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
        .replace(/\\equiv/g, '≡')
        .replace(/\\propto/g, '∝')
        .replace(/\\times/g, '×')
        .replace(/\\div/g, '÷')
        .replace(/\\cdot/g, '·')
        .replace(/\\pm/g, '±')
        .replace(/\\infty/g, '∞')
        .replace(/\\sqrt(?:\{([^{}]+)\})?/g, (_, inner?: string) => (inner ? `√(${inner})` : '√'))
        .replace(/\\sum\b/g, '∑')
        .replace(/\\prod\b/g, '∏')
        .replace(/\\int\b/g, '∫')
        .replace(/\\partial\b/g, '∂')
        .replace(/\\nabla\b/g, '∇')
        .replace(/\\notin\b/g, '∉')
        .replace(/\\in\b/g, '∈')
        .replace(/\\subseteq\b/g, '⊆')
        .replace(/\\subset\b/g, '⊂')
        .replace(/\\forall\b/g, '∀')
        .replace(/\\exists\b/g, '∃')
        .replace(/\\alpha\b/g, 'α')
        .replace(/\\beta\b/g, 'β')
        .replace(/\\gamma\b/g, 'γ')
        .replace(/\\delta\b/g, 'δ')
        .replace(/\\varepsilon\b|\\epsilon\b/g, 'ε')
        .replace(/\\theta\b/g, 'θ')
        .replace(/\\lambda\b/g, 'λ')
        .replace(/\\mu\b/g, 'μ')
        .replace(/\\pi\b/g, 'π')
        .replace(/\\rho\b/g, 'ρ')
        .replace(/\\sigma\b/g, 'σ')
        .replace(/\\tau\b/g, 'τ')
        .replace(/\\varphi\b|\\phi\b/g, 'φ')
        .replace(/\\omega\b/g, 'ω')
        .replace(/\\Delta\b/g, 'Δ')
        .replace(/\\Sigma\b/g, 'Σ')
        .replace(/\\Omega\b/g, 'Ω')
        .replace(/\\Pi\b/g, 'Π')
        .replace(/\\Theta\b/g, 'Θ')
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
        .map((part, idx) => (idx % 2 === 1 ? part : sanitizeProseSegment(part, maxSourceIndex)))
        .join('')
        .trim();
}
