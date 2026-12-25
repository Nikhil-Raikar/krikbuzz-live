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
  CHE: {
    code: 'CHE', name: 'Chennai Cheetahs', color: '#facc15',
    players: [
      p('Surya Balan', 0.78),
      p('Vignesh Raman', 0.74),
      p('Ashwanth Murali', 0.79),
      p('Gokul Natarajan', 0.79),
      p('Praveen Sundar', 0.7),
      p('Dinesh Kannan', 0.59, 0.51),
      p('Hari Prasad', 0.4, 0.64),
      p('Lokesh Anand', 0.25, 0.89),
      p('Mugil Selvan', 0.25, 0.87),
      p('Naveen Arul', 0.2, 0.63),
      p('Bharath Velu', 0.07, 0.9),
    ],
  },
  HYD: {
    code: 'HYD', name: 'Hyderabad Hawks', color: '#fb923c',
    players: [
      p('Charan Reddy', 0.86),
      p('Tarun Varma', 0.82),
      p('Sandeep Raju', 0.88),
      p('Venkat Goud', 0.72),
      p('Imran Baig', 0.66),
      p('Nitin Chowdary', 0.65, 0.61),
      p('Srikar Naidu', 0.46, 0.67),
      p('Akhil Yadav', 0.37, 0.83),
      p('Faisal Qureshi', 0.26, 0.88),
      p('Rakesh Mudiraj', 0.15, 0.67),
      p('Anirudh Sharma', 0.12, 0.87),
    ],
  },
  DEL: {
    code: 'DEL', name: 'Delhi Dragons', color: '#a78bfa',
    players: [
      p('Gaurav Malhotra', 0.77),
      p('Himanshu Tomar', 0.81),
      p('Mohit Bhardwaj', 0.79),
      p('Parth Khanna', 0.68),
      p('Ritik Dahiya', 0.66),
      p('Sumit Rawat', 0.66, 0.5),
      p('Deepak Hooda', 0.44, 0.65),
      p('Kunal Sehrawat', 0.32, 0.78),
      p('Vivek Chhabra', 0.18, 0.86),
      p('Ankit Lamba', 0.12, 0.69),
      p('Jasbir Sandhu', 0.16, 0.82),
    ],
  },
  KOL: {
    code: 'KOL', name: 'Kolkata Cyclones', color: '#34d399',
    players: [
      p('Sourav Bose', 0.75),
      p('Arnab Ghosh', 0.8),
      p('Debjit Sen', 0.82),
      p('Ritwik Dutta', 0.67),
      p('Subham Pal', 0.59),
      p('Aniket Roy', 0.64, 0.62),
      p('Partho Saha', 0.49, 0.77),
      p('Koushik Mondal', 0.22, 0.79),
      p('Sayan Biswas', 0.27, 0.86),
      p('Tuhin Mitra', 0.14, 0.75),
      p('Riaz Ahmed', 0.12, 0.92),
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
