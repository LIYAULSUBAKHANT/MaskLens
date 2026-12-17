import React from 'react';

export function MaskLensLogo({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <rect width="36" height="36" rx="9" fill="#0B1F4B" />
      <circle cx="16" cy="16" r="8" stroke="#fff" strokeWidth="2.6" />
      <path d="M22 22l6 6" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <rect x="11.5" y="14.6" width="9" height="2.8" rx="1.4" fill="#5EEAD4" />
    </svg>
  );
}

export function HomeIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10" />
    </svg>
  );
}

export function CheckSquareIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M9 11l3 3 8-8M20 12v7a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h9" />
    </svg>
  );
}

export function ShieldIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z" />
    </svg>
  );
}

export function AlertTriangleIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M12 3l10 18H2L12 3z" />
      <path d="M12 10v4M12 17.5h.01" />
    </svg>
  );
}

export function FileTextIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5zM14 3v5h5M9 13h6M9 17h6" />
    </svg>
  );
}

export function UsersIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.5a3.5 3.5 0 010 7M18 14.8c1.9.6 3.1 2.2 3.5 5.2" />
    </svg>
  );
}

export function InfoCircleIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

export function SlidersIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </svg>
  );
}

export function DatabaseIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6" />
      <path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
    </svg>
  );
}

export function CompassIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3M8 11h6M11 8v6" />
    </svg>
  );
}

export function ActivityIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M3 12h4l3-7 4 14 3-7h4" />
    </svg>
  );
}

export function SearchIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </svg>
  );
}

export function BellIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0" />
    </svg>
  );
}

export function HelpCircleIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 114 2c-.9.6-1.5 1.1-1.5 2M12 17h.01" />
    </svg>
  );
}

export function TerminalIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 9l4 3-4 3M13 15h4" />
    </svg>
  );
}

export function LayersIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M12 3l9 4.5-9 4.5-9-4.5L12 3zM3 12l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5" />
    </svg>
  );
}

export function BarChartIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M4 20h16M7 16v-5M12 16V7M17 16v-8" />
    </svg>
  );
}

export function MessageSquareIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M4 5h16v11H8l-4 4V5z" />
    </svg>
  );
}

export function SwitchArrowsIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function ChevronRightIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function LockIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 018 0v4" />
    </svg>
  );
}

export function EyeIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </svg>
  );
}

export function EyeOffIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M3 3l18 18M10.6 10.6a2.8 2.8 0 003.8 3.8M9.9 5.2A10.7 10.7 0 0122 12s-1.5 2.8-4.2 4.7M6.3 6.3C3.6 8.2 2 12 2 12s3.5 6.5 10 6.5a9.7 9.7 0 004.2-.9" />
    </svg>
  );
}

export function CheckIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M5 13l4 4L19 7" />
    </svg>
  );
}

export function CloseIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function PlusIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function EditIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M4 20h4l10.5-10.5a2.1 2.1 0 00-3-3L5 17v3z" />
    </svg>
  );
}

export function TrashIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
    </svg>
  );
}

export function PlayIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M6 4l14 8-14 8V4z" />
    </svg>
  );
}

export function ArrowLeftIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  );
}

export function DownloadIcon({ size = 16, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M12 3v12M7 11l5 5 5-5M4 19h16" />
    </svg>
  );
}

export function MenuIcon({ size = 20, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

export function KeyIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <circle cx="8" cy="14" r="4" />
      <path d="M11 11l8-8M17 5l2 2M14 8l2 2" />
    </svg>
  );
}

export function LogOutIcon({ size = 18, style }) {
  return (
    <svg className="i" viewBox="0 0 24 24" aria-hidden="true" style={{ width: size, height: size, ...style }}>
      <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
    </svg>
  );
}

export const NAV_ICONS = {
  home: HomeIcon,
  checkSquare: CheckSquareIcon,
  shield: ShieldIcon,
  alertTriangle: AlertTriangleIcon,
  fileText: FileTextIcon,
  users: UsersIcon,
  infoCircle: InfoCircleIcon,
  sliders: SlidersIcon,
  database: DatabaseIcon,
  compass: CompassIcon,
  activity: ActivityIcon,
  terminal: TerminalIcon,
  layers: LayersIcon,
  barChart: BarChartIcon,
  messageSquare: MessageSquareIcon,
  search: SearchIcon,
  key: KeyIcon,
};

