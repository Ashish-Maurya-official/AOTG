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
        .replace(/\\deg(ree)?\b/g, '°')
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
        .replace(/_([0-9aeijknoqrstx+-])/g, (_, ch: string) => SUBSCRIPTS[ch] ?? `_${ch}`);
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
