// ─────────────────────────────────────────────────────────────────────────────
// src/app/features/home/pages/home.page.ts
// ─────────────────────────────────────────────────────────────────────────────
import { Component, DestroyRef, HostListener, inject, OnDestroy, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, FormGroup } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Store } from '@ngrx/store';
import { GameActions } from '../../../store/game/game.actions';
import { selectCurrentGame, selectNotice, selectSavedGames } from '../../../store/game/game.selectors';
import { selectUser } from '../../../store/account/account.reducer';
import { AiDifficulty, Game, GameMode, GameOptions, PieceColor, SavedGame, TimeControl, User } from '../../../core/models';
import { AuthService } from '../../../core/services/auth.service';
import { combineLatest, map, take } from 'rxjs';
import { MiniBoardComponent } from '../../../shared/components/mini-board/mini-board.component';
import { SheetDragDirective } from '../../../shared/directives/sheet-drag.directive';
import { isPlayableStatus } from '../../../core/utils/game-status.utils';
import { playerColorOf } from '../../../core/utils/game-result.utils';
import { isPhoneViewport, isStudioViewport } from '../../../core/utils/viewport';
import { AI_LEVEL_ELO, AI_LEVEL_LABELS, aiLevelLabel } from '../../../core/utils/ai-levels';
import { BoardPrefsService } from '../../../core/services/board-prefs.service';
import { prefetchGame } from '../../game/prefetch-game';
import { dropSetup, keepSetup, keptSetup, TimeChoice } from '../home-setup';

/** Games against the AI are not timed */
const NO_CLOCK: TimeControl = { type: 'unlimited', initialMs: 0, incrementMs: 0 };
type RuleKey = 'enableUndo' | 'confirmMoves' | 'showLegalMoves' | 'realTimeAnalysis' | 'soundEnabled';

/** The game still going, as the "Reprendre" card shows it */
export interface ResumeCard {
  id: string;
  squares: Game['board']['squares'];
  title: string;
  sub: string;
}

export function resumeCard(game: Game | null, user: User | null): ResumeCard | null {
  if (!game || !isPlayableStatus(game.status)) return null;
  const mine = playerColorOf(game, user?.id);
  const them = mine === 'white' ? game.playerBlack : game.playerWhite;
  const title = game.mode === 'local' ? 'Partie locale'
    : them.isAi ? `vs IA · ${aiLevelLabel(them.aiDifficulty)}`
    : `vs ${them.username}`;
  const turn = !mine ? `aux ${game.currentTurn === 'white' ? 'Blancs' : 'Noirs'}`
    : game.currentTurn === mine ? 'à vous de jouer' : "à l'adversaire";
  return { id: game.id, squares: game.board?.squares ?? [], title, sub: `Tour ${game.fullMoveNumber} · ${turn}` };
}

@Component({
  selector: 'app-home-page',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink, MiniBoardComponent, SheetDragDirective],
  templateUrl: './home.page.html',
  styleUrls: ['./home.page.scss'],
})
export class HomePage implements OnInit, OnDestroy {
  private store = inject(Store);
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private auth = inject(AuthService);
  private destroyRef = inject(DestroyRef);
  private boardPrefs = inject(BoardPrefsService);

  savedGames$ = this.store.select(selectSavedGames);
  /** Why the last game could not be started, if it could not */
  readonly notice$ = this.store.select(selectNotice);

  readonly greeting$ = this.store.select(selectUser).pipe(
    map((user) => (user ? `${new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir'}, ${user.username}` : 'REXCHESS')),
  );
  readonly resume$ = combineLatest([this.store.select(selectCurrentGame), this.store.select(selectUser)]).pipe(
    map(([game, user]) => resumeCard(game, user)),
  );

  selectedMode: GameMode = 'ai';
  /** The saved game picked in the list, waiting for "Reprendre la partie" (the studio layout has that button) */
  selectedSaved: SavedGame | null = null;
  selectedDifficulty: AiDifficulty = 1;
  selectedColor: PieceColor | 'random' = 'white';
  selectedTime: TimeChoice = 'blitz';
  /** The game options, open as a bottom sheet on a phone */
  setupOpen = false;
  /** A guest pressed the start button and is on the way to the login page */
  private starting = false;

  optionsForm: FormGroup = this.fb.group({
    enableUndo: [true],
    confirmMoves: [false],
    showLegalMoves: [true],
    realTimeAnalysis: [false],
    soundEnabled: [true],
  });

  readonly difficultyLabels = AI_LEVEL_LABELS;
  readonly difficultyElo = AI_LEVEL_ELO;
  readonly timeControls: Record<TimeChoice, TimeControl> = {
    blitz:     { type: 'blitz',     initialMs: 5 * 60 * 1000,  incrementMs: 0 },
    rapid:     { type: 'rapid',     initialMs: 10 * 60 * 1000, incrementMs: 0 },
    classical: { type: 'classical', initialMs: 30 * 60 * 1000, incrementMs: 0 },
  };
  readonly timeChoices: { id: TimeChoice; label: string; mins: string }[] = [
    { id: 'blitz', label: 'Blitz', mins: '5′' },
    { id: 'rapid', label: 'Rapide', mins: '10′' },
    { id: 'classical', label: 'Classique', mins: '30′' },
  ];
  readonly rules: { key: RuleKey; label: string; hint?: string }[] = [
    { key: 'enableUndo', label: 'Annuler un coup', hint: 'Revenir au coup précédent' },
    { key: 'confirmMoves', label: 'Confirmer les coups' },
    { key: 'showLegalMoves', label: 'Afficher les coups légaux' },
    { key: 'realTimeAnalysis', label: 'Analyse en temps réel' },
    { key: 'soundEnabled', label: 'Sons et effets' },
  ];

  ngOnInit(): void {
    // the player is about to start a game: have its board ready by then
    this.boardPrefs.effectiveMode$.pipe(take(1)).subscribe((mode) => prefetchGame(mode));
    // a guest has no saved games: asking would only earn a 401
    if (this.auth.isLoggedIn) this.store.dispatch(GameActions.loadSavedGames());
    this.restoreSetup();
    // The "Parties" tab is this page with ?mode=saved
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      if (params.get('mode') === 'saved') this.selectMode('saved');
      else if (this.selectedMode === 'saved') this.selectMode('ai');
    });
  }

  ngOnDestroy(): void {
    if (!this.isGuest) return;
    keepSetup({
      mode: this.selectedMode === 'saved' ? 'ai' : this.selectedMode,
      difficulty: this.selectedDifficulty,
      color: this.selectedColor,
      time: this.selectedTime,
      rules: this.optionsForm.value,
      starting: this.starting,
    });
  }

  /** Games belong to an account: a guest can look around and choose, not play */
  get isGuest(): boolean {
    return !this.auth.isLoggedIn;
  }

  /** What was chosen before signing in, back in place; a phone reopens the options, one tap from the game */
  private restoreSetup(): void {
    const kept = keptSetup();
    if (!kept) return;
    this.selectedMode = kept.mode;
    this.selectedDifficulty = kept.difficulty;
    this.selectedColor = kept.color;
    this.selectedTime = kept.time;
    this.optionsForm.patchValue(kept.rules);
    if (this.isGuest) return;
    dropSetup();
    this.setupOpen = kept.starting && kept.mode !== 'online' && isPhoneViewport();
  }

  selectMode(mode: GameMode): void {
    this.selectedMode = mode;
  }

  /**
   * A mode card was tapped. On a phone that opens the next step straight away: the options
   * sheet, the lobby. Saved games have an address of their own, the "Parties" tab.
   */
  pickMode(mode: GameMode): void {
    const onSaved = this.route.snapshot.queryParamMap.get('mode') === 'saved';
    if (mode === 'saved') {
      this.router.navigate(['/home'], { queryParams: { mode: 'saved' } });
      return;
    }
    this.selectMode(mode);
    if (onSaved) this.router.navigate(['/home']);
    if (!isPhoneViewport()) return;
    if (mode === 'online') this.router.navigate(['/online']);
    else this.setupOpen = true;
  }

  @HostListener('document:keydown.escape')
  closeSetup(): void {
    this.setupOpen = false;
  }

  selectDifficulty(level: number): void {
    this.selectedDifficulty = level as AiDifficulty;
  }

  selectColor(color: PieceColor | 'random'): void {
    this.selectedColor = color;
  }

  selectTime(time: TimeChoice): void {
    this.selectedTime = time;
  }

  toggleRule(key: RuleKey): void {
    const control = this.optionsForm.get(key);
    control?.setValue(!control.value);
  }

  /** "Maître (≈ 2550) · Blancs" against the AI (no clock), "Blancs · Rapide 10′" otherwise, or what the other modes have to say */
  get summary(): string {
    if (this.selectedMode === 'online') return 'Classé ou amical · en temps réel';
    if (this.selectedMode === 'saved') {
      const g = this.selectedSaved;
      return g ? `vs ${g.opponentName} · Tour ${g.turnNumber}` : 'Choisissez une partie dans la liste';
    }
    const time = this.timeChoices.find((t) => t.id === this.selectedTime)!;
    const color = { white: 'Blancs', black: 'Noirs', random: 'Couleur au hasard' }[this.selectedColor];
    const clock = `${time.label} ${time.mins}`;
    if (this.selectedMode === 'ai') {
      const i = this.selectedDifficulty - 1;
      return `${AI_LEVEL_LABELS[i]} (≈ ${AI_LEVEL_ELO[i]}) · ${color}`;
    }
    return `${color} · ${clock}`;
  }

  /** What the start button says */
  get ctaLabel(): string {
    if (this.isGuest && this.selectedMode !== 'saved') return 'Se connecter pour jouer';
    return { ai: 'Lancer la partie', local: 'Lancer la partie', online: 'Ouvrir le salon', saved: 'Reprendre la partie' }[this.selectedMode];
  }

  /** A saved game must be picked from the list first */
  get canStart(): boolean {
    return this.selectedMode !== 'saved' || this.selectedSaved !== null;
  }

  /**
   * A saved game was tapped. With the launch bar on screen it is only picked, and "Reprendre la partie"
   * opens it; in the stacked layouts (phone, tablet) there is no such bar, so it opens straight away.
   */
  pickSaved(game: SavedGame): void {
    this.selectedSaved = game;
    if (!isStudioViewport()) this.loadSaved(game.gameId);
  }

  startGame(): void {
    if (!this.canStart) return;
    if (this.selectedMode === 'saved') {
      this.loadSaved(this.selectedSaved!.gameId);
      return;
    }
    // Games belong to an account: without one the request would only fail, silently
    if (this.isGuest) {
      this.starting = true;
      this.router.navigate(['/login'], { queryParams: { returnUrl: '/home' } });
      return;
    }
    if (this.selectedMode === 'online') {
      this.router.navigate(['/online']);
      return;
    }
    const options: GameOptions = {
      mode: this.selectedMode,
      aiDifficulty: this.selectedDifficulty,
      playerColor: this.selectedColor,
      // no clock against the AI
      timeControl: this.selectedMode === 'ai' ? NO_CLOCK : this.timeControls[this.selectedTime],
      ...this.optionsForm.value,
    };
    this.store.dispatch(GameActions.createGame({ options }));
  }

  loadSaved(id: string): void {
    this.store.dispatch(GameActions.loadGame({ gameId: id }));
  }
}
