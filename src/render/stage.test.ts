import { describe, expect, it } from 'vitest';
import { STAGE_HEIGHT, STAGE_WIDTH } from './stage';

describe('stage', () => {
  it('uses a 960x540 canvas', () => {
    expect([STAGE_WIDTH, STAGE_HEIGHT]).toEqual([960, 540]);
  });
});
