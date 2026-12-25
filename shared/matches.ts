export interface Match { id: string; title: string; venue: string; teams: [string, string]; status: 'live' | 'upcoming' }

export const MATCHES: Match[] = [
  { id: 'demo', title: 'Coastal Derby', venue: 'Seaface Stadium, Mumbai', teams: ['MUM', 'BLR'], status: 'live' },
  { id: 'south', title: 'Southern Showdown', venue: 'Marina Oval, Chennai', teams: ['CHE', 'HYD'], status: 'live' },
  { id: 'north', title: 'Capital Clash', venue: 'Ridge Ground, Delhi', teams: ['DEL', 'KOL'], status: 'live' },
  { id: 'final', title: 'Grand Final', venue: 'Eden Park Fan Arena', teams: ['BLR', 'CHE'], status: 'upcoming' },
];
export const LIVE = MATCHES.filter(m => m.status === 'live');
export const matchById = (id: string) => MATCHES.find(m => m.id === id);
