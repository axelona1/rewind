import { STAGE_HEIGHT, STAGE_WIDTH } from './stage';

const GRID_SIZE = 60;

/**
 * Sizes the stage canvas to 960x540 and paints the placeholder frame.
 * Game drawing will be added here once the engine exists.
 */
export function setupStageCanvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  canvas.width = STAGE_WIDTH;
  canvas.height = STAGE_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable');
  }

  drawStagePlaceholder(ctx);
  return ctx;
}

function drawStagePlaceholder(ctx: CanvasRenderingContext2D): void {
  const background = ctx.createLinearGradient(0, 0, 0, STAGE_HEIGHT);
  background.addColorStop(0, '#0b1524');
  background.addColorStop(1, '#070b12');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

  ctx.save();
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.06)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= STAGE_WIDTH; x += GRID_SIZE) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, STAGE_HEIGHT);
    ctx.stroke();
  }
  for (let y = 0; y <= STAGE_HEIGHT; y += GRID_SIZE) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(STAGE_WIDTH, y + 0.5);
    ctx.stroke();
  }
  ctx.restore();

  const glow = ctx.createRadialGradient(
    STAGE_WIDTH / 2,
    STAGE_HEIGHT / 2 - 20,
    0,
    STAGE_WIDTH / 2,
    STAGE_HEIGHT / 2 - 20,
    260,
  );
  glow.addColorStop(0, 'rgba(34, 211, 238, 0.14)');
  glow.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

  ctx.strokeStyle = 'rgba(148, 197, 214, 0.18)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, STAGE_WIDTH - 2, STAGE_HEIGHT - 2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#e6f6ff';
  ctx.font = '800 64px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('REWIND', STAGE_WIDTH / 2, STAGE_HEIGHT / 2 - 26);

  ctx.fillStyle = '#22d3ee';
  ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('PLAY IT. BREAK IT. FIX IT. PROVE IT.', STAGE_WIDTH / 2, STAGE_HEIGHT / 2 + 24);

  ctx.fillStyle = 'rgba(214, 232, 240, 0.55)';
  ctx.font = '500 14px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(
    'Canvas 2D ready · 960 × 540 · engine not wired yet',
    STAGE_WIDTH / 2,
    STAGE_HEIGHT / 2 + 60,
  );
}
