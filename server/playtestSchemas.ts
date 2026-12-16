import { z } from 'zod';
import {
  MAX_NICKNAME_LENGTH,
  MAX_PLAYER_ID_LENGTH,
} from '../src/playtest/protocol.js';
import { formatZodIssues, spotIdSchema } from './schemas.js';

export const MAX_PLAYTEST_INPUT_FRAMES = 12_000;
export const MAX_PLAYTEST_EVENTS = 2_000;

const frameSchema = z.number().int().min(0).max(1_000_000);

export const playtestEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('left_ground'), frame: frameSchema, x: z.number().finite() }),
  z.object({ type: z.literal('jump_pressed'), frame: frameSchema }),
  z.object({ type: z.literal('jump_started'), frame: frameSchema }),
  z.object({ type: z.literal('landed'), frame: frameSchema }),
  z.object({ type: z.literal('dash_started'), frame: frameSchema }),
  z.object({
    type: z.literal('died'),
    frame: frameSchema,
    cause: z.literal('fall'),
    spotId: spotIdSchema.nullable(),
  }),
  z.object({ type: z.literal('reached_goal'), frame: frameSchema }),
]);

export const playtestRunSubmissionSchema = z
  .object({
    playerId: z
      .string()
      .trim()
      .min(8, 'playerId must be at least 8 characters')
      .max(MAX_PLAYER_ID_LENGTH, `playerId must be at most ${MAX_PLAYER_ID_LENGTH} characters`)
      .regex(/^[A-Za-z0-9_-]+$/, 'playerId may only contain letters, digits, _ and -'),
    nickname: z
      .string()
      .trim()
      .max(MAX_NICKNAME_LENGTH, `nickname must be at most ${MAX_NICKNAME_LENGTH} characters`)
      .optional(),
    levelId: z.string().trim().min(1).max(64),
    inputs: z
      .array(z.number().int().min(0).max(15))
      .min(1)
      .max(MAX_PLAYTEST_INPUT_FRAMES),
    events: z.array(playtestEventSchema).max(MAX_PLAYTEST_EVENTS),
    result: z.enum(['died', 'goal']),
    spot: spotIdSchema.nullable(),
    paramsVersion: z.string().trim().min(1).max(64),
  })
  .superRefine((value, ctx) => {
    if (value.result === 'goal' && value.spot !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['spot'],
        message: 'spot must be null when result is goal',
      });
    }
    if (value.result === 'died' && value.spot === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['spot'],
        message: 'spot is required when result is died',
      });
    }
  });

export type ValidPlaytestRunSubmission = z.infer<typeof playtestRunSubmissionSchema>;

export function validatePlaytestRunSubmission(
  value: unknown,
): { ok: true; data: ValidPlaytestRunSubmission } | { ok: false; details: string } {
  const parsed = playtestRunSubmissionSchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, details: formatZodIssues(parsed.error) };
  }
  const data = parsed.data;
  return {
    ok: true,
    data: {
      ...data,
      ...(data.nickname ? { nickname: data.nickname } : { nickname: undefined }),
    },
  };
}
