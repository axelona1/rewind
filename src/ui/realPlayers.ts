import {
  DEFAULT_MECHANICS_PARAMS,
  LEVEL,
  type Run,
  type SpotId,
} from '../engine';
import type { GroupedRealRuns, StoredRealRun } from '../playtest/protocol';
import { ACCESS_CODE_HEADER, ACCESS_MESSAGE, getAccessCode } from './accessCode';
import { createButton } from './buttons';
import { RunStore } from './runStore';

export interface RealPlayersDialogOptions {
  runStore: RunStore;
  onTestsChanged?: () => void;
  fetchImpl?: typeof fetch;
}

export interface RealPlayersDialogHandle {
  element: HTMLDialogElement;
  open(): void;
  close(): void;
}

export function storedRealRunToRun(stored: StoredRealRun): Run {
  return {
    id: stored.id,
    levelId: stored.levelId,
    params: { ...DEFAULT_MECHANICS_PARAMS },
    inputs: [...stored.inputs],
    events: stored.events.map((event) => ({ ...event })),
    result: stored.result,
    ...(stored.result === 'died' && stored.spot ? { deathSpotId: stored.spot } : {}),
  };
}

function emptyGroupedRuns(): GroupedRealRuns {
  const bySpot = Object.fromEntries(
    LEVEL.spots.map((spot) => [spot.id, [] as StoredRealRun[]]),
  ) as Record<SpotId, StoredRealRun[]>;
  return {
    total: 0,
    players: 0,
    bySpot,
    goals: [],
    deathsBySpot: Object.fromEntries(
      LEVEL.spots.map((spot) => [spot.id, 0]),
    ) as Record<SpotId, number>,
  };
}

function normalizeGroupedRuns(value: unknown): GroupedRealRuns {
  const base = emptyGroupedRuns();
  if (typeof value !== 'object' || value === null) {
    return base;
  }
  const record = value as Partial<GroupedRealRuns>;
  const bySpot = { ...base.bySpot };
  for (const spot of LEVEL.spots) {
    const list = record.bySpot?.[spot.id];
    bySpot[spot.id] = Array.isArray(list) ? list : [];
  }
  const deathsBySpot = { ...base.deathsBySpot };
  for (const spot of LEVEL.spots) {
    deathsBySpot[spot.id] =
      typeof record.deathsBySpot?.[spot.id] === 'number'
        ? (record.deathsBySpot[spot.id] as number)
        : bySpot[spot.id].length;
  }
  return {
    total: typeof record.total === 'number' ? record.total : 0,
    players: typeof record.players === 'number' ? record.players : 0,
    bySpot,
    goals: Array.isArray(record.goals) ? record.goals : [],
    deathsBySpot,
  };
}

export function createRealPlayersDialog(
  options: RealPlayersDialogOptions,
): RealPlayersDialogHandle {
  const fetchImpl = options.fetchImpl ?? fetch;
  const store = options.runStore;

  const dialog = document.createElement('dialog');
  dialog.className = 'about-dialog real-players-dialog';
  dialog.dataset.role = 'real-players-dialog';
  dialog.setAttribute('aria-labelledby', 'real-players-title');

  const inner = document.createElement('div');
  inner.className = 'about-dialog__inner';

  const header = document.createElement('div');
  header.className = 'about-dialog__head';

  const title = document.createElement('h2');
  title.id = 'real-players-title';
  title.textContent = 'Real players';

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'about-dialog__close';
  closeButton.dataset.action = 'close-real-players';
  closeButton.textContent = 'Close';

  header.append(title, closeButton);

  const body = document.createElement('div');
  body.className = 'about-dialog__body';

  const note = document.createElement('p');
  note.className = 'real-players__note';
  note.textContent =
    'Real human runs recorded from playtest links. They are stored separately from synthetic ghosts and never mixed into ghost success rates.';

  const accessNotice = document.createElement('p');
  accessNotice.className = 'real-players__notice';
  accessNotice.dataset.role = 'real-players-access';
  accessNotice.textContent = `Real players data needs the access code from the submission (${ACCESS_MESSAGE}).`;
  accessNotice.hidden = true;

  const summary = document.createElement('p');
  summary.className = 'real-players__summary';
  summary.dataset.role = 'real-players-summary';
  summary.textContent = 'No playtest data loaded yet.';

  const table = document.createElement('table');
  table.className = 'real-players__table';
  table.dataset.role = 'real-players-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['Spot', 'Players', 'Runs', 'Deaths', '']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    headRow.append(th);
  }
  thead.append(headRow);

  const tbody = document.createElement('tbody');
  table.append(thead, tbody);

  const status = document.createElement('p');
  status.className = 'real-players__status';
  status.dataset.role = 'real-players-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const actions = document.createElement('div');
  actions.className = 'real-players__actions';

  const refreshButton = createButton('Refresh');
  refreshButton.dataset.action = 'refresh-real-runs';

  const deleteButton = createButton('Delete all playtest data', { variant: 'ghost' });
  deleteButton.classList.add('real-players__delete');
  deleteButton.dataset.action = 'delete-real-runs';
  deleteButton.title = 'Delete every recorded playtest run (requires DEMO_ACCESS_CODE)';

  actions.append(refreshButton, deleteButton);

  body.append(note, accessNotice, summary, table, status, actions);
  inner.append(header, body);
  dialog.append(inner);

  let data: GroupedRealRuns = emptyGroupedRuns();
  let loading = false;

  function setStatus(message: string, tone: 'neutral' | 'error' | 'success' = 'neutral'): void {
    status.textContent = message;
    status.className = `real-players__status real-players__status--${tone}`;
  }

  function spotPlayers(spotId: SpotId): number {
    return new Set(data.bySpot[spotId].map((run) => run.playerId)).size;
  }

  function renderRows(): void {
    tbody.replaceChildren();
    const totalDeaths = LEVEL.spots.reduce(
      (sum, spot) => sum + (data.deathsBySpot[spot.id] ?? 0),
      0,
    );
    summary.textContent = `${data.players} player${data.players === 1 ? '' : 's'} · ${
      data.total
    } run${data.total === 1 ? '' : 's'} · ${totalDeaths} death${
      totalDeaths === 1 ? '' : 's'
    } · ${data.goals.length} goal run${data.goals.length === 1 ? '' : 's'}`;

    for (const spot of LEVEL.spots) {
      const runs = data.bySpot[spot.id];
      const row = document.createElement('tr');
      row.className = 'real-players__row';
      row.dataset.role = 'real-players-row';
      row.dataset.spotId = spot.id;

      const spotCell = document.createElement('th');
      spotCell.scope = 'row';
      spotCell.textContent = spot.id;

      const playersCell = document.createElement('td');
      playersCell.dataset.field = 'players';
      playersCell.textContent = String(spotPlayers(spot.id));

      const runsCell = document.createElement('td');
      runsCell.dataset.field = 'runs';
      runsCell.textContent = String(runs.length);

      const deathsCell = document.createElement('td');
      deathsCell.dataset.field = 'deaths';
      deathsCell.textContent = String(data.deathsBySpot[spot.id] ?? 0);

      const actionCell = document.createElement('td');
      const allSaved = runs.length > 0 && runs.every((run) => store.isTestSaved(run.id));
      const importButton = createButton(
        allSaved && runs.length > 0 ? 'Real deaths imported as tests' : 'Use real deaths as tests',
        { variant: allSaved ? 'ghost' : 'primary' },
      );
      importButton.dataset.action = 'import-real-deaths';
      importButton.dataset.spotId = spot.id;
      importButton.disabled = runs.length === 0 || allSaved;
      importButton.title =
        runs.length === 0
          ? 'No real deaths at this spot yet'
          : 'Import these real deaths as regression tests marked REAL';
      importButton.addEventListener('click', () => {
        let imported = 0;
        for (const stored of runs) {
          if (stored.result !== 'died') {
            continue;
          }
          store.saveRealTest(storedRealRunToRun(stored), `Real playtest death at ${spot.id}`);
          imported += 1;
        }
        setStatus(
          `Imported ${imported} real death${imported === 1 ? '' : 's'} at ${spot.id} as regression tests marked REAL.`,
          'success',
        );
        options.onTestsChanged?.();
        renderRows();
      });

      actionCell.append(importButton);
      row.append(spotCell, playersCell, runsCell, deathsCell, actionCell);
      tbody.append(row);
    }
  }

  async function loadRuns(): Promise<void> {
    const code = getAccessCode();
    if (!code) {
      accessNotice.hidden = false;
      setStatus('Add the access code to view real playtest data.', 'error');
      renderRows();
      return;
    }
    accessNotice.hidden = true;
    if (loading) {
      return;
    }
    loading = true;
    setStatus('Loading real players…');
    try {
      const response = await fetchImpl('/api/runs', {
        method: 'GET',
        headers: { [ACCESS_CODE_HEADER]: code },
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        if (response.status === 401) {
          accessNotice.hidden = false;
        }
        setStatus(payload?.error ?? `Could not load real players (status ${response.status}).`, 'error');
        return;
      }
      const payload = (await response.json()) as unknown;
      data = normalizeGroupedRuns(payload);
      renderRows();
      setStatus(
        data.total === 0
          ? 'No real playtest runs yet. Open a playtest link and play a few runs.'
          : `Loaded ${data.total} real run${data.total === 1 ? '' : 's'}.`,
      );
    } catch {
      setStatus('Could not load real players (network error).', 'error');
    } finally {
      loading = false;
    }
  }

  async function deleteAll(): Promise<void> {
    const code = getAccessCode();
    if (!code) {
      accessNotice.hidden = false;
      setStatus('Deleting playtest data needs the access code.', 'error');
      return;
    }
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (!window.confirm('Delete all playtest data? This cannot be undone.')) {
        return;
      }
    }
    setStatus('Deleting all playtest data…');
    try {
      const response = await fetchImpl('/api/runs', {
        method: 'DELETE',
        headers: { [ACCESS_CODE_HEADER]: code },
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; deleted?: number; error?: string }
        | null;
      if (!response.ok) {
        if (response.status === 401) {
          accessNotice.hidden = false;
        }
        setStatus(payload?.error ?? `Could not delete playtest data (status ${response.status}).`, 'error');
        return;
      }
      data = emptyGroupedRuns();
      renderRows();
      setStatus(
        `Deleted ${payload?.deleted ?? 0} playtest run${payload?.deleted === 1 ? '' : 's'}.`,
        'success',
      );
    } catch {
      setStatus('Could not delete playtest data (network error).', 'error');
    }
  }

  function close(): void {
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  closeButton.addEventListener('click', close);
  refreshButton.addEventListener('click', () => {
    void loadRuns();
  });
  deleteButton.addEventListener('click', () => {
    void deleteAll();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      close();
    }
  });

  renderRows();

  return {
    element: dialog,
    open(): void {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
      void loadRuns();
    },
    close,
  };
}
