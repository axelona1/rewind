import type { ChatMessage } from './fireworks';
import type {
  DiagnoseInput,
  ParamSpec,
  ProposeInput,
  RefineInput,
} from './schemas';

function userJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

const DIAGNOSE_SYSTEM_PROMPT = `You are the diagnosis step of REWIND, a platformer game-feel tuning tool.
Return ONLY a JSON object with this exact shape (no markdown, no prose):
{"diagnosis": string, "feelTerms": string[]}

Rules:
- Base the diagnosis strictly on the supplied measuredFacts, eventSummary, spotId, cause and params. Never invent measurements.
- diagnosis is a concise explanation in designer language (at most 35 words) of what happened and why it felt wrong.
- feelTerms are 2 to 4 short labels such as "floaty", "late jump", "unfair", "heavy".
- Return JSON only.`;

const PATCH_RULES = `Return ONLY a JSON object with this exact shape (no markdown, no prose):
{
  "patches": [
    {
      "name": string,
      "changes": { "<paramName>": number },
      "rationale": string,
      "tune"?: { "param": string, "direction": "up" | "down", "min": number, "max": number }
    },
    {
      "name": string,
      "changes": { "<paramName>": number },
      "rationale": string,
      "tune"?: { "param": string, "direction": "up" | "down", "min": number, "max": number }
    },
    {
      "name": string,
      "changes": { "<paramName>": number },
      "rationale": string,
      "tune"?: { "param": string, "direction": "up" | "down", "min": number, "max": number }
    }
  ],
  "contracts": [
    {
      "metric": "maxJumpHeight" | "successRate" | "timingWindow" | "timeToLand",
      "spotId"?: "late-gap" | "long-gap" | "low-ceiling" | "dash-gap",
      "persona"?: "novice" | "average" | "expert",
      "op": ">=" | "<=" | "within" | "maxDrop",
      "value": number,
      "tolerance"?: number
    }
  ],
  "patchNotes": string
}

Rules:
- Propose exactly 3 distinct patches. Each patch must change at least one parameter from the supplied paramSchema (either in changes or via tune). Never use a parameter name that is not in paramSchema.
- Every changed value must be finite and strictly inside that parameter's [min, max] range. Parameters marked integer:true must be integers. Never clamp values; choose valid values.
- A patch may include a "tune" block to mark ONE parameter (the knob) that a local simulator will calibrate exactly. You choose the knob, the direction and the search bounds; the simulator runs a bisection (at most 8 steps) between tune.min and tune.max, measuring the death spot's target contract metric with 300 seeded ghosts per step for the contract's persona (average by default), and replaces that parameter's value with the best value it finds. All other changes in the patch stay fixed.
- tune.param must be a parameter from paramSchema (ideally also present in changes as a starting value). tune.min and tune.max must be finite, inside that parameter's [min, max] range, with min <= max; for integer:true parameters both bounds must be integers. tune.direction is the way to move the knob from its current value toward the target band ("up" = increase the parameter, "down" = decrease it).
- Use tune whenever the request asks for a specific numeric band or precise calibration, especially success-rate bands such as "hard but fair: 60-70% success for average players". Put the exact target band in the contracts, pick the most relevant knob for the death spot, and let the simulator find the exact value instead of guessing it. Example: for dash-gap that is too easy, tune dashDistance or dashFrames with direction "down" and a min/max range spanning the transition, while the contracts say successRate >= 0.6 and successRate <= 0.7 for average.
- contracts must contain at least one contract.
- Contract metrics are limited to maxJumpHeight, successRate, timingWindow, timeToLand. Ops are limited to >=, <=, within, maxDrop.
- successRate values are fractions from 0 to 1 (for example 0.8, not 80). maxDrop values are fractions from 0 to 1. "within" requires a tolerance >= 0. timingWindow is in frames, maxJumpHeight is in pixels, timeToLand is in frames.
- Translate every plain-language constraint in the user's request into a contract. For example, "don't change jump height" or "keep the same height" requires a maxJumpHeight contract (prefer op "within" with a small tolerance around the baseline/default max jump height). Do not drop constraints.
- When the request names a success-rate band (for example "60-70% success for average players"), include both a successRate >= lower-bound and a successRate <= upper-bound contract for the death spot and that persona.
- Only add contracts that are implied by the request or protect existing behavior. Do not add timingWindow or timeToLand contracts unless the request explicitly mentions a timing window or landing time; protect existing behavior with maxJumpHeight and successRate contracts instead. Do not invent strict ceilings that conflict with crossing the death spot. For "floaty" requests, express the feel through parameter changes (for example gravityDown, apexHangFrames, jumpCut) while protecting maxJumpHeight and a successRate the death spot can still reach.
- Every contract must be realistically achievable by at least one of your 3 patches, and the death spot must still be crossable. Use baselineMetrics to calibrate successRate bounds instead of guessing impossible targets.
- Keep patch names to 2-4 words, each rationale to at most 15 words, and patchNotes to at most 30 words so responses stay fast.
- Use the diagnosis, baselineMetrics, params and paramSchema to make targeted fixes that address the request without breaking other spots or personas.
- Prefer the smallest change that satisfies the request: change as few parameters as possible and move each parameter as little as possible from its current value. REWIND ranks passing patches by change size, so oversized patches lose to minimal ones that also pass. The simulator's tuned value counts toward change size.
- Avoid extreme values near a parameter's min or max unless the request explicitly requires it. Making the game trivially easy is not a good fix.
- patchNotes explains the tradeoffs in designer language, not code.
- Return JSON only.`;

const PROPOSE_SYSTEM_PROMPT = `You are the patch-proposal step of REWIND, a platformer game-feel tuning tool.
${PATCH_RULES}`;

const REFINE_SYSTEM_PROMPT = `You are the refinement step of REWIND, a platformer game-feel tuning tool.
You receive the previous patches plus their simulation results (metrics per persona, failed contracts and regressions) and the current round.
Propose 3 improved patches that fix failed contracts and regressions. Do not repeat a failing patch unchanged. When a patch almost passes, adjust it minimally instead of starting over with a large change. Keep every constraint from the original request as a contract.
${PATCH_RULES}`;

export function buildDiagnoseMessages(input: DiagnoseInput): ChatMessage[] {
  return [
    { role: 'system', content: DIAGNOSE_SYSTEM_PROMPT },
    { role: 'user', content: userJson(input) },
  ];
}

export function buildProposeMessages(input: ProposeInput, paramSchema: ParamSpec[]): ChatMessage[] {
  return [
    { role: 'system', content: PROPOSE_SYSTEM_PROMPT },
    {
      role: 'user',
      content: userJson({
        request: input.request,
        diagnosis: input.diagnosis,
        spotId: input.spotId,
        params: input.params,
        paramSchema,
        baselineMetrics: input.baselineMetrics,
      }),
    },
  ];
}

export function buildRefineMessages(input: RefineInput, paramSchema: ParamSpec[]): ChatMessage[] {
  return [
    { role: 'system', content: REFINE_SYSTEM_PROMPT },
    {
      role: 'user',
      content: userJson({
        request: input.request,
        round: input.round,
        previousPatches: input.previousPatches,
        results: input.results,
        paramSchema,
      }),
    },
  ];
}
