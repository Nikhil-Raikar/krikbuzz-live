export interface Player { name: string; bat: number; bowl: number }
export interface Team { code: string; name: string; color: string; players: Player[] }

const p = (name: string, bat: number, bowl = 0.5): Player => ({ name, bat, bowl });

// Fictional teams and players. bat/bowl are skill ratings (0..1) used by the simulator.
export const TEAMS: Record<string, Team> = {
  MUM: {
    code: 'MUM', name: 'Mumbai Mariners', color: '#38bdf8',
    players: [
      p('Aarav Rathore', 0.85), p('Kabir Sethi', 0.75), p('Ishaan Nair', 0.9), p('Vihaan Kulkarni', 0.7),
      p('Reyansh Gupta', 0.65), p('Arjun Deshpande', 0.6, 0.55), p('Dhruv Menon', 0.45, 0.7),
      p('Rohan Bhatt', 0.3, 0.8), p('Yash Pillai', 0.2, 0.85), p('Nikhil Saxena', 0.15, 0.65), p('Farhan Ali', 0.1, 0.9),
    ],
  },
  BLR: {
    code: 'BLR', name: 'Bengaluru Blazers', color: '#fb7185',
    players: [
      p('Aditya Hegde', 0.8), p('Samar Chauhan', 0.85), p('Karthik Rao', 0.75), p('Neil Fernandes', 0.8),
      p('Manav Joshi', 0.65), p('Tanmay Shetty', 0.55, 0.6), p('Harsh Vardhan', 0.45, 0.65),
      p('Pranav Iyer', 0.3, 0.85), p('Zaid Khan', 0.2, 0.75), p('Ujjwal Mishra', 0.15, 0.9), p('Sahil Gill', 0.1, 0.7),
    ],
  },
};

/** Five specialist bowlers, four overs each. */
export const attackOf = (code: string): Player[] => TEAMS[code].players.slice(6, 11);
export const playerByName = (name: string): Player | undefined =>
  Object.values(TEAMS).flatMap(t => t.players).find(x => x.name === name);
