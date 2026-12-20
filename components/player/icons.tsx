import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const base = (props: IconProps) => ({
  viewBox: "0 0 24 24",
  "aria-hidden": true,
  ...props,
  className: `fill-current ${props.className ?? "h-6 w-6"}`,
});

export const PlayIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M8 5.14v13.72a1 1 0 001.52.85l10.5-6.86a1 1 0 000-1.7L9.52 4.29A1 1 0 008 5.14z" />
  </svg>
);
export const PauseIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
  </svg>
);
export const HeartIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2 0 3.6 1.1 4.4 2.6h2c.8-1.5 2.4-2.6 4.4-2.6 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z" />
  </svg>
);
export const BookmarkIcon = ({ filled, ...p }: IconProps & { filled?: boolean }) => (
  <svg {...base(p)}>
    {filled ? (
      <path d="M6 3h12a1 1 0 011 1v17l-7-4.5L5 21V4a1 1 0 011-1z" />
    ) : (
      <path d="M6 3h12a1 1 0 011 1v17l-7-4.5L5 21V4a1 1 0 011-1zm1 2v12.3l5-3.2 5 3.2V5H7z" />
    )}
  </svg>
);
export const GridIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
  </svg>
);
export const CcIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M19 4H5a2 2 0 00-2 2v12a2 2 0 002 2h14a2 2 0 002-2V6a2 2 0 00-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-4a1 1 0 011-1h3a1 1 0 011 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1a1 1 0 01-1 1h-3a1 1 0 01-1-1v-4a1 1 0 011-1h3a1 1 0 011 1v1z" />
  </svg>
);
export const ShareIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M14 5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11V5z" />
  </svg>
);
export const ChatIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 4h16a1 1 0 011 1v11a1 1 0 01-1 1H9l-4.3 3.4A.5.5 0 014 20V5a1 1 0 011-1z" />
  </svg>
);
export const FullscreenIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z" />
  </svg>
);
export const ExitFullscreenIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M8 4h2v6H4V8h4zM14 4h2v4h4v2h-6zM4 14h6v6H8v-4H4zM14 14h6v2h-4v4h-2z" />
  </svg>
);
export const VolumeIcon = ({ muted, ...p }: IconProps & { muted?: boolean }) => (
  <svg {...base(p)}>
    {muted ? (
      <path d="M4 9h4l5-4v14l-5-4H4zM16.3 9.7l1.4-1.4L19.4 10l1.7-1.7 1.4 1.4-1.7 1.7 1.7 1.7-1.4 1.4-1.7-1.7-1.7 1.7-1.4-1.4 1.7-1.7z" />
    ) : (
      <path d="M4 9h4l5-4v14l-5-4H4zM16 8.5a5 5 0 010 7l-1.4-1.4a3 3 0 000-4.2zM18.5 6a8.5 8.5 0 010 12l-1.4-1.4a6.5 6.5 0 000-9.2z" />
    )}
  </svg>
);
export const BackIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M15.4 4.6L8 12l7.4 7.4-1.4 1.4L5.2 12 14 3.2z" />
  </svg>
);
export const ChevronUpIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 8l6 6-1.4 1.4L12 10.8l-4.6 4.6L6 14z" />
  </svg>
);
export const ChevronDownIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 16l-6-6 1.4-1.4 4.6 4.6 4.6-4.6L18 10z" />
  </svg>
);
export const SkipBackIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 5V2L7 6l5 4V7a6 6 0 11-6 6H4a8 8 0 108-8z" />
    <text x="12" y="16.5" textAnchor="middle" fontSize="7" fontWeight="700">10</text>
  </svg>
);
export const SkipForwardIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 5V2l5 4-5 4V7a6 6 0 106 6h2a8 8 0 11-8-8z" />
    <text x="12" y="16.5" textAnchor="middle" fontSize="7" fontWeight="700">10</text>
  </svg>
);
export const PrevIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M6 5h2v14H6zM20 5v14L9 12z" />
  </svg>
);
export const NextIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M16 5h2v14h-2zM4 5l11 7-11 7z" />
  </svg>
);
export const LockIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M18 8h-1V6a5 5 0 00-10 0v2H6a2 2 0 00-2 2v8a2 2 0 002 2h12a2 2 0 002-2v-8a2 2 0 00-2-2zm-6 9a2 2 0 110-4 2 2 0 010 4zm3.1-9H8.9V6a3.1 3.1 0 016.2 0v2z" />
  </svg>
);
export const TheaterIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M3 6h18a1 1 0 011 1v10a1 1 0 01-1 1H3a1 1 0 01-1-1V7a1 1 0 011-1zm1 2v8h16V8H4z" />
  </svg>
);
export const CloseIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M6.4 5l5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z" />
  </svg>
);
export const KeyboardIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M3 6h18a1 1 0 011 1v10a1 1 0 01-1 1H3a1 1 0 01-1-1V7a1 1 0 011-1zm2 3v2h2V9zm4 0v2h2V9zm4 0v2h2V9zm4 0v2h2V9zM7 14v2h10v-2z" />
  </svg>
);
export const RotateIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 7h10a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V9a2 2 0 012-2zm0 2v8h10V9zM17 3a5 5 0 015 5h-2a3 3 0 00-3-3v2l-3-3 3-3z" />
  </svg>
);
