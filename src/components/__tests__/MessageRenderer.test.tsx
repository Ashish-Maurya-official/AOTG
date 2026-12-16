import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Image, StyleSheet, Text, View } from 'react-native';
import MessageRenderer from '../MessageBlocks/MessageRenderer';
import ChatAttachmentCard from '../ChatAttachmentCard';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@react-native-clipboard/clipboard', () => ({
    setString: jest.fn(),
}));

jest.mock('react-native-svg', () => {
    const ReactLib = require('react');
    const mockEl = (name: string) => (props: Record<string, unknown>) =>
        ReactLib.createElement(name, props, props.children);
    return {
        __esModule: true,
        default: mockEl('Svg'),
        Path: mockEl('Path'),
        Circle: mockEl('Circle'),
        Rect: mockEl('Rect'),
        Polygon: mockEl('Polygon'),
    };
});

jest.mock('react-native-reanimated', () => {
    const ReactLib = require('react');
    const { View: MockView } = require('react-native');
    return {
        __esModule: true,
        default: {
            View: (props: Record<string, unknown>) =>
                ReactLib.createElement(MockView, props, props.children),
        },
        Easing: {
            bezier: () => () => 0,
            ease: () => 0,
        },
        cancelAnimation: jest.fn(),
        useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
        useSharedValue: (init: number) => ({ value: init }),
        withTiming: (toValue: number) => toValue,
    };
});

const mockUseTheme = jest.fn(() => ({
    mode: 'dark',
    colors: {
        primary: '#10A37F',
        background: '#16171B',
        card: '#22242B',
        text: '#FFFFFF',
        secondaryText: '#9A9CA5',
        border: '#2C2E36',
        error: '#FF453A',
        success: '#30D158',
    },
}));
jest.mock('../../theme/ThemeProvider', () => ({
    useTheme: () => mockUseTheme(),
}));

const DARK_THEME = {
    mode: 'dark',
    colors: {
        primary: '#10A37F',
        background: '#16171B',
        card: '#22242B',
        text: '#FFFFFF',
        secondaryText: '#9A9CA5',
        border: '#2C2E36',
        error: '#FF453A',
        success: '#30D158',
    },
};

const LIGHT_THEME = {
    mode: 'light',
    colors: {
        primary: '#10A37F',
        background: '#F8F9FA',
        card: '#E9EBEF',
        text: '#111827',
        secondaryText: '#6B7280',
        border: '#E2E4E9',
        error: '#FF3B30',
        success: '#34C759',
    },
};

function collectAllText(node: TestRenderer.ReactTestRenderer): string {
    return node.root
        .findAllByType(Text)
        .map((t) => {
            const ch = t.props.children;
            if (Array.isArray(ch)) return ch.join('');
            return String(ch ?? '');
        })
        .join(' ');
}

describe('MessageRenderer & ChatAttachmentCard', () => {
    beforeEach(() => {
        mockUseTheme.mockReturnValue(DARK_THEME);
    });

    test('renders all rich output formats including math, callouts, diff, csv, mermaid, checklist, and details', () => {
        const markdown = [
            '<think>Internal reasoning</think>',
            '',
            '# Runtime Audit',
            '',
            'Press <kbd>Ctrl+M</kbd> and keep budget $10 to $20 or compute $E = mc^2$.',
            '',
            '- [x] Audit buffer bounds',
            '- [ ] Profile thermal headroom',
            '',
            '$$',
            'T(n) = a \\cdot n \\log n + \\beta',
            '$$',
            '',
            '| Metric | Value |',
            '| :--- | ---: |',
            '| Latency | 12 ms |',
            '',
            '> [!WARNING]',
            '> Exceeding 2048 contextCap may throttle.',
            '',
            '```diff router.ts',
            '-const cap = 1024;',
            '+const cap = 2048;',
            '```',
            '',
            '```csv',
            'State,Result',
            'Idle,Opens palette',
            '```',
            '',
            '```mermaid',
            'flowchart LR',
            '  Input --> Router --> NPU',
            '```',
            '',
            '<details>',
            '<summary>Detailed Breakdown</summary>',
            '',
            '> Spec verified.',
            '</details>',
        ].join('\n');

        const getSizeSpy = jest
            .spyOn(Image, 'getSize')
            .mockImplementation((_uri, success) => {
                success?.(800, 600);
            });

        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<MessageRenderer content={markdown} showThinking />);
        });

        const text = collectAllText(renderer);
        expect(text).toContain('Thought process');
        expect(text).toContain('Runtime Audit');
        expect(text).toContain('Ctrl+M');
        expect(text).toContain('E = mc²');
        expect(text).toContain('Audit buffer bounds');
        expect(text).toContain('MATH');
        expect(text).toContain('Table · 1 row');
        expect(text).toContain('WARNING');
        expect(text).toContain('diff · router.ts');
        expect(text).toContain('CSV · 1 row');
        expect(text).toContain('FLOW');
        expect(text).toContain('Router');
        expect(text).toContain('Detailed Breakdown');

        // Toggle CSV Table -> Raw
        const buttons = renderer.root.findAll(
            (n) => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function',
        );
        const rawToggle = buttons.find((b) =>
            b.findAllByType(Text).some((t) => t.props.children === 'Raw'),
        );
        expect(rawToggle).toBeDefined();
        act(() => {
            rawToggle!.props.onPress();
        });
        expect(collectAllText(renderer)).toContain('State,Result');

        act(() => {
            renderer.unmount();
        });
        getSizeSpy.mockRestore();
    });

    test('renders typed ChatAttachmentCard variants (photo, pdf, audio, videoNote)', () => {
        const getSizeSpy = jest
            .spyOn(Image, 'getSize')
            .mockImplementation((_uri, success) => {
                success?.(1200, 900);
            });

        let imgTree!: TestRenderer.ReactTestRenderer;
        let pdfTree!: TestRenderer.ReactTestRenderer;
        let audioTree!: TestRenderer.ReactTestRenderer;
        let videoTree!: TestRenderer.ReactTestRenderer;

        act(() => {
            imgTree = TestRenderer.create(
                <ChatAttachmentCard
                    attachment={{ uri: 'file:///photo.png', name: 'IMG_0482.png', type: 'image/png' }}
                />,
            );
            pdfTree = TestRenderer.create(
                <ChatAttachmentCard
                    attachment={{
                        uri: 'file:///spec.pdf',
                        name: 'architecture_spec.pdf',
                        type: 'application/pdf',
                        size: 2516582,
                    }}
                />,
            );
            audioTree = TestRenderer.create(
                <ChatAttachmentCard
                    attachment={{
                        uri: 'file:///memo.mp3',
                        name: 'voice_memo.mp3',
                        type: 'audio/mpeg',
                        duration: 18000,
                    }}
                />,
            );
            videoTree = TestRenderer.create(
                <ChatAttachmentCard
                    attachment={{
                        uri: 'file:///clip.mp4',
                        name: 'demo_clip.mp4',
                        type: 'video/mp4',
                        mediaType: 'videoNote',
                        duration: 15000,
                    }}
                />,
            );
        });

        expect(collectAllText(imgTree)).toContain('IMG_0482.png');
        expect(collectAllText(pdfTree)).toContain('PDF · 2.4 MB');
        expect(collectAllText(audioTree)).toContain('0:18');
        expect(collectAllText(videoTree)).toContain('Video note · demo_clip.mp4');
        expect(collectAllText(videoTree)).toContain('0:15');

        act(() => {
            imgTree.unmount();
            pdfTree.unmount();
            audioTree.unmount();
            videoTree.unmount();
        });
        getSizeSpy.mockRestore();
    });

    test('renders code, json, terminal, and diff blocks with light theme colors instead of dark black surfaces in light mode', () => {
        mockUseTheme.mockReturnValue(LIGHT_THEME);
        const markdown = [
            '```ts',
            'const modeName = "light";',
            '```',
            '',
            '```json',
            '{"enabled": true}',
            '```',
            '',
            '```bash',
            'npm test',
            '```',
            '',
            '```diff',
            '-const oldVal = 1;',
            '+const newVal = 2;',
            '```',
        ].join('\n');

        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<MessageRenderer content={markdown} />);
        });

        const views = renderer.root.findAllByType(View);
        const flatStyles = views.map((v) => StyleSheet.flatten(v.props.style) || {});
        expect(flatStyles.some((s) => s.backgroundColor === '#14161D')).toBe(false);
        expect(flatStyles.filter((s) => s.backgroundColor === '#FFFFFF').length).toBeGreaterThanOrEqual(4);
        expect(flatStyles.filter((s) => s.backgroundColor === 'rgba(17, 24, 39, 0.04)').length).toBeGreaterThanOrEqual(4);

        const codeTextNode = renderer.root.find(
            (n) => n.type === Text && n.props.selectable &&
                React.Children.toArray(n.props.children).map(child =>
                    React.isValidElement<{ children: string }>(child) ? child.props.children : child,
                ).join('').trim() === 'const modeName = "light";',
        );
        expect(StyleSheet.flatten(codeTextNode.props.style).color).toBe('#111827');

        const terminalTextNode = renderer.root.find(
            (n) => n.type === Text && n.props.children === '$ npm test',
        );
        expect(StyleSheet.flatten(terminalTextNode.props.style).color).toBe('#065F46');

        const addedDiffNode = renderer.root.find(
            (n) => n.type === Text && n.props.children === '+const newVal = 2;',
        );
        expect(StyleSheet.flatten(addedDiffNode.props.style).color).toBe('#166534');

        const jsonKeyNode = renderer.root.find(
            (n) => n.type === Text && n.props.children === '"enabled"',
        );
        expect(StyleSheet.flatten(jsonKeyNode.props.style).color).toBe('#0451A5');

        act(() => {
            renderer.unmount();
        });
    });

    test('renders adjacent bold spans on bullets without greedy ** leakage and unwraps unit LaTeX', () => {
        const md = [
            '- **Rain:** Low probability with **4% chance** and **sunrise at 07:03 AM**.',
            '- Temp: $21.5 \\text{ °C}$ to $23^\\circ\\text{C}$ with $\\dots$',
        ].join('\n');

        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<MessageRenderer content={md} />);
        });

        const rendered = collectAllText(renderer);
        expect(rendered).not.toContain('**');
        expect(rendered).toContain('Rain:');
        expect(rendered).toContain('4% chance');
        expect(rendered).toContain('21.5 °C');
        expect(rendered).toContain('23°C');
        expect(rendered).toContain('…');

        act(() => {
            renderer.unmount();
        });
    });

    test('preserves literal asterisks in math/code expressions, <br> inside code spans, inline $$math$$, and nested inline formatting', () => {
        const md = [
            'Math: 2 * 3 * 4 = 24 and 2 ** 3 ** 2 plus *args, **kwargs and 2**10.',
            '',
            'Code: ``a `b` `` and `<br>` stay inline.',
            '',
            'Nested: **bold *italic* and [Docs](https://example.com)** with $$E = mc^2$$.',
        ].join('\n');

        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<MessageRenderer content={md} />);
        });

        const rendered = collectAllText(renderer);
        expect(rendered).toContain('2 * 3 * 4 = 24');
        expect(rendered).toContain('2 ** 3 ** 2');
        expect(rendered).toContain('*args, **kwargs');
        expect(rendered).toContain('2**10');
        expect(rendered).toContain('a `b` ');
        expect(rendered).toContain('<br>');
        expect(rendered).toContain('E = mc²');
        expect(rendered).toContain('italic');
        expect(rendered).toContain('Docs');

        // Confirm `2 * 3 * 4 = 24` did not get italic style applied to `* 3 *`
        const hasItalicThree = renderer.root.findAllByType(Text).some((t) => {
            const flat = StyleSheet.flatten(t.props.style) || {};
            return flat.fontStyle === 'italic' && String(t.props.children).includes('3');
        });
        expect(hasItalicThree).toBe(false);

        act(() => {
            renderer.unmount();
        });
    });

    test('renders rich markdown inside <thought> blocks, -->|label| diagrams, escaped-pipe tables, and semantic HTML previews', () => {
        const md = [
            '<thought>',
            '- **Step 1:** Inspect `cache`',
            '</thought>',
            '',
            '| Col A | Col B |',
            '| --- | --- |',
            '| x \\| y | `a | b` |',
            '| --- | --- |',
            '',
            '```mermaid',
            'flowchart LR',
            '  A[Client] -->|Yes| B[(Database)]',
            '```',
            '',
            '```html',
            '<section><header><h1>Card Title</h1></header><ul><li>Row 1</li></ul><pre><code>const n = 1;</code></pre><script>alert(1)</script></section>',
            '```',
        ].join('\n');

        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<MessageRenderer content={md} showThinking />);
        });

        const rendered = collectAllText(renderer);
        expect(rendered).toContain('Thought process');
        expect(rendered).toContain('Step 1:');
        expect(rendered).toContain('cache');
        expect(rendered).toContain('Table · 2 rows');
        expect(rendered).toContain('x | y');
        expect(rendered).toContain('Client');
        expect(rendered).toContain('Yes');
        expect(rendered).toContain('Database');

        // Switch HTML CodeBlock to Preview
        const buttons = renderer.root.findAll(
            (n) => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function',
        );
        const previewToggle = buttons.find((b) =>
            b.findAllByType(Text).some((t) => t.props.children === 'Preview'),
        );
        expect(previewToggle).toBeDefined();
        act(() => {
            previewToggle!.props.onPress();
        });
        const previewText = collectAllText(renderer);
        expect(previewText).toContain('Sandboxed HTML Preview');
        expect(previewText).toContain('Card Title');
        expect(previewText).toContain('Row 1');
        expect(previewText).toContain('const n = 1;');
        expect(previewText).not.toContain('alert(1)');

        act(() => {
            renderer.unmount();
        });
    });
});
jest.mock('../../agentCore/toolRuntime', () => ({ subscribeToolsEnabled: () => () => {} }));
