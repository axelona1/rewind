import {
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  TILE_SIZE,
  getSpotForRect,
  tileAt,
  type Level,
  type SimState,
  type SpotId,
} from '../engine';
import type { DeathHeatmap } from '../sim/heatmap';
import type { TimingWindow } from '../sim/types';
import { STAGE_HEIGHT, STAGE_WIDTH } from './stage';

const FONT_UI = '"Segoe UI", system-ui, sans-serif';
const FONT_MONO = 'Consolas, "Cascadia Mono", "Courier New", monospace';

const COLOR = {
  bgTop: '#070b12',
  bgMid: '#0b1420',
  bgBottom: '#04070c',
  cyan: '#22e6ff',
  cyanRgb: '34, 230, 255',
  coral: '#ff7a6b',
  coralRgb: '255, 122, 107',
  mint: '#5ef2b0',
  mintRgb: '94, 242, 176',
  amber: '#f5c451',
  text: '#e8f1f6',
  muted: 'rgba(142, 160, 174, 0.9)',
} as const;

const SPLIT_WORLD_HEIGHT = 300;
const MAX_GHOST_TRAILS = 30;

export interface ReplayInfo {
  frame: number;
  totalFrames: number;
}

export interface InspectInfo {
  frame: number;
  deathFrame: number;
}

export interface TrailPoint {
  x: number;
  y: number;
}

export interface GhostTrail {
  trail: readonly TrailPoint[];
  success: boolean;
  offset?: number;
}

export interface RenderOptions {
  /** Present while the stage is showing a recorded Run replay. */
  replay?: ReplayInfo;
  /** Present while scrubbing a dead Run on the death timeline. */
  inspect?: InspectInfo;
  /** Faint path of the player up to the inspected frame (player centers). */
  trail?: readonly TrailPoint[];
  /** Up to 30 translucent ghost trails from the debug simulation. */
  ghosts?: readonly GhostTrail[];
  /** Death heatmap: soft coral blobs where average ghosts die across all spots. */
  heatmap?: DeathHeatmap | null;
  /** Used inside split panes: draw the world only, without debug/banners. */
  compact?: boolean;
  /** Key for renderer-only particle state (main stage vs split panes). */
  effectsKey?: string;
}

export interface SplitPaneStats {
  label: string;
  accent: string;
  subtitle?: string;
  statusText: string;
  /** Extra honest line under the status (used when AFTER exact inputs still fall). */
  detailText?: string;
  successByPersona: ReadonlyArray<{ label: string; rate: number }>;
  timingWindow: TimingWindow;
}

export interface SplitRenderOptions {
  frame: number;
  totalFrames: number;
  beforeState: SimState;
  afterState: SimState;
  before: SplitPaneStats;
  after: SplitPaneStats;
  /** Up to 30 ghost trails per half (coral failures, mint successes). */
  beforeGhosts?: readonly GhostTrail[];
  afterGhosts?: readonly GhostTrail[];
  /** Death heatmaps per half so BEFORE/AFTER death clusters compare at a glance. */
  beforeHeatmap?: DeathHeatmap | null;
  afterHeatmap?: DeathHeatmap | null;
  spotId?: SpotId | null;
  /** 0..1 opening transition progress. */
  transition?: number;
}

interface RectPx {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Camera {
  x: number;
  y: number;
  width: number;
  height: number;
}

type ParticleTone = 'cyan' | 'mint' | 'white';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  tone: ParticleTone;
  gravity: number;
}

interface FxState {
  prev: SimState | null;
  particles: Particle[];
  camera: Camera | null;
  cameraInitialized: boolean;
}

const MAX_PARTICLES = 90;
const fxStates = new Map<string, FxState>();

const SPOT_CAMERA: Record<SpotId, { cx: number; cy: number; height: number }> = {
  'late-gap': { cx: 135, cy: 430, height: 185 },
  'long-gap': { cx: 375, cy: 405, height: 185 },
  'low-ceiling': { cx: 555, cy: 330, height: 240 },
  'dash-gap': { cx: 795, cy: 425, height: 210 },
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/** Deterministic pseudo-random in [0, 1) for background/particle placement. */
function hash01(n: number): number {
  const value = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function rgba(rgb: string, alpha: number): string {
  return `rgba(${rgb}, ${alpha})`;
}

function getFxState(key: string): FxState {
  let state = fxStates.get(key);
  if (!state) {
    state = { prev: null, particles: [], camera: null, cameraInitialized: false };
    fxStates.set(key, state);
  }
  return state;
}

function pushParticle(state: FxState, particle: Particle): void {
  state.particles.push(particle);
  if (state.particles.length > MAX_PARTICLES) {
    state.particles.splice(0, state.particles.length - MAX_PARTICLES);
  }
}

function spawnJumpParticles(state: FxState, sim: SimState): void {
  const footX = sim.x + PLAYER_WIDTH / 2;
  const footY = sim.y + PLAYER_HEIGHT;
  const count = 12;
  for (let index = 0; index < count; index += 1) {
    const angle = Math.PI / 2 + (hash01(sim.frame * 17 + index) - 0.5) * 1.7;
    const speed = 0.5 + hash01(sim.frame * 31 + index + 5) * 1.5;
    const maxLife = 14 + Math.floor(hash01(index * 13 + 7) * 10);
    pushParticle(state, {
      x: footX + (hash01(index + 2) - 0.5) * PLAYER_WIDTH * 0.8,
      y: footY - 1,
      vx: Math.cos(angle) * speed,
      vy: Math.abs(Math.sin(angle)) * speed * 0.75 + 0.2,
      life: maxLife,
      maxLife,
      size: 1.3 + hash01(index * 7 + 1) * 1.5,
      tone: index % 3 === 0 ? 'white' : 'cyan',
      gravity: 0.03,
    });
  }
}

function spawnLandingParticles(state: FxState, sim: SimState): void {
  const footX = sim.x + PLAYER_WIDTH / 2;
  const footY = sim.y + PLAYER_HEIGHT;
  const count = 16;
  for (let index = 0; index < count; index += 1) {
    const side = index % 2 === 0 ? 1 : -1;
    const spread = hash01(sim.frame * 11 + index * 3);
    const speed = 0.8 + spread * 1.7;
    const maxLife = 16 + Math.floor(hash01(index * 19 + 4) * 12);
    pushParticle(state, {
      x: footX + side * (hash01(index + 9) * PLAYER_WIDTH * 0.55),
      y: footY - 1,
      vx: side * speed,
      vy: -0.25 - hash01(index * 5 + 2) * 0.7,
      life: maxLife,
      maxLife,
      size: 1.4 + hash01(index * 3 + 8) * 1.6,
      tone: index % 4 === 0 ? 'mint' : index % 3 === 0 ? 'white' : 'cyan',
      gravity: 0.055,
    });
  }
}

/** Renderer-only particle effects driven by consecutive simulation frames. */
function updateFx(key: string, sim: SimState): Particle[] {
  const fx = getFxState(key);
  const prev = fx.prev;
  const advanced = prev !== null && sim.frame === prev.frame + 1;

  if (prev && sim.frame < prev.frame) {
    fx.particles = [];
  } else if (prev && sim.frame - prev.frame > 8) {
    fx.particles = [];
  } else if (advanced && prev) {
    if (prev.status === 'running' && sim.status === 'running') {
      if (!prev.grounded && sim.grounded) {
        spawnLandingParticles(fx, sim);
      }
      if (prev.vy >= -0.05 && sim.vy < -1.5) {
        spawnJumpParticles(fx, sim);
      }
    }
  }

  const dt = prev ? clamp(sim.frame - prev.frame, 0, 4) : 0;
  if (dt > 0) {
    const next: Particle[] = [];
    for (const particle of fx.particles) {
      particle.life -= dt;
      if (particle.life <= 0) {
        continue;
      }
      particle.vy += particle.gravity * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      next.push(particle);
    }
    fx.particles = next;
  }

  fx.prev = sim;
  return fx.particles;
}

function drawParticles(ctx: CanvasRenderingContext2D, particles: readonly Particle[]): void {
  if (particles.length === 0) {
    return;
  }
  ctx.save();
  for (const particle of particles) {
    const alpha = clamp(particle.life / particle.maxLife, 0, 1);
    const rgb =
      particle.tone === 'mint'
        ? COLOR.mintRgb
        : particle.tone === 'white'
          ? '235, 250, 255'
          : COLOR.cyanRgb;
    ctx.fillStyle = rgba(rgb, alpha * 0.75);
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size * (0.55 + alpha * 0.55), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Sizes the stage canvas to 960x540 and returns its 2D context.
 * The renderer draws from SimState; particle/camera state is visual-only.
 */
export function setupStageCanvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  canvas.width = STAGE_WIDTH;
  canvas.height = STAGE_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable');
  }

  return ctx;
}

export function renderGame(
  ctx: CanvasRenderingContext2D,
  state: SimState,
  level: Level,
  options: RenderOptions = {},
): void {
  const activeSpot = getSpotForRect(level, {
    x: state.x,
    y: state.y,
    width: PLAYER_WIDTH,
    height: PLAYER_HEIGHT,
  });
  const particles = updateFx(options.effectsKey ?? 'main', state);

  drawNightForest(
    ctx,
    { x: 0, y: 0, w: STAGE_WIDTH, h: STAGE_HEIGHT },
    null,
    state.frame,
  );
  drawSpotLabels(ctx, level, activeSpot?.id);
  drawTiles(ctx, level);
  drawGoal(ctx, level, state.status === 'won');
  if (options.heatmap) {
    drawDeathHeatmap(ctx, options.heatmap);
  }
  if (options.ghosts && options.ghosts.length > 0) {
    drawGhostTrails(ctx, options.ghosts);
  }
  if (options.trail && options.trail.length > 1) {
    drawTrail(ctx, options.trail);
  }
  drawParticles(ctx, particles);
  if (state.status !== 'dead') {
    drawPlayer(ctx, state);
  }
  if (!options.compact) {
    drawDebugOverlay(ctx, state);
    if (options.heatmap) {
      drawHeatmapCaption(ctx, options.heatmap);
    }
    drawControlsHint(ctx, options.replay ? 'replay' : options.inspect ? 'inspect' : 'live');
    if (options.replay) {
      drawReplayBadge(ctx, options.replay);
    }
    if (options.inspect) {
      drawInspectBadge(ctx, options.inspect);
    }

    if (state.status !== 'running') {
      drawBanner(ctx, state.status, Boolean(options.inspect));
    }
  }
}

/* --------------------------------------------------------------------------
 * Night forest background (layered parallax silhouettes)
 * ------------------------------------------------------------------------ */

function drawPine(
  ctx: CanvasRenderingContext2D,
  x: number,
  baseY: number,
  height: number,
  color: string,
): void {
  const width = height * 0.42;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, baseY - height);
  ctx.lineTo(x + width * 0.5, baseY - height * 0.55);
  ctx.lineTo(x + width * 0.26, baseY - height * 0.55);
  ctx.lineTo(x + width * 0.78, baseY - height * 0.24);
  ctx.lineTo(x + width * 0.4, baseY - height * 0.24);
  ctx.lineTo(x + width, baseY);
  ctx.lineTo(x - width, baseY);
  ctx.lineTo(x - width * 0.4, baseY - height * 0.24);
  ctx.lineTo(x - width * 0.78, baseY - height * 0.24);
  ctx.lineTo(x - width * 0.26, baseY - height * 0.55);
  ctx.lineTo(x - width * 0.5, baseY - height * 0.55);
  ctx.closePath();
  ctx.fill();
}

function drawNightForest(
  ctx: CanvasRenderingContext2D,
  rect: RectPx,
  camera: Camera | null,
  frame: number,
): void {
  const camX = camera ? camera.x : 0;
  const camY = camera ? camera.y : 0;
  const zoom = camera ? clamp(320 / camera.width, 0.78, 1.25) : 1;

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();

  // Sky gradient.
  const sky = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
  sky.addColorStop(0, COLOR.bgTop);
  sky.addColorStop(0.55, COLOR.bgMid);
  sky.addColorStop(1, COLOR.bgBottom);
  ctx.fillStyle = sky;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  // Moon / cold haze.
  const moonX = rect.x + rect.w * 0.78 - camX * 0.015;
  const moonY = rect.y + rect.h * 0.17 - camY * 0.015;
  const moonGlow = ctx.createRadialGradient(
    moonX,
    moonY,
    2,
    moonX,
    moonY,
    rect.h * 0.42,
  );
  moonGlow.addColorStop(0, 'rgba(180, 235, 255, 0.16)');
  moonGlow.addColorStop(0.35, 'rgba(34, 230, 255, 0.07)');
  moonGlow.addColorStop(1, 'rgba(34, 230, 255, 0)');
  ctx.fillStyle = moonGlow;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  ctx.fillStyle = 'rgba(214, 238, 250, 0.14)';
  ctx.beginPath();
  ctx.arc(moonX, moonY, Math.max(16, rect.h * 0.045), 0, Math.PI * 2);
  ctx.fill();

  // Stars with tiny twinkle.
  const starWrap = rect.w * 1.16;
  for (let index = 0; index < 64; index += 1) {
    const baseX = hash01(index + 1) * starWrap;
    const x = rect.x + mod(baseX - camX * 0.035, starWrap) - rect.w * 0.08;
    const y = rect.y + hash01(index + 101) * rect.h * 0.56;
    const twinkle = 0.55 + 0.45 * Math.sin(frame * 0.025 + index * 1.7);
    const alpha = (0.1 + hash01(index + 201) * 0.4) * twinkle;
    ctx.fillStyle = `rgba(214, 240, 255, ${alpha.toFixed(3)})`;
    const size = hash01(index + 301) > 0.86 ? 1.8 : 1.1;
    ctx.fillRect(x, y, size, size);
  }

  // Far ridge.
  ctx.fillStyle = '#0a141f';
  ctx.beginPath();
  ctx.moveTo(rect.x, rect.y + rect.h);
  for (let x = 0; x <= rect.w + 16; x += 16) {
    const worldX = x + camX * 0.12;
    const y =
      rect.y +
      rect.h * 0.63 +
      Math.sin(worldX * 0.011) * 16 * zoom +
      Math.sin(worldX * 0.023 + 1.7) * 8 * zoom;
    ctx.lineTo(rect.x + x, y);
  }
  ctx.lineTo(rect.x + rect.w, rect.y + rect.h);
  ctx.closePath();
  ctx.fill();

  // Mid ridge.
  ctx.fillStyle = '#08111a';
  ctx.beginPath();
  ctx.moveTo(rect.x, rect.y + rect.h);
  for (let x = 0; x <= rect.w + 18; x += 18) {
    const worldX = x + camX * 0.22;
    const y =
      rect.y +
      rect.h * 0.72 +
      Math.sin(worldX * 0.016 + 2.4) * 11 * zoom +
      Math.sin(worldX * 0.031) * 5 * zoom;
    ctx.lineTo(rect.x + x, y);
  }
  ctx.lineTo(rect.x + rect.w, rect.y + rect.h);
  ctx.closePath();
  ctx.fill();

  // Far pine line.
  const farSpacing = 54 * zoom;
  const farBase = rect.y + rect.h * 0.79;
  const farWrap = rect.w + farSpacing * 2;
  const farCount = Math.ceil(farWrap / farSpacing);
  for (let index = 0; index < farCount; index += 1) {
    const x =
      rect.x +
      mod(index * farSpacing - camX * 0.3 * zoom, farWrap) -
      farSpacing;
    const height = (46 + hash01(index + 11) * 44) * zoom;
    const shade = index % 2 === 0 ? '#0a1722' : '#0b1a26';
    drawPine(ctx, x, farBase + hash01(index + 31) * 12 * zoom, height, shade);
  }

  // Mist band at the tree line.
  const mist = ctx.createLinearGradient(0, rect.y + rect.h * 0.58, 0, rect.y + rect.h * 0.9);
  mist.addColorStop(0, 'rgba(34, 230, 255, 0)');
  mist.addColorStop(0.45, 'rgba(34, 230, 255, 0.045)');
  mist.addColorStop(1, 'rgba(34, 230, 255, 0)');
  ctx.fillStyle = mist;
  ctx.fillRect(rect.x, rect.y + rect.h * 0.55, rect.w, rect.h * 0.4);

  // Near pines framing the scene.
  const nearSpacing = 148 * zoom;
  const nearBase = rect.y + rect.h * 1.02;
  const nearWrap = rect.w + nearSpacing * 2;
  const nearCount = Math.ceil(nearWrap / nearSpacing);
  for (let index = 0; index < nearCount; index += 1) {
    const x =
      rect.x +
      mod(index * nearSpacing + 37 * zoom - camX * 0.52 * zoom, nearWrap) -
      nearSpacing;
    const height = (128 + hash01(index + 61) * 92) * zoom;
    drawPine(ctx, x, nearBase, height, '#04090f');
    if (index % 2 === 0) {
      drawPine(ctx, x + 34 * zoom, nearBase + 8, height * 0.72, '#050b12');
    }
  }

  // Fireflies.
  for (let index = 0; index < 14; index += 1) {
    const wrap = rect.w * 1.1;
    const x =
      rect.x +
      mod(hash01(index + 401) * wrap - camX * 0.36, wrap) -
      rect.w * 0.05;
    const y =
      rect.y +
      rect.h * (0.42 + hash01(index + 451) * 0.34) +
      Math.sin(frame * 0.03 + index * 2.1) * 5;
    const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(frame * 0.045 + index * 1.3));
    const rgb = index % 4 === 0 ? COLOR.mintRgb : COLOR.cyanRgb;
    ctx.fillStyle = rgba(rgb, 0.12 * pulse);
    ctx.beginPath();
    ctx.arc(x, y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(rgb, 0.5 * pulse);
    ctx.beginPath();
    ctx.arc(x, y, 1.15, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/* --------------------------------------------------------------------------
 * World elements
 * ------------------------------------------------------------------------ */

function drawSpotLabels(
  ctx: CanvasRenderingContext2D,
  level: Level,
  activeSpotId: SpotId | undefined,
): void {
  ctx.save();
  ctx.font = `700 10px ${FONT_UI}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const spot of level.spots) {
    const active = spot.id === activeSpotId;
    const aboveOverhang = spot.id === 'low-ceiling' || spot.id === 'dash-gap';
    const centerX = spot.trigger.x + spot.trigger.width / 2;
    const labelY = aboveOverhang ? 226 : 348;

    ctx.fillStyle = active ? COLOR.cyan : 'rgba(138, 160, 173, 0.55)';
    ctx.fillText(spot.label.toUpperCase(), centerX, labelY);

    ctx.fillStyle = active ? rgba(COLOR.cyanRgb, 0.85) : 'rgba(138, 160, 173, 0.24)';
    ctx.fillRect(centerX - 10, labelY + 9, 20, 1);
  }
  ctx.restore();
}

function drawTiles(ctx: CanvasRenderingContext2D, level: Level): void {
  ctx.save();

  for (let row = 0; row < level.rows; row += 1) {
    for (let col = 0; col < level.columns; col += 1) {
      if (!tileAt(level, col, row)) {
        continue;
      }

      const x = col * TILE_SIZE;
      const y = row * TILE_SIZE;
      const isOverhang = row < 13;
      const exposedAbove = !tileAt(level, col, row - 1);
      const exposedBelow = !tileAt(level, col, row + 1);

      ctx.fillStyle = isOverhang ? '#0c1620' : '#101d29';
      ctx.fillRect(x, y, TILE_SIZE, TILE_SIZE);

      // Subtle stone facet.
      ctx.fillStyle = isOverhang ? 'rgba(255, 255, 255, 0.018)' : 'rgba(255, 255, 255, 0.028)';
      ctx.fillRect(x + 2, y + 2, TILE_SIZE - 4, TILE_SIZE - 4);

      ctx.strokeStyle = 'rgba(148, 197, 214, 0.055)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);

      if (exposedAbove) {
        // Mossy rim catches the cyan moonlight.
        ctx.fillStyle = isOverhang ? 'rgba(94, 242, 176, 0.18)' : '#2a8e9c';
        ctx.fillRect(x, y, TILE_SIZE, 3);
        if (!isOverhang) {
          ctx.fillStyle = 'rgba(94, 242, 176, 0.14)';
          ctx.fillRect(x, y + 3, TILE_SIZE, 2);
          // Deterministic moss tufts.
          const tuft = hash01(col * 7.3 + row * 3.1);
          if (tuft > 0.55) {
            ctx.fillStyle = 'rgba(94, 242, 176, 0.22)';
            ctx.fillRect(x + Math.floor(tuft * 20), y - 2, 2, 2);
          }
        }
      }

      if (exposedBelow) {
        ctx.fillStyle = rgba(COLOR.cyanRgb, 0.24);
        ctx.fillRect(x, y + TILE_SIZE - 2, TILE_SIZE, 2);
      }
    }
  }

  ctx.restore();
}

function drawGoal(ctx: CanvasRenderingContext2D, level: Level, reached: boolean): void {
  const { x, y, width, height } = level.goal;
  const centerX = x + width / 2;
  const centerY = y + height / 2;

  ctx.save();

  const glow = ctx.createRadialGradient(centerX, centerY, 2, centerX, centerY, 68);
  glow.addColorStop(0, reached ? 'rgba(94, 242, 176, 0.52)' : 'rgba(94, 242, 176, 0.3)');
  glow.addColorStop(0.5, rgba(COLOR.cyanRgb, 0.12));
  glow.addColorStop(1, rgba(COLOR.cyanRgb, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(centerX - 72, centerY - 72, 144, 144);

  const body = ctx.createLinearGradient(0, y, 0, y + height);
  body.addColorStop(0, '#b6ffdf');
  body.addColorStop(1, COLOR.cyan);
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.roundRect(x - 3, y, width + 6, height, 10);
  ctx.fill();

  ctx.strokeStyle = 'rgba(235, 255, 248, 0.9)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x - 3, y, width + 6, height, 10);
  ctx.stroke();

  ctx.fillStyle = 'rgba(5, 13, 20, 0.8)';
  ctx.beginPath();
  ctx.roundRect(x + 3, y + 7, width - 6, height - 14, 6);
  ctx.fill();

  ctx.fillStyle = reached ? COLOR.mint : 'rgba(182, 255, 223, 0.92)';
  ctx.beginPath();
  ctx.moveTo(centerX, centerY - 11);
  ctx.lineTo(centerX + 6, centerY);
  ctx.lineTo(centerX, centerY + 11);
  ctx.lineTo(centerX - 6, centerY);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = COLOR.mint;
  ctx.font = `700 10px ${FONT_UI}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GOAL', centerX, y - 14);

  ctx.restore();
}

/** Soft coral blobs where ghosts died; denser cells glow brighter and larger. */
function drawDeathHeatmap(ctx: CanvasRenderingContext2D, heatmap: DeathHeatmap): void {
  if (heatmap.cells.length === 0) {
    return;
  }

  const maxCount = Math.max(1, heatmap.maxCellCount);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  for (const cell of heatmap.cells) {
    const weight = cell.count / maxCount;
    const radius = 18 + Math.sqrt(weight) * 34;
    const alpha = 0.14 + Math.pow(weight, 0.6) * 0.44;
    const blob = ctx.createRadialGradient(cell.x, cell.y, 0, cell.x, cell.y, radius);
    blob.addColorStop(0, rgba(COLOR.coralRgb, alpha));
    blob.addColorStop(0.4, rgba(COLOR.coralRgb, alpha * 0.5));
    blob.addColorStop(1, rgba(COLOR.coralRgb, 0));
    ctx.fillStyle = blob;
    ctx.beginPath();
    ctx.arc(cell.x, cell.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawHeatmapCaption(ctx: CanvasRenderingContext2D, heatmap: DeathHeatmap): void {
  ctx.save();
  ctx.font = `600 10px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255, 178, 168, 0.82)';
  ctx.fillText(
    `DEATH HEATMAP · ${heatmap.totalRuns} GHOSTS · ${heatmap.totalDeaths} DEATHS · SEED ${heatmap.seed}`,
    14,
    STAGE_HEIGHT - 16,
  );
  ctx.restore();
}

function drawSplitHeatmapCaption(
  ctx: CanvasRenderingContext2D,
  paneX: number,
  heatmap: DeathHeatmap | null | undefined,
): void {
  if (!heatmap) {
    return;
  }
  ctx.save();
  ctx.font = `600 9.5px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255, 178, 168, 0.82)';
  ctx.fillText(
    `HEATMAP · ${heatmap.totalDeaths} DEATHS · SEED ${heatmap.seed}`,
    paneX + 14,
    SPLIT_WORLD_HEIGHT - 34,
  );
  ctx.restore();
}

function drawGhostTrails(
  ctx: CanvasRenderingContext2D,
  ghosts: readonly GhostTrail[],
  soft = true,
): void {
  const count = Math.min(MAX_GHOST_TRAILS, ghosts.length);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let index = 0; index < count; index += 1) {
    const ghost = ghosts[index];
    const points = ghost.trail;
    if (points.length < 2) {
      continue;
    }

    const rgb = ghost.success ? COLOR.mintRgb : COLOR.coralRgb;
    const path = new Path2D();
    let started = false;
    let lastVisible: TrailPoint | null = null;
    for (const point of points) {
      if (point.y > 700) {
        started = false;
        continue;
      }
      if (!started) {
        path.moveTo(point.x, point.y);
        started = true;
      } else {
        path.lineTo(point.x, point.y);
      }
      lastVisible = point;
    }

    if (soft) {
      // Wide faint halo + crisp core: soft ghost trails.
      ctx.strokeStyle = rgba(rgb, ghost.success ? 0.075 : 0.06);
      ctx.lineWidth = 4.6;
      ctx.stroke(path);
      ctx.strokeStyle = rgba(rgb, ghost.success ? 0.34 : 0.27);
      ctx.lineWidth = 1.5;
      ctx.stroke(path);
    } else {
      ctx.strokeStyle = rgba(rgb, ghost.success ? 0.3 : 0.24);
      ctx.lineWidth = 1.4;
      ctx.stroke(path);
    }

    if (lastVisible) {
      ctx.fillStyle = rgba(rgb, ghost.success ? 0.16 : 0.12);
      ctx.strokeStyle = rgba(rgb, ghost.success ? 0.5 : 0.4);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(lastVisible.x, lastVisible.y, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawTrail(ctx: CanvasRenderingContext2D, trail: readonly TrailPoint[]): void {
  const lastIndex = trail.length - 1;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 1; i < trail.length; i += 1) {
    const from = trail[i - 1];
    const to = trail[i];
    if (to.y > STAGE_HEIGHT + 40) {
      break;
    }
    const progress = i / Math.max(1, lastIndex);
    ctx.strokeStyle = rgba(COLOR.cyanRgb, 0.05 + progress * 0.22);
    ctx.lineWidth = 1.4 + progress * 1.2;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }

  for (let i = 0; i < trail.length; i += 8) {
    const point = trail[i];
    if (point.y > STAGE_HEIGHT + 40) {
      break;
    }
    const progress = i / Math.max(1, lastIndex);
    ctx.fillStyle = rgba(COLOR.cyanRgb, 0.14 + progress * 0.34);
    ctx.beginPath();
    ctx.arc(point.x, point.y, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawPlayer(ctx: CanvasRenderingContext2D, state: SimState): void {
  const { x, y } = state;
  const centerX = x + PLAYER_WIDTH / 2;
  const centerY = y + PLAYER_HEIGHT / 2;
  const dashing = state.dashFramesRemaining > 0;
  const pulse = 0.9 + 0.1 * Math.sin(state.frame * 0.16);
  const bob = state.grounded ? Math.sin(state.frame * 0.14) * 0.8 : 0;

  ctx.save();

  if (dashing) {
    for (let i = 3; i >= 1; i -= 1) {
      ctx.fillStyle = rgba(COLOR.cyanRgb, 0.18 - i * 0.045);
      ctx.beginPath();
      ctx.arc(
        centerX - state.dashDir * i * 10,
        centerY + bob,
        8.5 - i * 1.1,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }

  // Soft outer glow.
  const glowRadius = dashing ? 56 : 46;
  const glow = ctx.createRadialGradient(
    centerX,
    centerY + bob,
    2,
    centerX,
    centerY + bob,
    glowRadius,
  );
  glow.addColorStop(0, rgba(COLOR.cyanRgb, (dashing ? 0.5 : 0.38) * pulse));
  glow.addColorStop(0.45, rgba(COLOR.cyanRgb, (dashing ? 0.22 : 0.14) * pulse));
  glow.addColorStop(1, rgba(COLOR.cyanRgb, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(centerX - glowRadius, centerY - glowRadius, glowRadius * 2, glowRadius * 2);

  // Wispy tail trailing opposite to movement.
  const tailX = centerX - clamp(state.vx, -2.5, 2.5) * 1.4;
  const tailY = centerY + 12 + clamp(state.vy, -4, 4) * 0.8;
  ctx.fillStyle = rgba(COLOR.cyanRgb, 0.28 * pulse);
  ctx.beginPath();
  ctx.moveTo(centerX - 5, centerY + 5);
  ctx.quadraticCurveTo(tailX - 3, tailY, tailX, tailY + 6);
  ctx.quadraticCurveTo(tailX + 4, tailY - 1, centerX + 5, centerY + 5);
  ctx.closePath();
  ctx.fill();

  // Spirit body: small glowing teardrop.
  ctx.save();
  ctx.translate(centerX, centerY + bob);
  ctx.shadowColor = rgba(COLOR.cyanRgb, 0.85);
  ctx.shadowBlur = 16;

  const body = ctx.createLinearGradient(0, -15, 0, 17);
  body.addColorStop(0, '#fbffff');
  body.addColorStop(0.5, '#b8f8ff');
  body.addColorStop(1, COLOR.cyan);
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, -15);
  ctx.bezierCurveTo(9, -15, 11.5, -5, 9.5, 3);
  ctx.bezierCurveTo(7.5, 10, 4.5, 13, 2, 17);
  ctx.bezierCurveTo(1, 13, -1, 13, -2, 17);
  ctx.bezierCurveTo(-4.5, 13, -7.5, 10, -9.5, 3);
  ctx.bezierCurveTo(-11.5, -5, -9, -15, 0, -15);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Highlight rim.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(centerX, centerY + bob - 1, 8.4, 12.8, 0, Math.PI * 1.05, Math.PI * 1.95);
  ctx.stroke();

  // Eyes.
  const eyeOffset = state.facing * 2;
  ctx.fillStyle = 'rgba(5, 18, 28, 0.82)';
  for (const eyeX of [centerX - 3.6 + eyeOffset, centerX + 3.6 + eyeOffset]) {
    ctx.beginPath();
    ctx.ellipse(eyeX, centerY + bob - 2.5, 1.5, 2.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  for (const eyeX of [centerX - 4.1 + eyeOffset, centerX + 3.1 + eyeOffset]) {
    ctx.beginPath();
    ctx.arc(eyeX, centerY + bob - 3.3, 0.55, 0, Math.PI * 2);
    ctx.fill();
  }

  // Tiny orbiting motes.
  for (let index = 0; index < 3; index += 1) {
    const angle = state.frame * 0.045 + index * 2.1;
    const orbit = 15 + Math.sin(state.frame * 0.08 + index) * 2;
    ctx.fillStyle = rgba(COLOR.mintRgb, 0.35 * pulse);
    ctx.beginPath();
    ctx.arc(
      centerX + Math.cos(angle) * orbit,
      centerY + bob + Math.sin(angle) * orbit * 0.75,
      1.2,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  ctx.restore();
}

/* --------------------------------------------------------------------------
 * HUD overlays
 * ------------------------------------------------------------------------ */

function drawDebugOverlay(ctx: CanvasRenderingContext2D, state: SimState): void {
  const mode =
    state.status === 'dead'
      ? 'DEAD'
      : state.status === 'won'
        ? 'WON'
        : state.dashFramesRemaining > 0
          ? 'DASH'
          : state.grounded
            ? 'GROUND'
            : 'AIR';

  const lines = [
    `FRAME ${state.frame}`,
    `POS   ${state.x.toFixed(1)}, ${state.y.toFixed(1)}`,
    `VEL   ${state.vx.toFixed(2)}, ${state.vy.toFixed(2)}`,
    `MODE  ${mode}`,
  ];

  const panelX = 12;
  const panelY = 12;
  const panelWidth = 198;
  const panelHeight = 88;

  ctx.save();
  ctx.fillStyle = 'rgba(8, 11, 15, 0.78)';
  ctx.strokeStyle = rgba(COLOR.cyanRgb, 0.22);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(panelX, panelY, panelWidth, panelHeight, 9);
  ctx.fill();
  ctx.stroke();

  ctx.font = `600 12px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  lines.forEach((line, index) => {
    ctx.fillStyle = index === 3 ? COLOR.cyan : '#d7e8f0';
    ctx.fillText(line, panelX + 12, panelY + 18 + index * 17);
  });

  ctx.restore();
}

function drawControlsHint(
  ctx: CanvasRenderingContext2D,
  mode: 'live' | 'replay' | 'inspect',
): void {
  const text =
    mode === 'replay'
      ? 'P replay again   ·   R exit replay'
      : mode === 'inspect'
        ? '← → scrub   ·   R restart   ·   P replay'
        : '← → move   ·   Z jump   ·   X dash   ·   R restart   ·   P replay';

  ctx.save();
  ctx.font = `600 11px ${FONT_UI}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(214, 232, 240, 0.55)';
  ctx.fillText(text, STAGE_WIDTH - 14, 24);
  ctx.restore();
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  label: string,
  frameText: string,
  accent: string,
  fill: string,
  border: string,
  textColor: string,
): void {
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  ctx.font = `800 12px ${FONT_UI}`;
  const labelWidth = ctx.measureText(label).width;
  ctx.font = `600 12px ${FONT_MONO}`;
  const frameWidth = ctx.measureText(frameText).width;

  const gap = 12;
  const paddingX = 14;
  const height = 28;
  const width = paddingX * 2 + labelWidth + gap + frameWidth;
  const x = (STAGE_WIDTH - width) / 2;
  const y = 12;

  ctx.fillStyle = fill;
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 14);
  ctx.fill();
  ctx.stroke();

  const textY = y + height / 2 + 0.5;
  ctx.font = `800 12px ${FONT_UI}`;
  ctx.fillStyle = accent;
  ctx.fillText(label, x + paddingX, textY);

  ctx.font = `600 12px ${FONT_MONO}`;
  ctx.fillStyle = textColor;
  ctx.fillText(frameText, x + paddingX + labelWidth + gap, textY);

  ctx.restore();
}

function drawReplayBadge(ctx: CanvasRenderingContext2D, replay: ReplayInfo): void {
  drawBadge(
    ctx,
    'REPLAY',
    `FRAME ${replay.frame} / ${replay.totalFrames}`,
    COLOR.coral,
    'rgba(22, 10, 10, 0.85)',
    rgba(COLOR.coralRgb, 0.7),
    '#ffe9e5',
  );
}

function drawInspectBadge(ctx: CanvasRenderingContext2D, inspect: InspectInfo): void {
  drawBadge(
    ctx,
    'DEATH REVIEW',
    `FRAME ${inspect.frame} / ${inspect.deathFrame}`,
    COLOR.cyan,
    'rgba(7, 14, 20, 0.86)',
    rgba(COLOR.cyanRgb, 0.6),
    '#d7eef5',
  );
}

/* --------------------------------------------------------------------------
 * Split BEFORE/AFTER replay (zoomed camera on the death spot)
 * ------------------------------------------------------------------------ */

function splitCameraTarget(
  level: Level,
  spotId: SpotId | null | undefined,
  state: SimState,
  aspect: number,
): Camera {
  const hint = spotId ? SPOT_CAMERA[spotId] : null;
  const height = hint?.height ?? 220;
  const width = height * aspect;
  let cx = hint?.cx ?? state.x + PLAYER_WIDTH / 2;
  let cy = hint?.cy ?? state.y + PLAYER_HEIGHT / 2;
  let x = cx - width / 2;
  let y = cy - height / 2;

  // Keep the spirit inside the zoomed frame without losing the death spot.
  const px = state.x + PLAYER_WIDTH / 2;
  const py = state.y + PLAYER_HEIGHT / 2;
  const marginX = width * 0.2;
  const marginY = height * 0.24;
  if (px < x + marginX) {
    x = px - marginX;
  }
  if (px > x + width - marginX) {
    x = px - (width - marginX);
  }
  if (py < y + marginY) {
    y = py - marginY;
  }
  if (py > y + height - marginY) {
    y = py - (height - marginY);
  }

  x = clamp(x, -44, Math.max(-44, level.pixelWidth - width + 44));
  y = clamp(y, -24, Math.max(-24, level.pixelHeight + 28 - height));
  cx = x + width / 2;
  cy = y + height / 2;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

function smoothCamera(key: string, target: Camera, sim: SimState): Camera {
  const fx = getFxState(key);
  const prevFrame = fx.prev ? fx.prev.frame : -1;
  if (!fx.camera || !fx.cameraInitialized || prevFrame < 0 || sim.frame < prevFrame) {
    fx.camera = { ...target };
    fx.cameraInitialized = true;
    fx.prev = sim;
    return fx.camera;
  }
  const dt = clamp(sim.frame - prevFrame, 0, 4);
  const t = dt > 0 ? clamp(0.38 * dt, 0.38, 0.8) : 1;
  fx.camera = {
    x: fx.camera.x + (target.x - fx.camera.x) * t,
    y: fx.camera.y + (target.y - fx.camera.y) * t,
    width: fx.camera.width + (target.width - fx.camera.width) * t,
    height: fx.camera.height + (target.height - fx.camera.height) * t,
  };
  fx.prev = sim;
  return fx.camera;
}

function drawSplitPaneWorld(
  ctx: CanvasRenderingContext2D,
  paneX: number,
  paneY: number,
  paneW: number,
  paneH: number,
  state: SimState,
  level: Level,
  camera: Camera,
  ghosts: readonly GhostTrail[],
  heatmap: DeathHeatmap | null | undefined,
  effectsKey: string,
  activeSpotId: SpotId | undefined,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(paneX, paneY, paneW, paneH);
  ctx.clip();

  // Background stays in screen space with parallax tied to the zoomed camera.
  drawNightForest(ctx, { x: paneX, y: paneY, w: paneW, h: paneH }, camera, state.frame);

  const particles = updateFx(effectsKey, state);

  const scaleX = paneW / camera.width;
  const scaleY = paneH / camera.height;
  ctx.translate(paneX, paneY);
  ctx.scale(scaleX, scaleY);
  ctx.translate(-camera.x, -camera.y);

  drawSpotLabels(ctx, level, activeSpotId);
  drawTiles(ctx, level);
  drawGoal(ctx, level, state.status === 'won');
  if (heatmap) {
    drawDeathHeatmap(ctx, heatmap);
  }
  if (ghosts.length > 0) {
    drawGhostTrails(ctx, ghosts, true);
  }
  drawParticles(ctx, particles);
  if (state.status !== 'dead') {
    drawPlayer(ctx, state);
  }

  ctx.restore();
}

function drawSplitPaneHeader(
  ctx: CanvasRenderingContext2D,
  paneX: number,
  stats: SplitPaneStats,
  frame: number,
  totalFrames: number,
  ghostCount: number,
): void {
  const halfWidth = STAGE_WIDTH / 2;

  ctx.save();

  // Accent strip at the bottom of the game view.
  ctx.fillStyle = stats.accent;
  ctx.globalAlpha = 0.8;
  ctx.fillRect(paneX, SPLIT_WORLD_HEIGHT - 3, halfWidth, 3);
  ctx.globalAlpha = 1;

  ctx.font = `800 12px ${FONT_UI}`;
  const labelWidth = ctx.measureText(stats.label).width;
  const badgeWidth = labelWidth + 22;
  const badgeX = paneX + 12;
  const badgeY = 10;
  const badgeHeight = 26;

  ctx.fillStyle = 'rgba(7, 11, 16, 0.86)';
  ctx.strokeStyle = stats.accent;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(badgeX, badgeY, badgeWidth, badgeHeight, 13);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = stats.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(stats.label, badgeX + 11, badgeY + badgeHeight / 2 + 0.5);

  if (stats.subtitle) {
    ctx.font = `600 10px ${FONT_UI}`;
    ctx.fillStyle = 'rgba(214, 232, 240, 0.72)';
    ctx.fillText(stats.subtitle, badgeX + badgeWidth + 10, badgeY + badgeHeight / 2 + 0.5);
  }

  ctx.font = `600 10px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(214, 232, 240, 0.66)';
  ctx.fillText(
    `FRAME ${frame} / ${totalFrames}`,
    paneX + halfWidth - 12,
    badgeY + badgeHeight / 2 + 0.5,
  );

  // Ghost trail legend (count + coral/mint meaning).
  const legendY = SPLIT_WORLD_HEIGHT - 17;
  ctx.textAlign = 'left';
  ctx.font = `600 9.5px ${FONT_MONO}`;
  ctx.fillStyle = 'rgba(214, 232, 240, 0.62)';
  const legend = `${ghostCount} GHOST TRAILS`;
  ctx.fillText(legend, paneX + 14, legendY);
  const legendWidth = ctx.measureText(legend).width;

  const dotX = paneX + 22 + legendWidth;
  ctx.fillStyle = rgba(COLOR.coralRgb, 0.85);
  ctx.beginPath();
  ctx.arc(dotX, legendY, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(214, 232, 240, 0.62)';
  ctx.fillText('fell', dotX + 7, legendY);

  const mintX = dotX + 34;
  ctx.fillStyle = rgba(COLOR.mintRgb, 0.85);
  ctx.beginPath();
  ctx.arc(mintX, legendY, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(214, 232, 240, 0.62)';
  ctx.fillText('cleared', mintX + 7, legendY);

  ctx.restore();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  let index = 0;

  while (index < words.length) {
    const word = words[index];
    const candidate = current ? `${current} ${word}` : word;
    if (!current || ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      index += 1;
      continue;
    }
    if (lines.length === maxLines - 1) {
      // Last allowed line: keep the remaining words, then ellipsize below.
      current = candidate;
      index += 1;
      continue;
    }
    lines.push(current);
    current = word;
    index += 1;
  }
  if (current) {
    lines.push(current);
  }

  const lastIndex = lines.length - 1;
  if (lastIndex >= 0 && ctx.measureText(lines[lastIndex]).width > maxWidth) {
    let clipped = lines[lastIndex];
    while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
      clipped = clipped.slice(0, -1);
    }
    lines[lastIndex] = `${clipped}…`;
  }
  return lines;
}

function drawSplitPaneStats(
  ctx: CanvasRenderingContext2D,
  paneX: number,
  stats: SplitPaneStats,
): void {
  const halfWidth = STAGE_WIDTH / 2;
  const top = SPLIT_WORLD_HEIGHT;

  ctx.save();

  // Pane status line.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `800 13px ${FONT_UI}`;
  ctx.fillStyle = stats.accent;
  ctx.fillText(stats.statusText, paneX + 18, top + 22);

  if (stats.subtitle) {
    ctx.font = `500 10.5px ${FONT_UI}`;
    ctx.fillStyle = COLOR.muted;
    ctx.fillText(stats.subtitle, paneX + 18, top + 39);
  }

  let contentTop = top + 58;
  if (stats.detailText) {
    ctx.font = `600 10px ${FONT_UI}`;
    ctx.fillStyle = stats.accent;
    const lines = wrapCanvasText(ctx, stats.detailText, halfWidth - 36, 2);
    lines.forEach((line, index) => {
      ctx.fillText(line, paneX + 18, top + 52 + index * 12);
    });
    contentTop = top + 52 + lines.length * 12 + 2;
  }

  // Success rate per persona.
  ctx.font = `700 9.5px ${FONT_UI}`;
  ctx.fillStyle = COLOR.muted;
  ctx.fillText('SUCCESS RATE · 300 GHOSTS PER PERSONA', paneX + 18, contentTop);

  stats.successByPersona.forEach((entry, index) => {
    const y = contentTop + 20 + index * 21;
    const rate = Math.max(0, Math.min(1, entry.rate));

    ctx.font = `600 12px ${FONT_UI}`;
    ctx.fillStyle = '#d7eef5';
    ctx.fillText(entry.label, paneX + 18, y);

    const barX = paneX + 100;
    const barWidth = 190;
    const barHeight = 9;
    ctx.fillStyle = 'rgba(148, 197, 214, 0.12)';
    ctx.beginPath();
    ctx.roundRect(barX, y - barHeight / 2, barWidth, barHeight, 4.5);
    ctx.fill();

    if (rate > 0) {
      ctx.fillStyle = stats.accent;
      ctx.globalAlpha = 0.92;
      ctx.beginPath();
      ctx.roundRect(barX, y - barHeight / 2, Math.max(3, barWidth * rate), barHeight, 4.5);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    ctx.font = `700 11.5px ${FONT_MONO}`;
    ctx.fillStyle = '#e6f1f5';
    ctx.fillText(`${(entry.rate * 100).toFixed(1)}%`, paneX + 304, y);
  });

  // Timing window in frames.
  const window = stats.timingWindow;
  const windowTop = contentTop + 84;
  ctx.font = `700 9.5px ${FONT_UI}`;
  ctx.fillStyle = COLOR.muted;
  ctx.fillText('TIMING WINDOW', paneX + 18, windowTop);

  let windowText = 'none (0 frames)';
  if (window.offsets.length > 0) {
    const first = window.offsets[0];
    const last = window.offsets[window.offsets.length - 1];
    windowText = `${window.width} frames (${first > 0 ? `+${first}` : first}..${
      last > 0 ? `+${last}` : last
    })`;
  }
  ctx.font = `600 12px ${FONT_MONO}`;
  ctx.fillStyle = '#e6f1f5';
  ctx.fillText(windowText, paneX + 18, windowTop + 17);

  const offsets = new Set(window.offsets);
  const stripX = paneX + 18;
  const stripY = windowTop + 27;
  const cellWidth = 10;
  const cellHeight = 12;
  for (let offset = -12; offset <= 12; offset += 1) {
    const cellX = stripX + (offset + 12) * cellWidth;
    const ok = offsets.has(offset);
    ctx.fillStyle = ok ? stats.accent : 'rgba(148, 197, 214, 0.12)';
    ctx.globalAlpha = ok ? 0.94 : 1;
    ctx.beginPath();
    ctx.roundRect(cellX, stripY, cellWidth - 1.5, cellHeight, 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  ctx.font = `600 9px ${FONT_MONO}`;
  ctx.fillStyle = 'rgba(138, 160, 173, 0.78)';
  ctx.textAlign = 'center';
  ctx.fillText('-12', stripX + 10, windowTop + 51);
  ctx.fillText('0', stripX + 12.5 * cellWidth, windowTop + 51);
  ctx.fillText('+12', stripX + 24.5 * cellWidth, windowTop + 51);
  ctx.textAlign = 'left';

  // Keep the pane's right edge visually separated.
  ctx.strokeStyle = 'rgba(148, 197, 214, 0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(paneX + halfWidth - 0.5, top);
  ctx.lineTo(paneX + halfWidth - 0.5, STAGE_HEIGHT);
  ctx.stroke();

  ctx.restore();
}

/** Render the BEFORE/AFTER split replay: two zoomed panes with per-persona stats. */
export function renderSplit(
  ctx: CanvasRenderingContext2D,
  level: Level,
  options: SplitRenderOptions,
): void {
  const halfWidth = STAGE_WIDTH / 2;
  const top = SPLIT_WORLD_HEIGHT;
  const rawTransition = clamp(options.transition ?? 1, 0, 1);
  const ease = 1 - Math.pow(1 - rawTransition, 3);
  const paneOffset = (1 - ease) * halfWidth * 0.6;

  ctx.save();
  const bottom = ctx.createLinearGradient(0, top, 0, STAGE_HEIGHT);
  bottom.addColorStop(0, '#0c1016');
  bottom.addColorStop(1, '#070a0f');
  ctx.fillStyle = bottom;
  ctx.fillRect(0, top, STAGE_WIDTH, STAGE_HEIGHT - top);
  ctx.restore();

  const aspect = halfWidth / top;
  const spotId = options.spotId ?? null;
  const beforeTarget = splitCameraTarget(level, spotId, options.beforeState, aspect);
  const afterTarget = splitCameraTarget(level, spotId, options.afterState, aspect);
  const beforeCamera = smoothCamera('split-before-cam', beforeTarget, options.beforeState);
  const afterCamera = smoothCamera('split-after-cam', afterTarget, options.afterState);

  // BEFORE pane slides in from the left; AFTER pane from the right.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, halfWidth, top);
  ctx.clip();
  drawSplitPaneWorld(
    ctx,
    -paneOffset,
    0,
    halfWidth,
    top,
    options.beforeState,
    level,
    beforeCamera,
    options.beforeGhosts ?? [],
    options.beforeHeatmap,
    'split-before',
    spotId ?? undefined,
  );
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(halfWidth, 0, halfWidth, top);
  ctx.clip();
  drawSplitPaneWorld(
    ctx,
    halfWidth + paneOffset,
    0,
    halfWidth,
    top,
    options.afterState,
    level,
    afterCamera,
    options.afterGhosts ?? [],
    options.afterHeatmap,
    'split-after',
    spotId ?? undefined,
  );
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = ease;
  ctx.strokeStyle = 'rgba(148, 197, 214, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(halfWidth - 0.5, 0);
  ctx.lineTo(halfWidth - 0.5, STAGE_HEIGHT);
  ctx.moveTo(0, top - 0.5);
  ctx.lineTo(STAGE_WIDTH, top - 0.5);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = ease;
  drawSplitPaneHeader(
    ctx,
    -paneOffset,
    options.before,
    options.frame,
    options.totalFrames,
    Math.min(MAX_GHOST_TRAILS, options.beforeGhosts?.length ?? 0),
  );
  drawSplitPaneHeader(
    ctx,
    halfWidth + paneOffset,
    options.after,
    options.frame,
    options.totalFrames,
    Math.min(MAX_GHOST_TRAILS, options.afterGhosts?.length ?? 0),
  );
  drawSplitHeatmapCaption(ctx, -paneOffset, options.beforeHeatmap);
  drawSplitHeatmapCaption(ctx, halfWidth + paneOffset, options.afterHeatmap);
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = ease;
  ctx.translate(0, (1 - ease) * 14);
  drawSplitPaneStats(ctx, 0, options.before);
  drawSplitPaneStats(ctx, halfWidth, options.after);
  ctx.restore();
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  status: 'dead' | 'won',
  inspecting = false,
): void {
  const won = status === 'won';
  const accent = won ? COLOR.mint : COLOR.coral;
  const title = won ? 'GOAL REACHED' : 'FELL INTO THE VOID';
  const subtitle = won
    ? 'Press R to run it again'
    : inspecting
      ? 'Scrub the timeline or press R to restart'
      : 'Press R to restart from the start';

  const width = 380;
  const height = 108;
  const x = (STAGE_WIDTH - width) / 2;
  const y = 216;
  const centerX = STAGE_WIDTH / 2;

  ctx.save();
  ctx.fillStyle = 'rgba(8, 11, 15, 0.9)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 14);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = accent;
  ctx.font = `800 22px ${FONT_UI}`;
  ctx.fillText(title, centerX, y + 40);

  ctx.fillStyle = 'rgba(214, 232, 240, 0.72)';
  ctx.font = `500 13px ${FONT_UI}`;
  ctx.fillText(subtitle, centerX, y + 74);

  ctx.restore();
}
