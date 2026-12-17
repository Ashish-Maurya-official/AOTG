import React, { memo } from 'react';
import Svg, { Path } from 'react-native-svg';

const SpeakerIcon = memo(({ color = '#000', size = 18 }: { color?: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
            d="M15.5 8.5a5 5 0 010 7m2.8-9.8a9 9 0 010 12.6M5.6 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.6l4.7-4.7c.6-.6 1.7-.2 1.7.7v14c0 .9-1.1 1.3-1.7.7L5.6 15z"
            stroke={color}
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
        />
    </Svg>
));

export default SpeakerIcon;
