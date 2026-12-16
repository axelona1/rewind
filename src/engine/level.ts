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
  '................................',
  '................................',
  '................................',
  '................................',
  '................................',
  '................................',
  '................................',
  '................................',
  '..................############..',
  '..................############..',
  '..................############..',
  '.......................#######..',
  '................................',
  '###...#################.........',
  '###...#################.........',
  '###...#################.........',
  '###...#################.......##',
  '###...#################.......##',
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
    trigger: { x: 270, y: 330, width: 120, height: 290 },
  },
  {
    id: 'low-ceiling',
    label: 'Low ceiling',
    trigger: { x: 540, y: 240, width: 150, height: 180 },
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
 *   start (cols 0-2) -> late-gap (3-5) -> landing (6-8) -> long-gap (9-12)
 *   -> floor + low-ceiling corridor (13-22) -> dash-gap (23-29) -> goal (30-31).
 *
 * Default params: the late gap cannot be jumped once you walk off the ledge
 * (coyoteFrames defaults to 0). The dash gap is 210 px wide (192 px to the
 * first landing overlap) under a 1-tile ceiling and needs almost the whole
 * 132 px dash.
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
