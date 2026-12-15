import React, { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

interface HtmlPreviewCardProps {
  html: string;
  isDark: boolean;
  textColor: string;
}

type HtmlNode =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'listItem'; text: string }
  | { kind: 'badge'; text: string }
  | { kind: 'hr' };

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

export function extractSafeHtmlPreviewNodes(rawHtml: string): HtmlNode[] {
  const safe = rawHtml
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '');

  const nodes: HtmlNode[] = [];
  const blockRegex =
    /<(h[1-4])\b[^>]*>([\s\S]*?)<\/\1>|<(li)\b[^>]*>([\s\S]*?)<\/li>|<(button|a)\b[^>]*>([\s\S]*?)<\/\5>|<(p|blockquote|td|th|div)\b[^>]*>([\s\S]*?)<\/\7>|<hr\b[^>]*\/?>/gi;

  let match: RegExpExecArray | null;
  let lastMatched = 0;
  while ((match = blockRegex.exec(safe)) !== null) {
    lastMatched = match.index + match[0].length;
    if (match[1]) {
      const text = stripTags(match[2] || '');
      if (text) nodes.push({ kind: 'heading', level: Number(match[1][1]) || 2, text });
    } else if (match[3]) {
      const text = stripTags(match[4] || '');
      if (text) nodes.push({ kind: 'listItem', text });
    } else if (match[5]) {
      const text = stripTags(match[6] || '');
      if (text) nodes.push({ kind: 'badge', text });
    } else if (match[7]) {
      // Avoid emitting giant wrapper divs whose children will match cleanly if nested, or extract direct text
      const inner = match[8] || '';
      if (match[7].toLowerCase() === 'div' && /<(h[1-4]|p|li|button|table|ul|ol|div)\b/i.test(inner)) {
        blockRegex.lastIndex = match.index + match[0].indexOf('>') + 1;
        continue;
      }
      const text = stripTags(inner);
      if (text) nodes.push({ kind: 'paragraph', text });
    } else {
      nodes.push({ kind: 'hr' });
    }
    if (nodes.length >= 60) break;
  }

  if (nodes.length === 0 || lastMatched === 0) {
    const fallback = stripTags(safe);
    if (fallback) {
      nodes.push({ kind: 'paragraph', text: fallback });
    }
  }
  return nodes;
}

const HtmlPreviewCard: React.FC<HtmlPreviewCardProps> = memo(({ html, isDark, textColor }) => {
  const nodes = useMemo(() => extractSafeHtmlPreviewNodes(html), [html]);
  const mutedColor = isDark ? 'rgba(255,255,255,0.62)' : 'rgba(17,24,39,0.62)';
  const cardBg = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(17,24,39,0.02)';
  const pillBg = isDark ? 'rgba(16,163,127,0.18)' : 'rgba(16,163,127,0.12)';
  const pillBorder = isDark ? 'rgba(16,163,127,0.38)' : 'rgba(16,163,127,0.32)';

  return (
    <View style={[styles.wrap, { backgroundColor: cardBg }]}>
      <Text style={[styles.sandboxNote, { color: mutedColor }]}>Sandboxed HTML Preview</Text>
      {nodes.map((node, index) => {
        switch (node.kind) {
          case 'heading':
            return (
              <Text
                key={index}
                style={[
                  styles.heading,
                  node.level === 1 && styles.h1,
                  node.level >= 3 && styles.h3,
                  { color: textColor },
                ]}
              >
                {node.text}
              </Text>
            );
          case 'listItem':
            return (
              <View key={index} style={styles.listRow}>
                <Text style={[styles.bullet, { color: mutedColor }]}>•</Text>
                <Text style={[styles.body, { color: textColor }]}>{node.text}</Text>
              </View>
            );
          case 'badge':
            return (
              <View
                key={index}
                style={[styles.pill, { backgroundColor: pillBg, borderColor: pillBorder }]}
              >
                <Text style={[styles.pillText, { color: textColor }]}>{node.text}</Text>
              </View>
            );
          case 'hr':
            return (
              <View
                key={index}
                style={[
                  styles.hr,
                  { backgroundColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(17,24,39,0.12)' },
                ]}
              />
            );
          case 'paragraph':
          default:
            return (
              <Text key={index} style={[styles.body, { color: textColor }]}>
                {node.text}
              </Text>
            );
        }
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    padding: 14,
    gap: 8,
  },
  sandboxNote: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  heading: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
  },
  h1: {
    fontSize: 18,
    lineHeight: 24,
  },
  h3: {
    fontSize: 14,
    lineHeight: 20,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingLeft: 4,
  },
  bullet: {
    fontSize: 14,
    lineHeight: 20,
  },
  pill: {
    alignSelf: 'flex-start',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  pillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  hr: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
  },
});

export default HtmlPreviewCard;
