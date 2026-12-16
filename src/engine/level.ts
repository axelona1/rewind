import { PLAYER_HEIGHT, TILE_SIZE } from './constants';

export type SpotId = 'late-gap' | 'long-gap' | 'low-ceiling' | 'dash-gap';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LevelSpot {
  id: SpotId;
  label: string;
  trigger: Rect;
}

export interface Level {
  id: string;
  name: string;
  tileSize: number;
  columns: number;
  rows: number;
  pixelWidth: number;
  pixelHeight: number;
  tiles: readonly string[];
  start: { x: number; y: number };
  goal: Rect;
  spots: readonly LevelSpot[];
}

const COLUMNS = 32;
const ROWS = 18;

const TILES: readonly string[] = [
  '................#######.........',
  '................#######.........',
  '................#######.........',
  '................#######.........',
  '................#######.........',
  '................#######.........',
  '................#######.........',
  '......................#.........',
  '......................#.........',
  '......................#.........',
  '......................#.........',
  '...............#.......#######..',
  '...............#................',
  '###...####.....#.....##.........',
  '###...####.....#.....##.........',
  '###...####.....#.....##.........',
  '###...####.....#.....##.......##',
  '###...####.....#.....##.......##',
];

const SPOTS: readonly LevelSpot[] = [
  {
    id: 'late-gap',
    label: 'Late gap',
    trigger: { x: 90, y: 330, width: 90, height: 290 },
  },
  {
    id: 'long-gap',
    label: 'Long gap',
    trigger: { x: 300, y: 330, width: 150, height: 290 },
  },
  {
    id: 'low-ceiling',
    label: 'Low ceiling',
    trigger: { x: 480, y: 210, width: 150, height: 410 },
  },
  {
    id: 'dash-gap',
    label: 'Dash gap',
    trigger: { x: 690, y: 330, width: 210, height: 290 },
  },
];

/**
 * Single-screen level: 32 x 18 tiles of 30 px = 960 x 540.
 *
 * Route, left to right:
 *   start (cols 0-2) -> late-gap (3-5, 90 px pit) -> runway (6-9)
 *   -> long-gap (10-14, 150 px pit, lands on the 60 px raised pillar at col 15)
 *   -> low-ceiling gap (16-20, 150 px pit under a ceiling at y=210)
 *   -> landing + dash approach (21-22) -> dash-gap (23-29) -> goal (30-31).
 *
 * Default params:
 * - late-gap: pressing jump after walking off the ledge fails (coyote 0).
 * - long-gap: needs an almost full-height jump in a 7-frame window; landing
 *   is on the raised pillar at col 15 (top y=330).
 * - low-ceiling: the ceiling cuts the arc so only a late full jump lands on
 *   col 21; jumpVelocity ~10% higher hits the ceiling earlier and falls short.
 * - dash-gap: 210 px wide under a 1-tile ceiling, needs almost the whole
 *   132 px dash.
 */
export const LEVEL: Level = {
  id: 'first-light',
  name: 'First Light',
  tileSize: TILE_SIZE,
  columns: COLUMNS,
  rows: ROWS,
  pixelWidth: COLUMNS * TILE_SIZE,
  pixelHeight: ROWS * TILE_SIZE,
  tiles: TILES,
  start: { x: 36, y: 390 - PLAYER_HEIGHT },
  goal: { x: 930, y: 414, width: 18, height: 66 },
  spots: SPOTS,
};

export function tileAt(level: Level, col: number, row: number): boolean {
  if (col < 0 || col >= level.columns || row < 0 || row >= level.rows) {
    return false;
  }
  return level.tiles[row][col] === '#';
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

export function getSpotForRect(level: Level, rect: Rect): LevelSpot | undefined {
  return level.spots.find((spot) => rectsOverlap(spot.trigger, rect));
}
