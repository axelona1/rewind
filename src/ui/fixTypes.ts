import type { MechanicsParams, Run, SpotId } from '../engine';
import type { ContractEvaluation, RegressionCheck } from '../sim/evaluate';
import type { PersonaId } from '../sim/personas';
import type { GhostMetrics } from '../sim/types';

/** Final result of one fix loop run, ready to render and replay. */
export interface FixOutcome {
  run: Run;
  request: string;
  diagnosis: string;
  feelTerms: string[];
  patchName: string;
  patchRationale: string;
  patchNotes: string;
  patchChanges: Record<string, number>;
  beforeParams: MechanicsParams;
  afterParams: MechanicsParams;
  contracts: ContractEvaluation[];
  regressions: RegressionCheck[];
  beforeMetrics: Record<PersonaId, GhostMetrics>;
  afterMetrics: Record<PersonaId, GhostMetrics>;
  passed: boolean;
  rounds: number;
  simulations: number;
  elapsedMs: number;
  spotId: SpotId;
}

export type FixAppliedState = 'none' | 'accepted' | 'reverted';
