import React from 'react';
import Svg, { Path, Rect } from 'react-native-svg';

const MicrophoneIcon = ({ color = '#000', size = 24 }: { color?: string; size?: number }) => {
    return (
        <Svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
        >
            <Rect
                x={9}
                y={3}
                width={6}
                height={11}
                rx={3}
                stroke={color}
                strokeWidth={2}
            />
            <Path
                d="M5 10.5a7 7 0 0014 0"
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <Path
                d="M12 17.5V21M9 21h6"
                stroke={color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </Svg>
    );
};

export default MicrophoneIcon;
