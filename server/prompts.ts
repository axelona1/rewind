import type { ChatMessage } from './fireworks.js';
import type {
  DiagnoseInput,
  ParamSpec,
  ProposeInput,
  RefineInput,
} from './schemas.js';

function userJson(value: unknown, compact = false): string {
  return compact ? JSON.stringify(value) : JSON.stringify(value, null, 2);
}

const DIAGNOSE_SYSTEM_PROMPT = `You are the diagnosis step of REWIND, a platformer game-feel tuning tool.
Return ONLY a JSON object with this exact shape (no markdown, no prose):
{"diagnosis": string, "feelTerms": string[]}

Rules:
- Base the diagnosis strictly on the supplied measuredFacts, eventSummary, spotId, cause and params. Never invent measurements.
- diagnosis is a concise explanation in designer language (at most 30 words) of what happened and why it felt wrong.
- feelTerms are 2 to 4 short labels such as "floaty", "late jump", "unfair", "heavy".
- Return JSON only.`;

const DIAGNOSE_SYSTEM_PROMPT_SHORT = `REWIND diagnosis step. Return ONLY JSON {"diagnosis":string,"feelTerms":string[]}. Use only supplied facts. diagnosis <= 20 words, feelTerms 2-4 labels. JSON only.`;

const FEEL_DICTIONARY = `Feel dictionary (the server rejects responses missing the matching contract):
- "floaty": timeToLand must drop >=10% vs baselineMetrics.timeToLand: {"metric":"timeToLand","spotId":<deathSpot>,"op":"<=","value":<0.9 * baselineMetrics.timeToLand>}. If height must stay, also {"metric":"maxJumpHeight","op":"within","value":<baselineMetrics.maxJumpHeight>,"tolerance":2} (±2 px). Use real airtime fixes (raise gravityDown/maxFallSpeed; coordinate gravityUp + jumpVelocity to keep height), not coyote/jumpBuffer alone; lowering apexHang alone lowers height. In spot trials timeToLand includes the approach run, so also raise runAccel (up to 1.2) and keep a successRate floor (e.g. >= baseline - 0.08) so the gap stays crossable. Reliable long-gap pattern with height kept: set runAccel 1.2, maxFallSpeed 16-20, gravityUp 0.55 with jumpVelocity 11.5 (or 0.6 with 12.15, or 0.7 with 13.02), and tune gravityDown direction "up" with bounds 0.72..1.5; avoid patches that only change maxFallSpeed/gravityDown or set runAccel below 1.2.
- "heavy": timeToLand must increase above baselineMetrics.timeToLand: {"metric":"timeToLand","spotId":<deathSpot>,"op":">=","value":<above baseline>}.
- "late jumps feel unfair": late side of timing window must grow: {"metric":"timingWindow","spotId":<deathSpot>,"op":">=","value":<baselineMetrics.timingWindow.width + 1>} (e.g. coyoteFrames).
- "hard but fair": successRate band for the named persona (average if none): both >= lower and <= upper with that persona and death spot, exact request percentages as fractions (60-70% -> 0.6 and 0.7); use tune. For dash-gap 60-70% average, tune dashDistance direction "up" bounds 132..200 (0.5 steps hit around 167-191; tuning down near 131 jumps ~50%->~87% and misses).`;

const CONTRACT_SCHEMA = `"contracts": [{"metric": "maxJumpHeight" | "successRate" | "timingWindow" | "timeToLand", "spotId"?: "late-gap" | "long-gap" | "low-ceiling" | "dash-gap", "persona"?: "novice" | "average" | "expert", "op": ">=" | "<=" | "within" | "maxDrop", "value": number, "tolerance"?: number}]`;

const PATCH_RULES = `Return ONLY a JSON object with this exact shape (no markdown, no prose):
{
  "patches": [
    {"name": string, "changes": {"<paramName>": number}, "rationale": string, "tune"?: {"param": string, "direction": "up" | "down", "min": number, "max": number}},
    {"name": string, "changes": {"<paramName>": number}, "rationale": string, "tune"?: {"param": string, "direction": "up" | "down", "min": number, "max": number}},
    {"name": string, "changes": {"<paramName>": number}, "rationale": string, "tune"?: {"param": string, "direction": "up" | "down", "min": number, "max": number}}
  ],
  ${CONTRACT_SCHEMA},
  "patchNotes": string
}

Rules:
- Exactly 3 distinct patches. Each must change at least one parameter from paramSchema (in changes or tune). Never use a parameter outside paramSchema.
- Values must be finite and inside the parameter's [min, max]; integer:true params must be integers. Never clamp; choose valid values.
- Optional "tune" marks ONE knob for local bisection (max 8 steps, 300 ghosts/step, target = death-spot contract metric, persona average unless named): tune.param from paramSchema; tune.min/max inside the parameter range with min <= max (integers for integer:true); tune.direction moves the knob toward the target band. Non-integer tune candidates move in steps of at least 0.5.
- Use tune for precise bands, especially "hard but fair: 60-70% success for average players": put the exact band in contracts, pick the relevant knob and bounds, and let the simulator find the value.
- At least one contract. Metrics/ops limited to the schema above. successRate/maxDrop values are fractions 0..1; "within" requires tolerance >= 0; timingWindow/timeToLand are frames, maxJumpHeight is px.
- Translate every plain-language constraint into a contract. "don't change jump height" / "keep the same height" requires a maxJumpHeight contract (prefer op "within" around the baseline height).
- When a success-rate band is named (e.g. 60-70% for average), include both successRate >= lower and <= upper for that persona and death spot.
- Translate feel words using the dictionary:
${FEEL_DICTIONARY}
- Only add contracts implied by the request or protecting existing behavior. Every contract must be achievable by at least one patch and the death spot must stay crossable; use baselineMetrics to calibrate values. Do not add strict ceilings that conflict with crossing the death spot.
- Prefer the smallest change that satisfies the request: change as few params as possible and move each as little as possible (tuned values count). REWIND ranks passing patches by change size. Avoid extreme values near min/max unless required; making the game trivially easy is not a good fix.
- Keep patch names to 2-4 words, each rationale to at most 12 words, and patchNotes to at most 25 words so responses stay fast.
- Use the diagnosis, baselineMetrics, params and paramSchema to make targeted fixes that do not break other spots or personas.
- patchNotes explains tradeoffs in designer language, not code. Return JSON only.`;

const PATCH_RULES_SHORT = `Return ONLY JSON: {"patches":[3 x {"name":string,"changes":{param:number},"rationale":string,"tune"?:{"param":string,"direction":"up"|"down","min":number,"max":number}}],${CONTRACT_SCHEMA},"patchNotes":string}
Rules: 3 distinct patches; valid params from paramSchema inside [min,max] (integer:true -> integers); tune picks one knob for local bisection (non-integer steps >= 0.5); translate all constraints and feel words into contracts; prefer the smallest change; avoid extreme values and trivially easy fixes; rationale <= 10 words, patchNotes <= 20 words. No analysis; output JSON now.
${FEEL_DICTIONARY}`;

const PROPOSE_SYSTEM_PROMPT = `You are the patch-proposal step of REWIND, a platformer game-feel tuning tool.
${PATCH_RULES}`;

const PROPOSE_SYSTEM_PROMPT_SHORT = `REWIND patch-proposal step. Be terse.
${PATCH_RULES_SHORT}`;

const REFINE_SYSTEM_PROMPT = `You are the refinement step of REWIND, a platformer game-feel tuning tool.
You receive the previous patches plus their simulation results (metrics per persona, failed contracts and regressions) and the current round.
Propose 3 improved patches that fix failed contracts and regressions. Do not repeat a failing patch unchanged. When a patch almost passes, adjust it minimally instead of starting over. Keep every constraint from the original request as a contract.
${PATCH_RULES}`;

const REFINE_SYSTEM_PROMPT_SHORT = `REWIND refinement step. Fix failed contracts/regressions; do not repeat a failing patch unchanged; adjust minimally; keep all constraints. Be terse.
${PATCH_RULES_SHORT}`;

export function buildDiagnoseMessages(input: DiagnoseInput): ChatMessage[] {
  const compact = input.shortPrompt === true;
  const { shortPrompt: _shortPrompt, ...payload } = input;
  return [
    { role: 'system', content: compact ? DIAGNOSE_SYSTEM_PROMPT_SHORT : DIAGNOSE_SYSTEM_PROMPT },
    { role: 'user', content: userJson(payload, compact) },
  ];
}

export function buildProposeMessages(input: ProposeInput, paramSchema: ParamSpec[]): ChatMessage[] {
  const compact = input.shortPrompt === true;
  return [
    { role: 'system', content: compact ? PROPOSE_SYSTEM_PROMPT_SHORT : PROPOSE_SYSTEM_PROMPT },
    {
      role: 'user',
      content: userJson(
        {
          request: input.request,
          diagnosis: input.diagnosis,
          spotId: input.spotId,
          params: input.params,
          paramSchema,
          baselineMetrics: input.baselineMetrics,
        },
        compact,
      ),
    },
  ];
}

export function buildRefineMessages(input: RefineInput, paramSchema: ParamSpec[]): ChatMessage[] {
  const compact = input.shortPrompt === true;
  return [
    { role: 'system', content: compact ? REFINE_SYSTEM_PROMPT_SHORT : REFINE_SYSTEM_PROMPT },
    {
      role: 'user',
      content: userJson(
        {
          request: input.request,
          round: input.round,
          previousPatches: input.previousPatches,
          results: input.results,
          paramSchema,
          baselineMetrics: input.baselineMetrics,
        },
        compact,
      ),
    },
  ];
}
