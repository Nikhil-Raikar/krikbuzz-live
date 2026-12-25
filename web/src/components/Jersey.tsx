import { TEAMS } from '../../../shared/teams';

export function Jersey({ code, size = 44 }: { code: string; size?: number }) {
  return (
    <svg className="jersey" width={size} height={size} viewBox="0 0 48 48" role="img" aria-label={TEAMS[code].name}>
      <path d="M15 5 4 11l4 11 5-2v23h22V20l5 2 4-11-11-6c-2 4-5 5-9 5s-7-1-9-5Z" fill={TEAMS[code].color} stroke="#17103d" strokeWidth="2.5" strokeLinejoin="round" />
      <text x="24" y="33" textAnchor="middle" fontSize="12" fontFamily="Anton, sans-serif" fill="#17103d">{code}</text>
    </svg>
  );
}
