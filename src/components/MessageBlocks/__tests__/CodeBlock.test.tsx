import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import CodeBlock from '../CodeBlock';
import { detectCodeLanguage, getCodePalette, tokenizeCode } from '../codeSyntaxHighlighter';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let mockThemeMode: 'dark' | 'light' = 'dark';

jest.mock('../../../theme/ThemeProvider', () => ({
    useTheme: () => ({
        mode: mockThemeMode,
        colors:
            mockThemeMode === 'dark'
                ? {
                    background: '#16171B',
                    card: '#22242B',
                    text: '#FFF',
                    secondaryText: '#9A9CA5',
                    border: '#2C2E36',
                    primary: '#10A37F',
                    error: '#FF453A',
                    success: '#30D158',
                }
                : {
                    background: '#F8F9FA',
                    card: '#E9EBEF',
                    text: '#111827',
                    secondaryText: '#6B7280',
                    border: '#E2E4E9',
                    primary: '#10A37F',
                    error: '#FF3B30',
                    success: '#34C759',
                },
    }),
}));

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {
        setString: jest.fn(),
    },
}));

jest.mock('react-native-svg', () => {
    const mockReact = require('react');
    class MockSvgElement extends mockReact.Component<Record<string, unknown>> {
        render() {
            return mockReact.createElement('SvgMock', this.props, this.props.children);
        }
    }
    return {
        __esModule: true,
        default: MockSvgElement,
        Svg: MockSvgElement,
        Path: MockSvgElement,
        Circle: MockSvgElement,
        Rect: MockSvgElement,
        Polyline: MockSvgElement,
        Line: MockSvgElement,
    };
});

jest.mock('react-native-reanimated', () => {
    const { View: MockView } = require('react-native');
    return {
        __esModule: true,
        default: {
            View: MockView,
        },
        Easing: {
            linear: jest.fn(),
            ease: jest.fn(),
            inOut: () => jest.fn(),
        },
        useSharedValue: (initial: number) => ({ value: initial }),
        useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
        withTiming: (val: number) => val,
        withRepeat: (val: number) => val,
        cancelAnimation: jest.fn(),
    };
});

const extractText = (node: unknown): string => {
    if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
    }
    if (Array.isArray(node)) {
        return node.map(extractText).join('');
    }
    if (node && typeof node === 'object') {
        const record = node as { children?: unknown; props?: { children?: unknown } };
        if (record.props?.children !== undefined) {
            return extractText(record.props.children);
        }
        if (record.children !== undefined) {
            return extractText(record.children);
        }
    }
    return '';
};

const joinTokens = (code: string, language?: string): string =>
    tokenizeCode(code, language)
        .map(token => token.text)
        .join('');

describe('codeSyntaxHighlighter', () => {
    test('tokenizes TypeScript/TSX constructs accurately without losing characters', () => {
        const snippet = [
            '// Fetch user profile',
            '/* multi-line',
            '   note */',
            'import { User } from "./types";',
            'const MAX_RETRIES = 3;',
            'export const loadUser = async (id: string): Promise<User> => {',
            '  const res = await api.get(`/users/${id}`);',
            '  return res.data;',
            '};',
            'const el = <View style={styles.row} />;',
        ].join('\n');

        const tokens = tokenizeCode(snippet, 'tsx');
        expect(tokens.map(t => t.text).join('')).toBe(snippet);

        expect(tokens).toEqual(
            expect.arrayContaining([
                { kind: 'comment', text: '// Fetch user profile' },
                { kind: 'comment', text: '/* multi-line\n   note */' },
                { kind: 'control', text: 'import' },
                { kind: 'control', text: 'from' },
                { kind: 'string', text: '"./types"' },
                { kind: 'keyword', text: 'const' },
                { kind: 'constant', text: 'MAX_RETRIES' },
                { kind: 'number', text: '3' },
                { kind: 'function', text: 'loadUser' },
                { kind: 'keyword', text: 'async' },
                { kind: 'type', text: 'string' },
                { kind: 'type', text: 'Promise' },
                { kind: 'type', text: 'User' },
                { kind: 'keyword', text: '=>' },
                { kind: 'function', text: 'get' },
                { kind: 'string', text: '`/users/' },
                { kind: 'control', text: '${' },
                { kind: 'control', text: '}' },
                { kind: 'property', text: 'data' },
                { kind: 'attribute', text: 'style' },
            ]),
        );
    });

    test('handles Python # comments, docstrings, and // floor division', () => {
        const py = [
            '# Calculate ratio',
            'def ratio(total: int) -> None:',
            '    """Doc comment"""',
            '    return total // 2',
        ].join('\n');

        const tokens = tokenizeCode(py, 'python');
        expect(tokens.map(t => t.text).join('')).toBe(py);
        expect(tokens).toEqual(
            expect.arrayContaining([
                { kind: 'comment', text: '# Calculate ratio' },
                { kind: 'keyword', text: 'def' },
                { kind: 'function', text: 'ratio' },
                { kind: 'type', text: 'int' },
                { kind: 'keyword', text: 'None' },
                { kind: 'string', text: '"""Doc comment"""' },
                { kind: 'control', text: 'return' },
                { kind: 'operator', text: '//' },
                { kind: 'number', text: '2' },
            ]),
        );
    });

    test('handles SQL, HTML, CSS, streaming fragments, and plaintext', () => {
        const sql = "-- Active users\nselect id, name FROM users where active = TRUE;";
        const sqlTokens = tokenizeCode(sql, 'sql');
        expect(sqlTokens.map(t => t.text).join('')).toBe(sql);
        expect(sqlTokens).toEqual(
            expect.arrayContaining([
                { kind: 'comment', text: '-- Active users' },
                { kind: 'control', text: 'select' },
                { kind: 'control', text: 'FROM' },
                { kind: 'keyword', text: 'TRUE' },
            ]),
        );

        const html = '<!-- Banner -->\n<button data-id="save">Save</button>';
        const htmlTokens = tokenizeCode(html, 'html');
        expect(htmlTokens.map(t => t.text).join('')).toBe(html);
        expect(htmlTokens).toEqual(
            expect.arrayContaining([
                { kind: 'comment', text: '<!-- Banner -->' },
                { kind: 'tag', text: 'button' },
                { kind: 'attribute', text: 'data-id' },
                { kind: 'string', text: '"save"' },
            ]),
        );

        const css = '/* Card */\n.card { padding: 16px; color: #10A37F; }';
        const cssTokens = tokenizeCode(css, 'css');
        expect(cssTokens.map(t => t.text).join('')).toBe(css);
        expect(cssTokens).toEqual(
            expect.arrayContaining([
                { kind: 'comment', text: '/* Card */' },
                { kind: 'property', text: 'padding' },
                { kind: 'number', text: '16px' },
                { kind: 'number', text: '#10A37F' },
            ]),
        );

        const unclosed = '/* streaming\nconst x = `hi ${name';
        expect(joinTokens(unclosed, 'ts')).toBe(unclosed);

        expect(tokenizeCode('const hello = 1;', 'plaintext')).toEqual([
            { kind: 'plain', text: 'const hello = 1;' },
        ]);
    });

    test('conservatively detects untagged SQL, Python, TypeScript, and HTML code while respecting plaintext', () => {
        expect(detectCodeLanguage('SELECT id, name FROM users WHERE active = TRUE;')).toBe('sql');
        expect(detectCodeLanguage('def greet(name: str) -> str:\n    return f"hi {name}"')).toBe('python');
        expect(detectCodeLanguage('<!DOCTYPE html><html><body><h1>Hi</h1></body></html>')).toBe('html');
        expect(detectCodeLanguage('just a plain sentence.')).toBe('');

        const sqlTokens = tokenizeCode('SELECT id FROM users WHERE active = TRUE;');
        expect(sqlTokens).toEqual(
            expect.arrayContaining([
                { kind: 'control', text: 'SELECT' },
                { kind: 'control', text: 'FROM' },
                { kind: 'keyword', text: 'TRUE' },
            ]),
        );

        expect(tokenizeCode('SELECT id FROM users;', 'plaintext')).toEqual([
            { kind: 'plain', text: 'SELECT id FROM users;' },
        ]);
    });
});

describe('CodeBlock component rendering', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockThemeMode = 'dark';
    });

    test('renders dark mode VS Code token colors with grey comments and distinct token hues', () => {
        const darkPalette = getCodePalette(true, '#FFF');
        const source = [
            '// Load user',
            'const count: number = 42;',
            'return greet("world");',
        ].join('\n');

        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<CodeBlock content={source} language="ts" title="app.ts" />);
        });

        const selectableText = renderer.root
            .findAllByType(Text)
            .find(node => node.props.selectable === true);
        expect(selectableText).toBeDefined();
        expect(extractText(selectableText)).toBe(source);

        const findTokenColor = (fragment: string): string | undefined => {
            const match = renderer.root
                .findAllByType(Text)
                .find(node => node.props.children === fragment);
            const flat = StyleSheet.flatten(match?.props.style);
            return flat?.color as string | undefined;
        };

        expect(findTokenColor('// Load user')).toBe(darkPalette.comment);
        expect(findTokenColor('const')).toBe(darkPalette.keyword);
        expect(findTokenColor('number')).toBe(darkPalette.type);
        expect(findTokenColor('42')).toBe(darkPalette.number);
        expect(findTokenColor('return')).toBe(darkPalette.control);
        expect(findTokenColor('greet')).toBe(darkPalette.function);
        expect(findTokenColor('"world"')).toBe(darkPalette.string);
    });

    test('renders light mode VS Code palette on white container and preserves Scroll/Wrap/Copy', () => {
        mockThemeMode = 'light';
        const lightPalette = getCodePalette(false, '#111827');
        const source = '# Comment\ndef run():\n    return "ok"';

        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<CodeBlock content={source} language="python" />);
        });

        const findTokenColor = (fragment: string): string | undefined => {
            const match = renderer.root
                .findAllByType(Text)
                .find(node => node.props.children === fragment);
            const flat = StyleSheet.flatten(match?.props.style);
            return flat?.color as string | undefined;
        };

        expect(findTokenColor('# Comment')).toBe(lightPalette.comment);
        expect(findTokenColor('def')).toBe(lightPalette.keyword);
        expect(findTokenColor('run')).toBe(lightPalette.function);
        expect(findTokenColor('return')).toBe(lightPalette.control);
        expect(findTokenColor('"ok"')).toBe(lightPalette.string);

        const containerView = renderer.root.findAllByType(View)[0];
        expect(StyleSheet.flatten(containerView.props.style)?.backgroundColor).toBe('#FFFFFF');

        // Scroll mode initially active
        expect(renderer.root.findAllByType(ScrollView)).toHaveLength(1);

        const findPressableWithText = (label: string) =>
            renderer.root.findAll(
                node =>
                    typeof node.props?.onPress === 'function' &&
                    node.findAllByType(Text).some(t => extractText(t.props.children) === label),
            )[0];

        // Switch to Wrap mode
        const wrapButton = findPressableWithText('Wrap');
        expect(wrapButton).toBeDefined();
        act(() => {
            wrapButton.props.onPress();
        });
        expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);

        const selectableText = renderer.root
            .findAllByType(Text)
            .find(node => node.props.selectable === true);
        expect(extractText(selectableText)).toBe(source);

        // Copy button preserves raw content
        const copyButton = findPressableWithText('Copy');
        expect(copyButton).toBeDefined();
        act(() => {
            copyButton.props.onPress();
        });
        expect(Clipboard.setString).toHaveBeenCalledWith(source);
        act(() => {
            renderer.unmount();
        });
    });

    test('auto-detects untagged HTML code in CodeBlock to enable Preview toggle while defaulting to Scroll', () => {
        const htmlSnippet = '<section>\n  <h1>Auto HTML</h1>\n  <p>Body text</p>\n</section>';
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<CodeBlock content={htmlSnippet} />);
        });

        expect(renderer.root.findAllByType(ScrollView)).toHaveLength(1);
        const headerTexts = renderer.root
            .findAllByType(Text)
            .map((t) => extractText(t.props.children))
            .join(' ');
        expect(headerTexts).toContain('HTML · 4 lines');

        const previewBtn = renderer.root.findAll(
            (node) =>
                typeof node.props?.onPress === 'function' &&
                node.findAllByType(Text).some((t) => extractText(t.props.children) === 'Preview'),
        )[0];
        expect(previewBtn).toBeDefined();

        act(() => {
            previewBtn.props.onPress();
        });
        expect(renderer.root.findAllByType(ScrollView)).toHaveLength(0);
        const previewTexts = renderer.root
            .findAllByType(Text)
            .map((t) => extractText(t.props.children))
            .join(' ');
        expect(previewTexts).toContain('Sandboxed HTML Preview');
        expect(previewTexts).toContain('Auto HTML');

        act(() => {
            renderer.unmount();
        });
    });
});
