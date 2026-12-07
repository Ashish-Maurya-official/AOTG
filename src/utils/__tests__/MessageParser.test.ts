import { parseMessage } from '../MessageParser';
import { formatMathText, isValidInlineDollarMath } from '../mathText';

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
});
