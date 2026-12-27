/** Fictional teams and players, so no invented number is ever attached to a real person. */
export interface Player {
  name: string;
  /** Batting skill, 0 to 1. */
  bat: number;
  /** Bowling skill, 0 to 1. Players without it do not bowl. */
  bowl?: number;
  pace?: boolean;
  keeper?: boolean;
}

export interface Team {
  code: string;
  name: string;
  /** In batting order. */
  players: Player[];
}

/** Countries appear only in replays of real matches, which bring their own players. */
const COUNTRIES: Record<string, string> = { IND: "India", PAK: "Pakistan", RSA: "South Africa", AUS: "Australia" };
export const teamName = (code: string) => TEAMS[code]?.name ?? COUNTRIES[code] ?? code;

export const TEAMS: Record<string, Team> = {
  MUM: {
    code: "MUM",
    name: "Mumbai Meteors",
    players: [
      { name: "Arjun Kamat", bat: 0.86 },
      { name: "Dev Rathod", bat: 0.8 },
      { name: "Nikhil Sarang", bat: 0.9 },
      { name: "Farhan Qazi", bat: 0.82, keeper: true },
      { name: "Vivaan Shetty", bat: 0.76, bowl: 0.55, pace: true },
      { name: "Kabir Anand", bat: 0.72, bowl: 0.6 },
      { name: "Rohan Pathare", bat: 0.6, bowl: 0.66, pace: true },
      { name: "Imran Dalvi", bat: 0.42, bowl: 0.74 },
      { name: "Yash Gokhale", bat: 0.3, bowl: 0.78, pace: true },
      { name: "Siddhu Naik", bat: 0.22, bowl: 0.82 },
      { name: "Joel Pereira", bat: 0.14, bowl: 0.88, pace: true },
    ],
  },
  CHE: {
    code: "CHE",
    name: "Chennai Comets",
    players: [
      { name: "Karthik Velan", bat: 0.88 },
      { name: "Aditya Raman", bat: 0.81 },
      { name: "Surya Prakash", bat: 0.84 },
      { name: "Manoj Selvan", bat: 0.8, keeper: true },
      { name: "Ishan Murthy", bat: 0.78, bowl: 0.5 },
      { name: "Bala Chandran", bat: 0.7, bowl: 0.64 },
      { name: "Naveen Iyer", bat: 0.58, bowl: 0.7, pace: true },
      { name: "Tarun Reddy", bat: 0.4, bowl: 0.72, pace: true },
      { name: "Hari Govind", bat: 0.28, bowl: 0.84 },
      { name: "Pranav Das", bat: 0.2, bowl: 0.8, pace: true },
      { name: "Lokesh Mani", bat: 0.12, bowl: 0.86, pace: true },
    ],
  },
  DEL: {
    code: "DEL",
    name: "Delhi Dynamos",
    players: [
      { name: "Raghav Sethi", bat: 0.84 },
      { name: "Aman Tokas", bat: 0.82 },
      { name: "Zaid Hussain", bat: 0.87 },
      { name: "Pulkit Arora", bat: 0.79, keeper: true },
      { name: "Gurnoor Gill", bat: 0.77, bowl: 0.58, pace: true },
      { name: "Lakshay Dagar", bat: 0.68, bowl: 0.62 },
      { name: "Mohit Rawat", bat: 0.55, bowl: 0.7, pace: true },
      { name: "Shivam Tyagi", bat: 0.38, bowl: 0.76 },
      { name: "Ankit Bisht", bat: 0.26, bowl: 0.8, pace: true },
      { name: "Nadeem Khan", bat: 0.2, bowl: 0.83 },
      { name: "Vicky Lamba", bat: 0.12, bowl: 0.87, pace: true },
    ],
  },
  KOL: {
    code: "KOL",
    name: "Kolkata Kingfishers",
    players: [
      { name: "Sourish Banik", bat: 0.85 },
      { name: "Abir Mitra", bat: 0.8 },
      { name: "Rehan Mallick", bat: 0.86 },
      { name: "Debraj Pal", bat: 0.81, keeper: true },
      { name: "Tushar Oraon", bat: 0.75, bowl: 0.57, pace: true },
      { name: "Anik Dutta", bat: 0.7, bowl: 0.65 },
      { name: "Jishnu Roy", bat: 0.56, bowl: 0.68, pace: true },
      { name: "Partha Kundu", bat: 0.36, bowl: 0.77 },
      { name: "Wasim Laskar", bat: 0.27, bowl: 0.81, pace: true },
      { name: "Nilesh Saha", bat: 0.18, bowl: 0.84 },
      { name: "Bikram Thapa", bat: 0.13, bowl: 0.85, pace: true },
    ],
  },
};
