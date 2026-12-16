import type { MechanicsParams, Run, SpotId } from '../engine';
import type { ContractEvaluation, RegressionCheck } from '../sim/evaluate';
import type { PersonaId } from '../sim/personas';
import type { TuneSearchResult } from '../sim/tune';
import type { GhostMetrics } from '../sim/types';
import type { RealDeathSummary } from '../sim/realPlayers';
import type { AfterVerdict } from './afterVerdict';

/** One candidate patch as shown in the Regression section. */
export interface CandidateSummary {
  round: number;
  patchName: string;
  passed: boolean;
  changeSize: number;
  averageSuccess: number;
  failedContracts: string[];
  regressions: RegressionCheck[];
  tune?: TuneSearchResult;
  selected: boolean;
}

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
  candidates: CandidateSummary[];
  beforeMetrics: Record<PersonaId, GhostMetrics>;
  afterMetrics: Record<PersonaId, GhostMetrics>;
  passed: boolean;
  changeSize: number;
  tune?: TuneSearchResult;
  afterVerdict: AfterVerdict;
  /** Deterministic replay of imported real deaths at the target spot (separate from synthetic ghosts). */
  realPlayers: RealDeathSummary;
  rounds: number;
  simulations: number;
  elapsedMs: number;
  /** Wall time spent waiting on Nexus API calls (ms). */
  aiMs: number;
  /** Wall time spent on local simulation/evaluation (ms). */
  simMs: number;
  spotId: SpotId;
}

export type FixAppliedState = 'none' | 'accepted' | 'reverted';
