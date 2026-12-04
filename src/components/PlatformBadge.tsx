import React from 'react';
import type { Platform } from '../types/gravity';

interface PlatformBadgeProps {
  platform: Platform;
  compact?: boolean;
  labelOverride?: string;
}

export const AppleMusicIcon: React.FC<{ size?: number }> = ({ size = 12 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="M12.6 2.1L6.1 3.5v7.1a2.35 2.35 0 1 0 1.3 2.1V6.1l4.9-1.05v4.35a2.35 2.35 0 1 0 1.3 2.1V2.9a.7.7 0 0 0-1-.8Z"
      fill="currentColor"
    />
  </svg>
);

export const YouTubeMusicIcon: React.FC<{ size?: number }> = ({ size = 12 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="6.7" stroke="currentColor" strokeWidth="1.4" />
    <path d="M6.6 5.4L11 8l-4.4 2.6V5.4Z" fill="currentColor" />
  </svg>
);

export const PlatformBadge: React.FC<PlatformBadgeProps> = ({
  platform,
  compact = false,
  labelOverride,
}) => {
  if (platform === 'apple_music') {
    return (
      <span className="gl-badge gl-badge-apple" title="Apple Music">
        <AppleMusicIcon size={11} />
        <span>{labelOverride ?? (compact ? 'Apple' : 'Apple Music')}</span>
      </span>
    );
  }
  return (
    <span className="gl-badge gl-badge-ytm" title="YouTube Music">
      <YouTubeMusicIcon size={11} />
      <span>{labelOverride ?? (compact ? 'YT Music' : 'YouTube Music')}</span>
    </span>
  );
};
