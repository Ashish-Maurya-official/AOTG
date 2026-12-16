import { parseMessage } from '../MessageParser';
import { formatMathText, isValidInlineDollarMath, sanitizeResponseOutput } from '../mathText';
import {
    markdownToPlainText,
    normalizeBreakTagsOutsideCode,
    splitInlineCodeSpans,
    splitTableRow,
} from '../codeFenceAndBreak';

describe('parseMessage', () => {
    test('returns empty array for empty or whitespace-only text', () => {
        expect(parseMessage('')).toEqual([]);
        expect(parseMessage('   \n  \n ')).toEqual([]);
    });

    test('parses reasoning blocks (<think>, <thinking>, <reasoning>) including streaming unclosed tags', () => {
        const closed = parseMessage('<thinking>\nstep 1\n```ts\nconst x = 1;\n```\n</thinking>\n\nFinal answer.');
        expect(closed).toHaveLength(2);
        expect(closed[0]).toMatchObject({
            type: 'think',
            content: 'step 1\n```ts\nconst x = 1;\n```',
        });
        expect(closed[1]).toMatchObject({
            type: 'text',
            content: 'Final answer.',
        });

        const streaming = parseMessage('<reasoning>Working through bounds');
        expect(streaming).toHaveLength(1);
        expect(streaming[0]).toMatchObject({
            type: 'think',
            content: 'Working through bounds',
        });
    });

    test('does not split literal <think> tags inside fenced code blocks', () => {
        const md = '```xml\n<think>literal example</think>\n```';
        const blocks = parseMessage(md);
        expect(blocks).toHaveLength(1);
        expect(blocks[0]).toMatchObject({
            type: 'code',
            language: 'xml',
            content: '<think>literal example</think>',
        });
    });

    test('routes fenced backtick and tilde blocks accurately', () => {
        const input = [
            '```ts router.ts',
            'export const cap = 2048;',
            '```',
            '',
            '~~~bash',
            'npm run test',
            '~~~',
            '',
            '```json',
            '{"ok": true, "count": 2}',
            '```',
            '',
            '```json',
            '{"partial": ',
            '```',
        ].join('\n');

        const blocks = parseMessage(input);
        expect(blocks.map((b) => b.type)).toEqual(['code', 'terminal', 'json', 'code']);
        expect(blocks[0]).toMatchObject({ language: 'ts', alt: 'router.ts' });
        expect(blocks[1]).toMatchObject({ type: 'terminal', language: 'bash' });
        expect(blocks[2]).toMatchObject({ type: 'json' });
        expect(blocks[3]).toMatchObject({ type: 'code', language: 'json' });
    });

    test('detects diff, csv/tsv, and mermaid fences cleanly', () => {
        const input = [
            '```diff router.ts',
            '--- a/router.ts',
            '+++ b/router.ts',
            '@@ -1 +1 @@',
            '-const cap = 1024;',
            '+const cap = Math.min(ctx, 2048);',
            '```',
            '',
            '```',
            '--- a/app.ts',
            '+++ b/app.ts',
            '@@ -10,2 +10,2 @@',
            '-old()',
            '+new()',
            '```',
            '',
            '```csv',
            'State,Trigger,Result',
            'Idle,Ctrl+M,Opens palette',
            '```',
            '',
            '```mermaid',
            'flowchart LR',
            '  Input --> Router --> NPU',
            '```',
        ].join('\n');

        const blocks = parseMessage(input);
        expect(blocks.map((b) => b.type)).toEqual(['diff', 'diff', 'csv', 'mermaid']);
        expect(blocks[0].alt).toBe('router.ts');
        expect(blocks[1].alt).toBe('app.ts');
        expect(blocks[2].language).toBe('csv');
    });

    test('detects display math blocks ($$...$$ and \\[...\\]) single and multiline', () => {
        const input = [
            '$$ E = mc^2 $$',
            '',
            '$$',
            'T(n) = a \\cdot n \\log n + \\beta',
            '$$',
            '',
            '\\[',
            'x = \\frac{-b}{2a}',
            '\\]',
        ].join('\n');

        const blocks = parseMessage(input);
        expect(blocks).toHaveLength(3);
        expect(blocks.every((b) => b.type === 'math')).toBe(true);
        expect(blocks[0].content).toBe('E = mc^2');
        expect(blocks[1].content).toContain('\\beta');
        expect(blocks[2].content).toBe('x = \\frac{-b}{2a}');
    });

    test('detects markdown tables with optional outer pipes and alignment markers', () => {
        const input = [
            'Metric | Score | Trend',
            ':--- | :---: | ---:',
            'Latency | 12 ms | -18%',
            'VRAM | 2.1 GB | Optimal',
        ].join('\n');

        const blocks = parseMessage(input);
        expect(blocks).toHaveLength(1);
        expect(blocks[0].type).toBe('table');
        expect(blocks[0].content).toContain(':---:');
    });

    test('distinguishes callouts from standard blockquotes', () => {
        const input = [
            '> [!WARNING]',
            '> Exceeding 2048 contextCap on 8 GB devices may trigger thermal throttling.',
            '',
            '> **Tip:** Reuse quantized cache buffers across turns.',
            '',
            '> Verified against roadmap section 4.2.',
        ].join('\n');

        const blocks = parseMessage(input);
        expect(blocks).toHaveLength(3);
        expect(blocks[0]).toMatchObject({
            type: 'callout',
            calloutKind: 'warning',
            content: 'Exceeding 2048 contextCap on 8 GB devices may trigger thermal throttling.',
        });
        expect(blocks[1]).toMatchObject({
            type: 'callout',
            calloutKind: 'tip',
            content: 'Reuse quantized cache buffers across turns.',
        });
        expect(blocks[2]).toMatchObject({
            type: 'blockquote',
            content: 'Verified against roadmap section 4.2.',
        });
    });

    test('groups task lists and nested bullet/ordered lists properly', () => {
        const input = [
            '- [x] Audit buffer bounds',
            '- [ ] Profile thermal headroom',
            '',
            '- Parent item',
            '  * Child item',
            '  continued detail line',
            '1. Step one',
            '2. Step two',
        ].join('\n');

        const blocks = parseMessage(input);
        expect(blocks.map((b) => b.type)).toEqual(['taskList', 'list']);
        expect(blocks[0].content).toContain('[x] Audit buffer bounds');
        expect(blocks[1].content).toContain('Child item');
    });

    test('detects standalone markdown images and direct asset/data image URLs', () => {
        const input = [
            '![Mountain vista](https://example.com/photo.jpg "Lake reflection")',
            '',
            'https://cdn.example.com/chart.webp?w=800',
            '',
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
        ].join('\n');

        const blocks = parseMessage(input);
        expect(blocks).toHaveLength(3);
        expect(blocks.every((b) => b.type === 'image')).toBe(true);
        expect(blocks[0]).toMatchObject({
            content: 'https://example.com/photo.jpg',
            alt: 'Mountain vista',
        });
        expect(blocks[1].content).toBe('https://cdn.example.com/chart.webp?w=800');
    });

    test('parses <details> blocks including nested markdown content and summary', () => {
        const input = [
            '<details>',
            '<summary>Detailed Breakdown</summary>',
            '',
            '- Focus preservation enabled',
            '',
            '> Verified against spec.',
            '</details>',
        ].join('\n');

        const blocks = parseMessage(input);
        expect(blocks).toHaveLength(1);
        expect(blocks[0]).toMatchObject({
            type: 'details',
            alt: 'Detailed Breakdown',
        });
        expect(blocks[0].content).toContain('- Focus preservation enabled');
        expect(blocks[0].content).toContain('> Verified against spec.');
    });

    test('detects standalone JSON objects while ignoring empty containers', () => {
        expect(parseMessage('{"status": "ok"}')[0].type).toBe('json');
        expect(parseMessage('{}')[0].type).toBe('text');
        expect(parseMessage('[]')[0].type).toBe('text');
    });

    test('handles CRLF line endings and horizontal rules cleanly', () => {
        const input = 'Section 1\r\n\r\n---\r\n\r\nSection 2';
        const blocks = parseMessage(input);
        expect(blocks.map((b) => b.type)).toEqual(['text', 'horizontalRule', 'text']);
    });

    test('distinguishes inline formulas from currency and formats math symbols cleanly', () => {
        expect(isValidInlineDollarMath('E = mc^2')).toBe(true);
        expect(isValidInlineDollarMath('\\alpha + \\beta')).toBe(true);
        expect(isValidInlineDollarMath('10 to 20')).toBe(false);
        expect(isValidInlineDollarMath('1,200.50')).toBe(false);
        expect(isValidInlineDollarMath(' spaced ')).toBe(false);

        expect(formatMathText('E = mc^2 + \\frac{1}{2}')).toBe('E = mc² + 1/2');
        expect(formatMathText('\\alpha \\cdot \\beta \\le \\Omega')).toBe('α · β ≤ Ω');
    });

    test('parses <thought> and <|channel>thought variants while ignoring tags inside inline/fenced code', () => {
        const thoughtBlocks = parseMessage('<thought>\nVerify inputs\n</thought>\n\nReady.');
        expect(thoughtBlocks.map((b) => b.type)).toEqual(['think', 'text']);
        expect(thoughtBlocks[0].content).toBe('Verify inputs');

        const channelBlocks = parseMessage('<|channel>thought\nChecking state<channel|>Final answer.');
        expect(channelBlocks.map((b) => b.type)).toEqual(['think', 'text']);
        expect(channelBlocks[0].content).toBe('Checking state');
        expect(channelBlocks[1].content).toBe('Final answer.');

        const altChannelBlocks = parseMessage('<|channel|>thought\nStep A<|end|>Output');
        expect(altChannelBlocks.map((b) => b.type)).toEqual(['think', 'text']);
        expect(altChannelBlocks[1].content).toBe('Output');

        const inlineCodeText = 'Explain `<think>demo</think>`, `<thought>x</thought>`, and `<|channel>thought`.';
        const literalBlocks = parseMessage(inlineCodeText);
        expect(literalBlocks).toHaveLength(1);
        expect(literalBlocks[0]).toMatchObject({ type: 'text', content: inlineCodeText });
    });

    test('implements CommonMark fence boundaries and PocketPal inline code span parity', () => {
        // PocketPal regression: ```foo``` bar on a single line is inline code, not an opener fence
        const inlineFenceBlocks = parseMessage('Inline ```foo``` bar prose');
        expect(inlineFenceBlocks).toHaveLength(1);
        expect(inlineFenceBlocks[0].type).toBe('text');

        // Quoted fence inside blockquote
        const quotedFence = parseMessage('> ```ts\n> const quoted = true;\n> ```');
        expect(quotedFence).toHaveLength(1);
        expect(quotedFence[0]).toMatchObject({
            type: 'code',
            language: 'ts',
            content: 'const quoted = true;',
        });

        // Shell/diff aliases + untagged diff/html fences
        const aliasBlocks = parseMessage(
            '```powershell\nGet-Process\n```\n\n```patch\n-old\n+new\n```\n\n```\ndiff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n-a\n+b\n```',
        );
        expect(aliasBlocks.map((b) => b.type)).toEqual(['terminal', 'diff', 'diff']);

        const htmlDoc = '<!DOCTYPE html>\n<html><body><h1>Hello</h1></body></html>';
        const htmlBlocks = parseMessage(htmlDoc);
        expect(htmlBlocks).toHaveLength(1);
        expect(htmlBlocks[0]).toMatchObject({ type: 'code', language: 'html', content: htmlDoc });
    });

    test('distinguishes [1] citations from multi-line JSON objects and arrays', () => {
        expect(parseMessage('[1]')[0].type).toBe('text');
        expect(parseMessage('[1, 2]')[0].type).toBe('text');

        const multiLineJson = 'Here is the config:\n{\n  "model": "qwen",\n  "ctx": 4096\n}\nDone.';
        const blocks = parseMessage(multiLineJson);
        expect(blocks.map((b) => b.type)).toEqual(['text', 'json', 'text']);
        expect(blocks[1].content).toContain('"ctx": 4096');
    });

    test('parses Setext headings without breaking horizontal rules and handles escaped table pipes', () => {
        const setext = parseMessage('Primary Title\n===\n\nSubtitle Here\n---\n\nParagraph\n\n---');
        expect(setext.map((b) => b.type)).toEqual(['text', 'horizontalRule']);
        expect(setext[0].content).toContain('# Primary Title');
        expect(setext[0].content).toContain('## Subtitle Here');
        expect(setext[0].content).toContain('Paragraph');

        const pipedTable = '| Expr | Meaning |\n| --- | --- |\n| a \\| b | `x | y` |';
        const tblBlocks = parseMessage(pipedTable);
        expect(tblBlocks).toHaveLength(1);
        expect(tblBlocks[0].type).toBe('table');
        expect(splitTableRow('| a \\| b | `x | y` |')).toEqual(['a | b', '`x | y`']);
    });

    test('supports LaTeX math environments, nested fractions, expanded symbols, and code-safe sanitization', () => {
        const mathBlocks = parseMessage('\\begin{align*}\ny &= x^2\n\\end{align*}');
        expect(mathBlocks).toHaveLength(1);
        expect(mathBlocks[0].type).toBe('math');

        expect(formatMathText('\\frac{\\sqrt{x^{2}}}{2} + \\binom{5}{2}')).toBe('√(x²)/2 + C(5, 2)');
        expect(formatMathText('\\Gamma \\cap \\Lambda \\therefore \\hat{x} \\mp \\emptyset')).toBe('Γ ∩ Λ ∴ x\u0302 ∓ ∅');

        const preserved = sanitizeResponseOutput('See ``keep [99] and size $0$`` and real [1] vs $0$.', 1);
        expect(preserved).toContain('``keep [99] and size $0$``');
        expect(preserved).toContain('and real [1] vs 0.');
    });

    test('normalizes <br> outside N-backtick code and flattens 100 KB markdown in linear time', () => {
        expect(normalizeBreakTagsOutsideCode('Line1<br>Line2 and `<br>` and ``<br/>``', '\n')).toBe(
            'Line1\nLine2 and `<br>` and ``<br/>``',
        );
        expect(splitInlineCodeSpans('before ``a `b` c`` after')).toEqual([
            { type: 'text', text: 'before ', raw: 'before ' },
            { type: 'code', text: 'a `b` c', raw: '``a `b` c``' },
            { type: 'text', text: ' after', raw: ' after' },
        ]);

        const chunk = '# Header\n**Bold** item with [Link](https://example.com) and `code` <br> next.\n';
        const huge = chunk.repeat(Math.ceil((100 * 1024) / chunk.length));
        const t0 = Date.now();
        const plain = markdownToPlainText(huge);
        const elapsedMs = Date.now() - t0;
        expect(plain).toContain('Bold item with Link and code');
        expect(plain).not.toContain('**');
        expect(elapsedMs).toBeLessThan(1000);
    });
});
