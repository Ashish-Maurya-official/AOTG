import React, { memo } from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { TaskStageKind } from '../agentCore/types';

export interface StageIconProps {
  color: string;
  size?: number;
}

export const LoadingModelStageIcon = memo(({ color, size = 16 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect
      x="6"
      y="6"
      width="12"
      height="12"
      rx="2.5"
      stroke={color}
      strokeWidth={2}
    />
    <Path
      d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
    />
  </Svg>
));

export const ThinkingStageIcon = memo(({ color, size = 16 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9.5 18h5M10 21h4M12 3a6 6 0 0 0-3.8 10.64c.62.52 1.05 1.24 1.21 2.04l.09.32h5l.09-.32c.16-.8.59-1.52 1.21-2.04A6 6 0 0 0 12 3Z"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const WebSearchStageIcon = memo(({ color, size = 16 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle
      cx="11"
      cy="11"
      r="7"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M4.5 11h13M11 4a10.5 10.5 0 0 1 0 14M11 4a10.5 10.5 0 0 0 0 14M16.5 16.5 21 21"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const VisitWebsiteStageIcon = memo(({ color, size = 16 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect
      x="3"
      y="4"
      width="18"
      height="16"
      rx="3"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M3 9h18M9 15l6-6m-4 0h4v4"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const ReadDocumentStageIcon = memo(({ color, size = 16 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7l-5-5Z"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M14 2v5h5M9 13h6M9 17h4"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const AnalyzeMediaStageIcon = memo(({ color, size = 16 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Circle
      cx="12"
      cy="12"
      r="3"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const SummarizingStageIcon = memo(({ color, size = 16 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3ZM5 17h14M7 21h10"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const AnsweringStageIcon = memo(({ color, size = 16 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4 19h16M7 15l10-10a2.12 2.12 0 1 1 3 3L10 18l-4 1 1-4Z"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const CheckCircleIcon = memo(({ color, size = 15 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={2} />
    <Path
      d="m8.5 12.2 2.4 2.3 4.6-4.8"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const AlertCircleIcon = memo(({ color, size = 15 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={2} />
    <Path
      d="M12 8v5m0 3.2h.01"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const ExternalLinkIcon = memo(({ color, size = 14 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M7 17 17 7M9 7h8v8"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const STAGE_ICON_COMPONENTS: Record<TaskStageKind, React.ComponentType<StageIconProps>> = {
  loading_model: LoadingModelStageIcon,
  thinking: ThinkingStageIcon,
  web_search: WebSearchStageIcon,
  visit_website: VisitWebsiteStageIcon,
  read_document: ReadDocumentStageIcon,
  analyze_media: AnalyzeMediaStageIcon,
  summarizing: SummarizingStageIcon,
  answering: AnsweringStageIcon,
};

export const TaskStageIcon = memo(({
  stage,
  color,
  size = 16,
}: {
  stage: TaskStageKind;
  color: string;
  size?: number;
}) => {
  const Icon = STAGE_ICON_COMPONENTS[stage] ?? ThinkingStageIcon;
  return <Icon color={color} size={size} />;
});
