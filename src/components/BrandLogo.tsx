import React, { memo } from 'react';
import { Image, type ImageResizeMode, type ImageStyle, type StyleProp } from 'react-native';
import {
  brand,
  BRAND_LOGO_128,
  BRAND_LOGO_256,
  BRAND_LOGO_512,
} from '../branding/brandConfig';

export interface BrandLogoProps {
  size?: number;
  style?: StyleProp<ImageStyle>;
  resizeMode?: ImageResizeMode;
  accessibilityLabel?: string;
}

const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 84,
  style,
  resizeMode = 'contain',
  accessibilityLabel,
}) => {
  const source =
    size <= 128 ? BRAND_LOGO_128 : size <= 256 ? BRAND_LOGO_256 : BRAND_LOGO_512;
  return (
    <Image
      source={source}
      style={[{ width: size, height: size }, style]}
      resizeMode={resizeMode}
      accessibilityLabel={accessibilityLabel ?? `${brand.name} logo`}
    />
  );
};

export default memo(BrandLogo);
