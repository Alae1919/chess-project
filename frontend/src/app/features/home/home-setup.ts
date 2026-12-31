// src/app/features/home/home-setup.ts
// What a guest chose in the lobby, kept for the time it takes to sign in or create an account.
// Games belong to an account, so the lobby has to send guests away before the first move: without this
// their level, colour and rules would be lost on the way. It lives in the tab's session storage.
import { AiDifficulty, GameMode, PieceColor } from '../../core/models';

export type TimeChoice = 'blitz' | 'rapid' | 'classical';

export interface HomeSetup {
  mode: Exclude<GameMode, 'saved'>;
  difficulty: AiDifficulty;
  color: PieceColor | 'random';
  time: TimeChoice;
  rules: Record<string, boolean>;
  /** The guest had pressed the start button, rather than just left the page */
  starting: boolean;
}

const KEY = 'rexchess.setup';

export function keepSetup(setup: HomeSetup): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(setup)); } catch { /* storage is off: nothing is kept */ }
}

export function dropSetup(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* storage is off: there is nothing to drop */ }
}

/** The settings kept, or null if there are none or they are not ones the lobby offers */
export function keptSetup(): HomeSetup | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as HomeSetup | null;
    const valid = !!s
      && ['ai', 'local', 'online'].includes(s.mode)
      && [1, 2, 3, 4, 5, 6].includes(s.difficulty)
      && ['white', 'black', 'random'].includes(s.color)
      && ['blitz', 'rapid', 'classical'].includes(s.time)
      && !!s.rules && typeof s.rules === 'object';
    return valid ? s : null;
  } catch {
    return null;
  }
}
