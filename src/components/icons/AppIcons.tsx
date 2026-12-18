import React, { memo } from 'react';
import Svg, { Path } from 'react-native-svg';

export interface SvgIconProps {
  color?: string;
  size?: number;
  strokeWidth?: number;
}

export const CloseIcon = memo(({ color = '#000', size = 16, strokeWidth = 2.1 }: SvgIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M6 6L18 18M18 6L6 18"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
    />
  </Svg>
));

export const CheckIcon = memo(({ color = '#000', size = 14, strokeWidth = 2.4 }: SvgIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M5 12.5 9.5 17 19 7.5"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const AlertTriangleIcon = memo(
  ({ color = '#000', size = 16, strokeWidth = 2 }: SvgIconProps) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 3.5L21 19.5H3L12 3.5z"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <Path d="M12 10v4.3M12 17.3h.01" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    </Svg>
  ),
);

export const InfoCircleIcon = memo(
  ({ color = '#000', size = 16, strokeWidth = 1.9 }: SvgIconProps) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z"
        stroke={color}
        strokeWidth={strokeWidth}
      />
      <Path d="M12 11v5M12 8h.01" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  ),
);

export const TipBulbIcon = memo(({ color = '#000', size = 16, strokeWidth = 1.9 }: SvgIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9.5 18h5M10 21h4M12 3a6 6 0 0 0-3.8 10.64c.62.52 1.05 1.24 1.21 2.04l.09.32h5l.09-.32c.16-.8.59-1.52 1.21-2.04A6 6 0 0 0 12 3Z"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export type ChevronDirection = 'down' | 'up' | 'left' | 'right';

export const ChevronIcon = memo(
  ({
    color = '#000',
    size = 16,
    direction = 'down',
    strokeWidth = 2,
  }: SvgIconProps & { direction?: ChevronDirection }) => {
    const pathData =
      direction === 'up'
        ? 'M6 15l6-6 6 6'
        : direction === 'left'
          ? 'M15 6l-6 6 6 6'
          : direction === 'right'
            ? 'M9 6l6 6-6 6'
            : 'M6 9l6 6 6-6';
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d={pathData}
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  },
);

export const MicOffIcon = memo(({ color = '#000', size = 22, strokeWidth = 2 }: SvgIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9 9.5v1.5a3 3 0 005.12 2.12M15 9.3V6a3 3 0 00-5.67-1.36"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M17.2 15.8A7 7 0 015 10.5M19 10.5a6.97 6.97 0 01-.55 2.72M12 17.5V21M9 21h6"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path d="M3.5 3.5l17 17" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
  </Svg>
));

export const UserProfileIcon = memo(
  ({ color = '#000', size = 16, strokeWidth = 1.8 }: SvgIconProps) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM5 20a7 7 0 0 1 14 0"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
    </Svg>
  ),
);

export const GlobeIcon = memo(({ color = '#000', size = 16, strokeWidth = 1.8 }: SvgIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.6 9h16.8M3.6 15h16.8M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
    />
  </Svg>
));

export const ImportIcon = memo(({ color = '#000', size = 15, strokeWidth = 2 }: SvgIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 15V4M12 4L7.5 8.5M12 4L16.5 8.5M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));
