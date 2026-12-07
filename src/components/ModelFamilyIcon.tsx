import React, { memo } from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { ModelInfo } from '../store/slices/llmSlice';

export type ModelFamilyKey =
    | 'custom'
    | 'asr'
    | 'embedding'
    | 'gemma'
    | 'qwen'
    | 'deepseek'
    | 'phi'
    | 'granite'
    | 'mistral'
    | 'lfm'
    | 'smol'
    | 'minicpm'
    | 'internvl'
    | 'falcon'
    | 'nvidia'
    | 'zamba'
    | 'bonsai'
    | 'vision'
    | 'reasoning'
    | 'default';

/**
 * Maps any catalog or custom-imported ModelInfo to a crisp monochrome emblem family.
 */
export const getModelFamily = (
    model: Pick<
        ModelInfo,
        | 'id'
        | 'name'
        | 'tag'
        | 'isASR'
        | 'isEmbedding'
        | 'isOCR'
        | 'supportsVision'
        | 'supportsAudio'
        | 'supportsThinking'
    >,
): ModelFamilyKey => {
    if (model.tag === 'custom-import') {
        return 'custom';
    }
    const key = `${model.id} ${model.name}`.toLowerCase();

    if (
        model.isASR ||
        key.includes('fun-asr') ||
        key.includes('whisper') ||
        key.includes('moonshine') ||
        key.includes('vibevoice') ||
        key.includes('-asr')
    ) {
        return 'asr';
    }
    if (key.includes('gemma')) return 'gemma';
    if (key.includes('deepseek')) return 'deepseek';
    if (key.includes('qwen')) return 'qwen';
    if (key.includes('phi-') || key.includes('phi3')) return 'phi';
    if (key.includes('granite')) return 'granite';
    if (key.includes('ministral') || key.includes('shieldstral')) return 'mistral';
    if (key.includes('lfm')) return 'lfm';
    if (key.includes('smol')) return 'smol';
    if (key.includes('minicpm')) return 'minicpm';
    if (key.includes('internvl')) return 'internvl';
    if (key.includes('falcon')) return 'falcon';
    if (key.includes('nemotron') || key.includes('parakeet')) return 'nvidia';
    if (key.includes('zamba')) return 'zamba';
    if (key.includes('bonsai')) return 'bonsai';
    if (model.isEmbedding) return 'embedding';
    if (
        model.isOCR ||
        model.supportsVision ||
        key.includes('fastvlm') ||
        key.includes('paddleocr') ||
        key.includes('llava') ||
        key.includes('ovis') ||
        key.includes('mage') ||
        key.includes('north')
    ) {
        return 'vision';
    }
    if (model.supportsThinking) return 'reasoning';
    return 'default';
};

export interface ModelFamilyIconProps {
    model: Pick<
        ModelInfo,
        | 'id'
        | 'name'
        | 'tag'
        | 'isASR'
        | 'isEmbedding'
        | 'isOCR'
        | 'supportsVision'
        | 'supportsAudio'
        | 'supportsThinking'
    >;
    color: string;
    size?: number;
}

/**
 * Pure monochrome SVG brand & architecture emblems using only Svg, Path, Circle, and Rect
 * so all model cards display distinct vector icons and stay 100% compatible with test mocks.
 */
const ModelFamilyIcon: React.FC<ModelFamilyIconProps> = ({
    model,
    color,
    size = 20,
}) => {
    const family = getModelFamily(model);

    switch (family) {
        case 'gemma':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M12 2.5C12.7 7.6 16.4 11.3 21.5 12C16.4 12.7 12.7 16.4 12 21.5C11.3 16.4 7.6 12.7 2.5 12C7.6 11.3 11.3 7.6 12 2.5Z"
                        fill={color}
                    />
                </Svg>
            );

        case 'qwen':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M12 2.5L20 7.1V16.9L12 21.5L4 16.9V7.1L12 2.5Z"
                        stroke={color}
                        strokeWidth={1.8}
                        strokeLinejoin="round"
                    />
                    <Path
                        d="M12 6.2L16.8 9V15L12 17.8L7.2 15V9L12 6.2Z"
                        stroke={color}
                        strokeWidth={1.5}
                        strokeLinejoin="round"
                    />
                    <Circle cx={12} cy={12} r={1.8} fill={color} />
                </Svg>
            );

        case 'deepseek':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M12 2.5L21 12L12 21.5L3 12L12 2.5Z"
                        stroke={color}
                        strokeWidth={1.8}
                        strokeLinejoin="round"
                    />
                    <Path
                        d="M12 5.5V18.5M6.5 12H17.5"
                        stroke={color}
                        strokeWidth={1.5}
                        strokeLinecap="round"
                    />
                    <Circle cx={12} cy={12} r={2} fill={color} />
                </Svg>
            );

        case 'phi':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Circle cx={12} cy={12} r={6.5} stroke={color} strokeWidth={1.9} />
                    <Path
                        d="M12 2.5V21.5M9.5 3.2H14.5M9.5 20.8H14.5"
                        stroke={color}
                        strokeWidth={1.8}
                        strokeLinecap="round"
                    />
                </Svg>
            );

        case 'granite':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M12 3L20 7.5L12 12L4 7.5L12 3Z"
                        stroke={color}
                        strokeWidth={1.7}
                        strokeLinejoin="round"
                    />
                    <Path
                        d="M4 12L12 16.5L20 12"
                        stroke={color}
                        strokeWidth={1.7}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                    <Path
                        d="M4 16.5L12 21L20 16.5"
                        stroke={color}
                        strokeWidth={1.7}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </Svg>
            );

        case 'mistral':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Rect x={3.5} y={4.5} width={4} height={4} rx={1} fill={color} />
                    <Rect x={16.5} y={4.5} width={4} height={4} rx={1} fill={color} />
                    <Rect x={3.5} y={10} width={7} height={4} rx={1} fill={color} />
                    <Rect x={13.5} y={10} width={7} height={4} rx={1} fill={color} />
                    <Rect x={3.5} y={15.5} width={4} height={4} rx={1} fill={color} />
                    <Rect x={10} y={15.5} width={4} height={4} rx={1} fill={color} />
                    <Rect x={16.5} y={15.5} width={4} height={4} rx={1} fill={color} />
                </Svg>
            );

        case 'lfm':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M12 3C12 3 6 9.8 6 14.2C6 17.6 8.7 20.5 12 20.5C15.3 20.5 18 17.6 18 14.2C18 9.8 12 3 12 3Z"
                        stroke={color}
                        strokeWidth={1.8}
                        strokeLinejoin="round"
                    />
                    <Path
                        d="M8.5 14.8C9.8 13.7 11.2 13.7 12.2 14.8C13.2 15.9 14.6 15.9 15.6 14.8"
                        stroke={color}
                        strokeWidth={1.6}
                        strokeLinecap="round"
                    />
                </Svg>
            );

        case 'smol':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Rect x={5} y={5} width={6} height={6} rx={1.5} stroke={color} strokeWidth={1.7} />
                    <Rect x={13} y={5} width={6} height={6} rx={1.5} fill={color} />
                    <Rect x={5} y={13} width={6} height={6} rx={1.5} fill={color} />
                    <Rect x={13} y={13} width={6} height={6} rx={1.5} stroke={color} strokeWidth={1.7} />
                </Svg>
            );

        case 'minicpm':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Circle cx={8} cy={8} r={3.2} stroke={color} strokeWidth={1.8} />
                    <Circle cx={16} cy={8} r={3.2} stroke={color} strokeWidth={1.8} />
                    <Circle cx={12} cy={16} r={3.5} stroke={color} strokeWidth={1.8} />
                    <Path
                        d="M10.5 9.8L12 12.5L13.5 9.8"
                        stroke={color}
                        strokeWidth={1.5}
                        strokeLinecap="round"
                    />
                </Svg>
            );

        case 'internvl':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Circle cx={12} cy={12} r={8.5} stroke={color} strokeWidth={1.8} />
                    <Circle cx={12} cy={12} r={4.2} stroke={color} strokeWidth={1.6} />
                    <Circle cx={12} cy={12} r={1.6} fill={color} />
                </Svg>
            );

        case 'falcon':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M3.5 7.5L12 12L20.5 7.5L12 19.5L3.5 7.5Z"
                        stroke={color}
                        strokeWidth={1.8}
                        strokeLinejoin="round"
                    />
                    <Path
                        d="M12 4.5V19"
                        stroke={color}
                        strokeWidth={1.6}
                        strokeLinecap="round"
                    />
                </Svg>
            );

        case 'nvidia':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M4 12C6.5 7.5 12 6 16.5 8.5C19.5 10.2 20.5 14 18 16.5C15.5 19 11 18.5 9.5 15.5C8.3 13 9.8 10.2 12.5 10.5"
                        stroke={color}
                        strokeWidth={1.9}
                        strokeLinecap="round"
                    />
                </Svg>
            );

        case 'zamba':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M5 6H19L5 18H19"
                        stroke={color}
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </Svg>
            );

        case 'bonsai':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M12 20V11M12 11L7.5 6.5M12 11L16.5 6.5"
                        stroke={color}
                        strokeWidth={1.9}
                        strokeLinecap="round"
                    />
                    <Circle cx={7.5} cy={6} r={2.2} stroke={color} strokeWidth={1.6} />
                    <Circle cx={16.5} cy={6} r={2.2} stroke={color} strokeWidth={1.6} />
                    <Circle cx={12} cy={4.5} r={1.8} fill={color} />
                </Svg>
            );

        case 'asr':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M4 10.5V13.5M8 7.5V16.5M12 4.5V19.5M16 7.5V16.5M20 10.5V13.5"
                        stroke={color}
                        strokeWidth={2}
                        strokeLinecap="round"
                    />
                </Svg>
            );

        case 'embedding':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M7 17L12 6L17 17H7Z"
                        stroke={color}
                        strokeWidth={1.6}
                        strokeLinejoin="round"
                    />
                    <Circle cx={12} cy={6} r={2.3} fill={color} />
                    <Circle cx={7} cy={17} r={2.3} fill={color} />
                    <Circle cx={17} cy={17} r={2.3} fill={color} />
                </Svg>
            );

        case 'vision':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Rect
                        x={3.5}
                        y={5.5}
                        width={17}
                        height={13}
                        rx={3}
                        stroke={color}
                        strokeWidth={1.8}
                    />
                    <Circle cx={12} cy={12} r={3.2} stroke={color} strokeWidth={1.7} />
                    <Circle cx={16.5} cy={8.5} r={1} fill={color} />
                </Svg>
            );

        case 'custom':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M12 3L20 7.5V16.5L12 21L4 16.5V7.5L12 3Z"
                        stroke={color}
                        strokeWidth={1.8}
                        strokeLinejoin="round"
                    />
                    <Path
                        d="M12 12L20 7.5M12 12V21M12 12L4 7.5"
                        stroke={color}
                        strokeWidth={1.6}
                        strokeLinecap="round"
                    />
                </Svg>
            );

        case 'reasoning':
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Circle cx={12} cy={12} r={7.5} stroke={color} strokeWidth={1.6} />
                    <Path
                        d="M12 7.5L13.6 10.4L16.5 12L13.6 13.6L12 16.5L10.4 13.6L7.5 12L10.4 10.4L12 7.5Z"
                        fill={color}
                    />
                </Svg>
            );

        case 'default':
        default:
            return (
                <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
                    <Rect
                        x={5}
                        y={5}
                        width={14}
                        height={14}
                        rx={3.5}
                        stroke={color}
                        strokeWidth={1.8}
                    />
                    <Rect x={9.5} y={9.5} width={5} height={5} rx={1.2} fill={color} />
                </Svg>
            );
    }
};

export default memo(ModelFamilyIcon);
