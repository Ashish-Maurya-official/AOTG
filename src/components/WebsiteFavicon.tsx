import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { subscribeToolsEnabled } from '../agentCore/toolRuntime';
import { Image, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { extractSourceHost } from '../agentCore/sourceFooter';

const DOMAIN_BADGE_COLORS = [
  '#0F766E',
  '#1D4ED8',
  '#4338CA',
  '#047857',
  '#B45309',
  '#BE123C',
  '#334155',
  '#6D28D9',
] as const;

function hashDomainIndex(host: string): number {
  let hash = 0;
  for (let i = 0; i < host.length; i += 1) {
    hash = (hash * 31 + host.charCodeAt(i)) % 9973;
  }
  return hash % DOMAIN_BADGE_COLORS.length;
}

function resolveFaviconUri(url: string, host: string, iconUrl?: string): string | null {
  if (iconUrl && /^https:\/\//i.test(iconUrl) && !/\.svg(?:[?#]|$)/i.test(iconUrl)) {
    return iconUrl;
  }
  if (/^https:\/\//i.test(url) && host.includes('.')) {
    return `https://${host}/favicon.ico`;
  }
  return null;
}

export interface WebsiteFaviconProps {
  url: string;
  iconUrl?: string;
  size?: number;
  borderColor?: string;
  containerStyle?: ViewStyle;
}

const WebsiteFavicon = memo(({
  url,
  iconUrl,
  size = 18,
  borderColor,
  containerStyle,
}: WebsiteFaviconProps) => {
  const host = useMemo(() => extractSourceHost(url), [url]);
  const initial = useMemo(() => (host[0] || 'W').toUpperCase(), [host]);
  const badgeBg = useMemo(() => DOMAIN_BADGE_COLORS[hashDomainIndex(host)], [host]);
  const faviconUri = useMemo(() => resolveFaviconUri(url, host, iconUrl), [url, host, iconUrl]);

  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const [failedUri, setFailedUri] = useState<string | null>(null);

  const handleLoad = useCallback<NonNullable<React.ComponentProps<typeof Image>['onLoad']>>(
    (event) => {
      const source = event.nativeEvent?.source;
      if (!faviconUri) return;
      if (source && typeof source.width === 'number' && source.width <= 0) {
        setFailedUri(faviconUri);
        return;
      }
      setLoadedUri(faviconUri);
    },
    [faviconUri]
  );

  const handleError = useCallback(() => {
    if (faviconUri) setFailedUri(faviconUri);
  }, [faviconUri]);

  const isImageReady = !!faviconUri && loadedUri === faviconUri && failedUri !== faviconUri;
  const [online, setOnline] = useState(false);
  useEffect(() => subscribeToolsEnabled(setOnline), []);
  const shouldAttemptImage = online && !!faviconUri && failedUri !== faviconUri;

  const boxStyle = useMemo(
    () => [
      styles.wrapper,
      {
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: badgeBg,
        ...(borderColor ? { borderColor, borderWidth: 1.5 } : {}),
      },
      containerStyle,
    ],
    [badgeBg, borderColor, containerStyle, size]
  );

  const labelStyle = useMemo(
    () => [styles.initialText, { fontSize: Math.max(9, Math.round(size * 0.52)) }],
    [size]
  );

  const imageStyle = useMemo(
    () => [
      styles.image,
      { borderRadius: size / 2 },
      isImageReady ? styles.imageVisible : styles.imageHidden,
    ],
    [isImageReady, size]
  );

  return (
    <View style={boxStyle} accessible={false}>
      {!isImageReady ? (
        <Text style={labelStyle} numberOfLines={1}>
          {initial}
        </Text>
      ) : null}
      {shouldAttemptImage ? (
        <Image
          source={{ uri: faviconUri }}
          style={imageStyle}
          resizeMode="cover"
          onLoad={handleLoad}
          onError={handleError}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initialText: {
    color: '#FFFFFF',
    fontWeight: '700',
    includeFontPadding: false,
  },
  image: {
    ...StyleSheet.absoluteFill,
  },
  imageVisible: {
    opacity: 1,
  },
  imageHidden: {
    opacity: 0,
  },
});

export default WebsiteFavicon;
