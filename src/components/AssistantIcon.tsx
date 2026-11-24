import React from 'react';

export interface AssistantIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
}

/**
 * Open-source Material Symbols "assistant" icon (Apache 2.0):
 * Geometric speech-bubble with bottom pointer and centered 4-point star.
 * Uses currentColor so it adapts cleanly to Light & Dark modes at any size.
 */
export const AssistantIcon: React.FC<AssistantIconProps> = ({
  size,
  className = 'w-4 h-4',
  style,
  ...props
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="currentColor"
    aria-hidden="true"
    className={className}
    style={style}
    {...props}
  >
    <path d="M19 2H5C3.9 2 3 2.9 3 4v14c0 1.1.9 2 2 2h4l3 3 3-3h4c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 16h-4.83l-.59.59L12 20.17l-1.59-1.59-.58-.58H5V4h14v14zm-7-1l1.88-4.12L18 11l-4.12-1.88L12 5l-1.88 4.12L6 11l4.12 1.88L12 17z" />
  </svg>
);

export default AssistantIcon;
