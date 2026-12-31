

// ─────────────────────────────────────────────────────────────────────────────
// src/app/features/game/pages/game.page.ts
// ─────────────────────────────────────────────────────────────────────────────
import { AfterViewChecked, Component, ElementRef, HostListener, inject, NgZone, OnInit, OnDestroy, Input, ViewChild } from '@angular/core';
import { CommonModule, AsyncPipe } from '@angular/common';
import { FormsModule } from '@angular/forms'; // <-- ADDED THIS
import { Router, RouterLink } from '@angular/router';
import { Store } from '@ngrx/store';
import { combineLatest, distinctUntilChanged, filter, map, pairwise, Subscription, take } from 'rxjs'; // <-- Subscription added
import { ChessBoardComponent } from '../../../shared/components/chess-board/chess-board.component';
import { ChessBoard3DComponent } from '../../../shared/components/chess-board-3d/chess-board-3d.component';
import { DeskPreset } from '../../../shared/three/desk-camera';
import { BoardStylePickerComponent } from '../../../shared/components/board-style-picker/board-style-picker.component';
import { GameOverDialogComponent, RematchState } from '../../../shared/components/game-over-dialog/game-over-dialog.component';
import { playerColorOf, summarizeResult } from '../../../core/utils/game-result.utils';
import { rematchInvitation, rematchOptions } from '../../../core/utils/rematch.utils';
import { LobbyActions } from '../../../store/lobby/lobby.actions';
import { selectSentInvitation } from '../../../store/lobby/lobby.selectors';
import { GameNoticeBannerComponent } from '../../../shared/components/game-notice-banner/game-notice-banner.component';
import { WebSocketService } from '../../../core/services/websocket.service';
import { DrawOfferBannerComponent } from '../../../shared/components/draw-offer-banner/draw-offer-banner.component';
import { PromotionPickerComponent } from '../../../shared/components/promotion-picker/promotion-picker.component';
import { PromotionPiece } from '../../../core/utils/promotion.utils';
import { Game, GamePlayer, Move } from '../../../core/models';
import { SheetDragDirective } from '../../../shared/directives/sheet-drag.directive';
import { isCompactViewport, isOneColumnViewport, isSidewaysViewport, vibrate } from '../../../core/utils/viewport';
import { aiLevelLabel } from '../../../core/utils/ai-levels';
import { formatClock, isLowTime } from '../../../core/utils/clock.utils';
import { PlayerStripComponent } from '../components/player-strip.component';
import { BoardPrefsService } from '../../../core/services/board-prefs.service';
import type { SafeArea } from '../../../shared/three/luxe-board-scene';
import { GameActions } from '../../../store/game/game.actions';
import { selectUser } from '../../../store/account/account.reducer'; // <-- ADDED THIS
import { isPlayableStatus, isTerminalStatus } from '../../../core/utils/game-status.utils';
import {
  selectCurrentGame,
  selectWhitePlayer,
  selectBlackPlayer,
  selectMoveHistory,
  selectCanReview,
  selectReviewPly,
  selectViewPly,
  selectAnalysis,
  selectEvaluation,
  selectHint,
  selectChatMessages,
  selectIsAiThinking,
  selectIsLoading,
  selectPendingPromotion,
  selectNotice,
  selectOpponentAway,
  selectFreshGame,
} from '../../../store/game/game.selectors';

const VIEW_KEY = 'rex_board_view';

/** The bottom sheets of the phone layout */
export type GameSheet = 'more' | 'notation' | 'chat';

/** How long the resign button must be held on a phone */
export const RESIGN_HOLD_MS = 1000;

/**
 * Canvas shape of the 3D board. The tilted board is wider than it is tall, so a wide canvas
 * wastes the least on a desktop (1.5). A phone looks down on the board more steeply (see the
 * scene's `tight` option) and needs the height for it: square upright, and on its side, where the
 * height is what runs out, just wide enough for the board to fill it.
 */
export function boardAspectFor(): number {
  if (!isCompactViewport()) return 1.5;
  return isSidewaysViewport() ? 1.34 : 1;
}

@Component({
  selector: 'app-game-page',
  standalone: true,
  imports: [CommonModule, AsyncPipe, RouterLink, ChessBoardComponent, ChessBoard3DComponent, BoardStylePickerComponent, PromotionPickerComponent, DrawOfferBannerComponent, GameNoticeBannerComponent, GameOverDialogComponent, FormsModule, SheetDragDirective, PlayerStripComponent],
  templateUrl: './game.page.html',
  styleUrls: ['./game.page.scss'],
})
export class GamePage implements OnInit, OnDestroy, AfterViewChecked {
  /**
   * The game's id, a route param bound to this input. The router reuses this component when
   * only the id changes (a rematch, an accepted invitation), so a change has to load the new
   * game here: ngOnInit runs only once.
   */
  @Input() set id(value: string | undefined) {
    if (value === this._id) return;
    this._id = value;
    if (this.started && value) this.open(value);
  }
  get id(): string | undefined { return this._id; }
  private _id?: string;
  private started = false;

  private store = inject(Store);
  private router = inject(Router);
  private sub = new Subscription(); // To manage our current user subscription

  currentUserId?: string; // <-- ADDED THIS to fix 'currentUserId does not exist'
  isTerminal = isTerminalStatus;

  vm$ = combineLatest({
    game:         this.store.select(selectCurrentGame),
    white:        this.store.select(selectWhitePlayer),
    black:        this.store.select(selectBlackPlayer),
    moves:        this.store.select(selectMoveHistory),
    // looking back: the move count of the board shown, and null when it is the live one
    viewPly:      this.store.select(selectViewPly),
    reviewing:    this.store.select(selectReviewPly),
    canReview:    this.store.select(selectCanReview),
    evaluation:   this.store.select(selectEvaluation),
    analysis:     this.store.select(selectAnalysis),
    hint:         this.store.select(selectHint),
    chat:         this.store.select(selectChatMessages),
    aiThinking:   this.store.select(selectIsAiThinking),
    loading:      this.store.select(selectIsLoading),
  });

  readonly notice$ = this.store.select(selectNotice);
  readonly sentInvitation$ = this.store.select(selectSentInvitation);
  /** The game whose result dialog was closed, so it stays closed until the next game */
  private dismissedFor: string | null = null;
  private rematchRequested = false;
  readonly opponentAway$ = this.store.select(selectOpponentAway);
  private gameSocket = inject(WebSocketService);
  /** 'reconnecting' while our own connection is down */
  readonly connection$ = this.gameSocket.connectionState$;

  /** Pawn move waiting for its promotion piece (shown over either board) */
  readonly pendingPromotion$ = this.store.select(selectPendingPromotion);

  private boardPrefs = inject(BoardPrefsService);
  /** Which board to draw (3D or 2D, falling back to 2D without WebGL) and its style */
  readonly boardView$ = this.boardPrefs.view$;
  settingsOpen = false;

  /** Canvas shape of the 3D board (see boardAspectFor) */
  boardAspect   = boardAspectFor();
  /**
   * Wide screens: the 3D board's canvas covers the whole arena and the panels float over it, so the board
   * is framed around them (`safeArea`, measured from the panels as they are). Phones keep the board in its column.
   */
  fill          = !isCompactViewport();
  safeArea: SafeArea | null = null;
  /** Wide screens: the board draws its own desk and room, and the camera can move around it. Phones keep the photo. */
  get deskScene(): boolean { return !this.compact; }
  /** The menu of camera views over the dock */
  viewMenuOpen = false;
  readonly views: Array<{ id: DeskPreset | 'reset'; label: string }> = [
    { id: 'player', label: 'Joueur' },
    { id: 'low', label: 'Rasant' },
    { id: 'side', label: 'De côté' },
    { id: 'overhead', label: 'Du dessus' },
  ];
  /** By its template name, not its class: the class may be referred to only in the template's @defer block,
      or the 3D board (and three.js with it) would be loaded with this page */
  @ViewChild('board3d') private board3dCmp?: { setView(preset: DeskPreset | 'reset'): void };
  /** The compact layout is in use. The 3D board is built for one layout: the template makes a new one when this changes */
  compact = isCompactViewport();
  boardFlipped  = false;
  /** Straight-down view of the 3D board; remembered between games */
  topView       = this.readViewPreference();
  rightTab: 'notation' | 'chat' = 'notation';
  chatInput     = '';
  leftOpen      = true;
  rightOpen     = true;

  /** The open bottom sheet on a phone, if any */
  sheet: GameSheet | null = null;
  /** The resign button is being held down */
  resignHolding = false;
  private resignTimer?: ReturnType<typeof setTimeout>;

  @ViewChild('movesStrip') private movesStrip?: ElementRef<HTMLElement>;
  private movesStripKey: string | number = 0;

  ngOnInit(): void {
    const mobile = isCompactViewport();
    this.leftOpen  = !mobile;
    this.rightOpen = !mobile;
    this.started = true;

    if (this.id) {
      this.open(this.id);
    } else {
      // /game without id: resume the current game if there is one, otherwise nothing to show
      this.sub.add(
        this.store.select(selectCurrentGame).pipe(take(1)).subscribe((game) => {
          this.router.navigate(game ? ['/game', game.id] : ['/home'], { replaceUrl: true });
        })
      );
    }
    // A new game starts with a fresh result dialog and no rematch pending
    this.sub.add(
      this.store.select(selectCurrentGame).pipe(map((g) => g?.id), distinctUntilChanged()).subscribe(() => {
        this.dismissedFor = null;
        this.rematchRequested = false;
      })
    );
    // A light buzz for every move on a phone, a double one for check
    this.sub.add(
      this.store.select(selectCurrentGame).pipe(
        filter((g): g is Game => !!g),
        map((g) => ({ id: g.id, moves: g.moves.length, check: g.status === 'check' || g.status === 'checkmate' })),
        pairwise(),
      ).subscribe(([before, after]) => {
        if (before.id === after.id && after.moves > before.moves && isCompactViewport()) {
          vibrate(after.check ? [12, 60, 12] : 10);
        }
      })
    );
    this.sub.add(
      this.store.select(selectUser).subscribe(user => {
        this.currentUserId = user?.id;
      })
    );
    // Black at the top is the other player's view: show each player their own side. Decided when
    // a game (or the profile that tells us who "me" is) first appears, so it never overrides
    // a board the player has turned themselves.
    this.sub.add(
      combineLatest([this.store.select(selectCurrentGame), this.store.select(selectUser)]).pipe(
        filter(([game]) => !!game),
        distinctUntilChanged(([g1, u1], [g2, u2]) => g1!.id === g2!.id && u1?.id === u2?.id),
      ).subscribe(([game, user]) => {
        if (game!.id !== this.orientedFor) { this.orientedFor = game!.id; this.flippedByPlayer = false; }
        if (!this.flippedByPlayer) this.boardFlipped = playerColorOf(game!, user?.id) === 'black';
      })
    );
  }

  /** Starts showing a game: a fresh view, then the game itself. */
  private open(id: string): void {
    this.settingsOpen = false;
    this.closeSheet();
    this.boardFlipped = false;
    this.flippedByPlayer = false;
    // A game just created came back whole from the server a moment ago: take it as it is (the socket, the chat and
    // the AI's first move follow loadGameSuccess just the same) rather than fetching it a second time
    this.store.select(selectFreshGame).pipe(take(1)).subscribe((fresh) =>
      this.store.dispatch(fresh?.id === id ? GameActions.loadGameSuccess({ game: fresh }) : GameActions.loadGame({ gameId: id })));
  }

  /** The game whose orientation was last chosen, and whether the player turned the board since. */
  private orientedFor: string | null = null;
  private flippedByPlayer = false;

  /** Online games have no undo (the server refuses it), and a finished game can't be reopened. */
  /** The engine's opinion is off limits during a live online game; afterwards it is fair analysis. */
  canAnalyse(game: Game): boolean {
    return game.mode !== 'online' || !isPlayableStatus(game.status);
  }

  /** A hint is for the player to move in a live game against the AI or on their own. */
  canHint(game: Game, busy: boolean): boolean {
    return game.mode !== 'online' && isPlayableStatus(game.status) && !busy;
  }

  toggleAnalysis(): void { this.store.dispatch(GameActions.toggleAnalysis()); }
  requestHint(): void { this.store.dispatch(GameActions.requestHint()); }

  /** "e2e4" -> "e2 → e4"; a promotion "e7e8q" -> "e7 → e8 (=D)" */
  hintText(uci: string): string {
    const promotion: Record<string, string> = { q: 'Dame', r: 'Tour', b: 'Fou', n: 'Cavalier' };
    const suffix = uci.length > 4 ? ` (${promotion[uci[4]] ?? uci[4]})` : '';
    return `${uci.slice(0, 2)} → ${uci.slice(2, 4)}${suffix}`;
  }

  canUndo(game: Game): boolean {
    return game.mode !== 'online' && isPlayableStatus(game.status);
  }

  @HostListener('window:resize')
  onResize(): void {
    this.boardAspect = boardAspectFor();
    const compact = isCompactViewport();
    if (compact !== this.compact) {
      this.compact = compact;
      this.viewMenuOpen = false;
      this.closeSheet();
      this.leftOpen = this.rightOpen = !compact;
    }
    // one column has no tabs to open a closed panel with
    if (isOneColumnViewport()) this.leftOpen = this.rightOpen = true;
    this.fill = !compact;
    this.measure();
  }

  // ── Where the board may go: what the panels leave free ────────────────────
  private zone = inject(NgZone);
  private layout: Partial<Record<'board' | 'left' | 'right' | 'dock', HTMLElement>> = {};
  private layoutObserver?: ResizeObserver;

  @ViewChild('board3d', { read: ElementRef }) set board3dEl(el: ElementRef<HTMLElement> | undefined) { this.watch('board', el?.nativeElement); }
  @ViewChild('leftPanel') set leftPanelEl(el: ElementRef<HTMLElement> | undefined) { this.watch('left', el?.nativeElement); }
  @ViewChild('rightPanel') set rightPanelEl(el: ElementRef<HTMLElement> | undefined) { this.watch('right', el?.nativeElement); }
  @ViewChild('dock') set dockEl(el: ElementRef<HTMLElement> | undefined) { this.watch('dock', el?.nativeElement); }

  private watch(key: 'board' | 'left' | 'right' | 'dock', el: HTMLElement | undefined): void {
    const old = this.layout[key];
    if (old === el) return;
    if (old) this.layoutObserver?.unobserve(old);
    this.layout[key] = el;
    if (el && typeof ResizeObserver !== 'undefined') {
      this.layoutObserver ??= new ResizeObserver(() => this.measure());
      this.layoutObserver.observe(el);
    }
    // the elements exist now, but not yet in their place: measure once the page has been laid out
    queueMicrotask(() => this.measure());
  }

  private measure(): void {
    const board = this.layout.board;
    let next: SafeArea | null = null;
    if (board && this.fill) {
      const c = board.getBoundingClientRect();
      const rel = (el?: HTMLElement) => {
        const r = el?.getBoundingClientRect();
        return r && r.width > 0 && r.height > 0 ? { x: r.left - c.left, y: r.top - c.top, w: r.width, h: r.height } : null;
      };
      const dock = rel(this.layout.dock);
      const left = rel(this.layout.left);
      // both panels in one column on the right: the board is centred in what is left of the window
      const right = left && left.x > c.width / 2 ? c.width - left.x : 0;
      const avoid = [left, rel(this.layout.right), dock].filter((r): r is NonNullable<typeof r> => !!r);
      next = { left: 0, right, top: 6, bottom: dock ? Math.max(6, c.height - dock.y + 6) : 6, avoid };
    }
    const cur = this.safeArea;
    if (JSON.stringify(cur) === JSON.stringify(next)) return;
    this.zone.run(() => (this.safeArea = next));
  }

  toggleSettings(): void { this.settingsOpen = !this.settingsOpen; }

  @HostListener('document:keydown.escape')
  closeSettings(): void { this.settingsOpen = false; this.viewMenuOpen = false; this.closeSheet(); }

  // ── Phone layout ──────────────────────────────────────────────────────────
  openSheet(sheet: GameSheet): void { this.settingsOpen = false; this.sheet = sheet; }

  closeSheet(): void { this.sheet = null; this.cancelResignHold(); }

  /** Upright, the board shows its far side's player above it and its near side's below */
  topPlayer(vm: { white: GamePlayer | null; black: GamePlayer | null }): GamePlayer | null {
    return this.boardFlipped ? vm.white : vm.black;
  }

  bottomPlayer(vm: { white: GamePlayer | null; black: GamePlayer | null }): GamePlayer | null {
    return this.boardFlipped ? vm.black : vm.white;
  }

  /** The strip of the person holding the phone: "Vous" (never in a local game, where both are) */
  isMe(player: GamePlayer, game: Game): boolean {
    return game.mode !== 'local' && !!this.currentUserId && player.userId === this.currentUserId;
  }

  modeLabel(game: Game): string {
    const labels: Record<string, string> = { ai: "Contre l'IA", local: 'Partie locale', online: 'En ligne' };
    return labels[game.mode] ?? 'Partie';
  }

  /** Against the AI there is no clock to show */
  hasClock(game: Game): boolean {
    return game.mode !== 'ai' && game.timeControl?.type !== 'unlimited';
  }

  /** "Rapide 10′" */
  timeControlLabel(game: Game): string {
    const names: Record<string, string> = { blitz: 'Blitz', rapid: 'Rapide', classical: 'Classique' };
    const tc = game.timeControl;
    if (!tc) return '';
    const minutes = Math.round(tc.initialMs / 60_000);
    return `${names[tc.type] ?? tc.type} ${minutes}′`;
  }

  /** Who this game is against, as the sheets title it */
  opponentLabel(vm: { game: Game | null; white: GamePlayer | null; black: GamePlayer | null }): string {
    const game = vm.game;
    if (!game) return '';
    if (game.mode === 'local') return 'Partie locale';
    const mine = this.myColor(game);
    const them = mine === 'white' ? vm.black : mine === 'black' ? vm.white : vm.black;
    if (!them) return '';
    return them.isAi ? `vs IA · ${aiLevelLabel(them.aiDifficulty)}` : `vs ${them.username}`;
  }

  /** "IA · Maître", "marco": the opponent without the "vs" */
  opponentName(vm: { game: Game | null; white: GamePlayer | null; black: GamePlayer | null }): string {
    return this.opponentLabel(vm).replace(/^vs /, '');
  }

  /** Resigning on a phone takes a press held for a second: a tap in the wrong place costs nothing */
  startResignHold(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.cancelResignHold();
    this.resignHolding = true;
    this.resignTimer = setTimeout(() => {
      this.resignHolding = false;
      vibrate([15, 40, 15]);
      this.store.dispatch(GameActions.resign());
      this.closeSheet();
    }, RESIGN_HOLD_MS);
  }

  cancelResignHold(): void {
    clearTimeout(this.resignTimer);
    this.resignHolding = false;
  }

  /** A keyboard can't hold a button down: Enter or Space asks instead */
  resignByKeyboard(event: MouseEvent): void {
    if (event.detail === 0) this.resign();
  }

  /** Keep the move being looked at (the latest, unless looking back) in view in the moves strip */
  ngAfterViewChecked(): void {
    const el = this.movesStrip?.nativeElement;
    if (!el) return;
    const current = el.querySelector<HTMLElement>('.m-moves__mv--last');
    const key = el.scrollWidth + el.scrollHeight + (current?.textContent ?? '') + (current?.offsetLeft ?? 0);
    if (key === this.movesStripKey) return;
    this.movesStripKey = key;
    if (current) {
      // centre the move in the strip (the strip scrolls along one axis, whichever it is)
      const strip = el.getBoundingClientRect();
      const at = current.getBoundingClientRect();
      el.scrollLeft += at.left - strip.left - (strip.width - at.width) / 2;
      el.scrollTop += at.top - strip.top - (strip.height - at.height) / 2;
    }
  }

  // ── Looking back at the moves ────────────────────────────────────────────
  // The board shows an earlier position; nothing is undone, and the live position
  // returns by itself when a move is played.
  stepReview(delta: number): void { this.store.dispatch(GameActions.stepReview({ delta })); }
  reviewPly(ply: number): void { this.store.dispatch(GameActions.reviewPly({ ply })); }
  endReview(): void { this.store.dispatch(GameActions.endReview()); }

  /** Show the board after the given move, if it exists (a tap on a move of the notation) */
  lookAt(vm: { canReview: boolean; moves: unknown[] }, ply: number, closeAfter = false): void {
    if (!vm.canReview || ply > vm.moves.length) return;
    this.reviewPly(ply);
    if (closeAfter) this.closeSheet();
  }

  canStepBack(vm: { canReview: boolean; viewPly: number }): boolean { return vm.canReview && vm.viewPly > 0; }
  canStepForward(vm: { canReview: boolean; viewPly: number; moves: unknown[] }): boolean {
    return vm.canReview && vm.viewPly < vm.moves.length;
  }

  /** Left and right arrows walk through the moves, Home and End go to the first position and the live one */
  @HostListener('document:keydown', ['$event'])
  onArrowKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null;
    if (e.altKey || e.ctrlKey || e.metaKey || t?.closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'ArrowLeft') this.stepReview(-1);
    else if (e.key === 'ArrowRight') this.stepReview(1);
    else if (e.key === 'Home') this.reviewPly(0);
    else if (e.key === 'End') this.endReview();
    else return;
    e.preventDefault();
  }

  toggleView(): void { this.setTopView(!this.topView); }

  setBoardView(id: DeskPreset | 'reset'): void {
    this.board3dCmp?.setView(id);
    this.viewMenuOpen = false;
  }

  setTopView(top: boolean): void {
    this.topView = top;
    try { localStorage.setItem(VIEW_KEY, this.topView ? 'top' : '3d'); } catch { /* storage unavailable */ }
  }

  private readViewPreference(): boolean {
    try { return localStorage.getItem(VIEW_KEY) === 'top'; } catch { return false; }
  }

  flipBoard():       void { this.boardFlipped  = !this.boardFlipped; this.flippedByPlayer = true; }
  toggleLeft():       void { this.leftOpen      = !this.leftOpen; }
  toggleRight():      void { this.rightOpen     = !this.rightOpen; }

  ngOnDestroy(): void {
    // The game stays in the store so the navbar can offer to resume it; it is
    // replaced on the next create/load. The socket does not: leaving the page
    // must not keep the player "connected" to a game they have walked away from.
    this.gameSocket.disconnect();
    this.sub.unsubscribe();
    this.layoutObserver?.disconnect();
    clearTimeout(this.resignTimer);
  }

  save(): void     { this.store.dispatch(GameActions.saveGame()); }
  undo(): void     { this.store.dispatch(GameActions.undoMove()); }
  resign(): void   { if (confirm('Abandonner la partie ?')) this.store.dispatch(GameActions.resign()); }
  offerDraw(): void { this.store.dispatch(GameActions.offerDraw()); }
  answerDraw(accepted: boolean): void { this.store.dispatch(GameActions.drawResponse({ accepted })); }
  dismissNotice(): void { this.store.dispatch(GameActions.dismissNotice()); }

  // ── End of game ───────────────────────────────────────────────────────────
  myColor(game: Game) { return playerColorOf(game, this.currentUserId); }
  resultSummary(game: Game) { return summarizeResult(game, this.myColor(game)); }
  showResultDialog(game: Game): boolean { return !!this.resultSummary(game) && this.dismissedFor !== game.id; }
  closeResultDialog(game: Game): void { this.dismissedFor = game.id; }
  reopenResultDialog(): void { this.dismissedFor = null; }

  rematchState(sent: unknown): RematchState {
    return sent ? 'pending' : this.rematchRequested ? 'declined' : 'idle';
  }

  /** Same opponent and clock, colours swapped: an invitation online, a new game otherwise. */
  rematch(game: Game): void {
    const mine = this.myColor(game);
    if (game.mode === 'online') {
      if (!mine) return;
      this.rematchRequested = true;
      this.store.dispatch(LobbyActions.sendInvitation({ req: rematchInvitation(game, mine) }));
      return;
    }
    this.store.dispatch(GameActions.createGame({ options: rematchOptions(game, mine) }));
  }

  /**
   * Goes back to the home page. Walking away from an online game that is still going starts
   * the forfeit countdown, so that gets a confirmation; the others cost nothing.
   */
  leave(game: Game): void {
    if (game.mode === 'online' && isPlayableStatus(game.status)
        && !confirm('Quitter la partie en cours ? Vous la perdrez si vous ne revenez pas à temps.')) {
      return;
    }
    this.router.navigate(['/home']);
  }

  newGame(): void { this.router.navigate(['/home']); }
  toLobby(): void { this.router.navigate(['/online']); }

  /**
   * The open draw offer from this player's point of view: 'incoming' from the
   * opponent (answer it), 'outgoing' from them (wait). None in local games, where
   * a draw is agreed at once.
   */
  drawOfferKind(game: Game): 'incoming' | 'outgoing' | null {
    const by = game.drawOfferedBy;
    if (!by || game.mode === 'local') return null;
    const mine = [game.playerWhite, game.playerBlack].find((p) => p.userId && p.userId === this.currentUserId);
    return mine?.color === by ? 'outgoing' : 'incoming';
  }

  promote(move: Omit<Move, 'algebraicNotation' | 'timestamp'>, piece: PromotionPiece): void {
    this.store.dispatch(GameActions.submitMove({ move: { ...move, promotion: piece } }));
  }
  cancelPromotion(): void { this.store.dispatch(GameActions.cancelPromotion()); }

  sendChat(): void {
    if (!this.chatInput.trim()) return;
    this.store.dispatch(GameActions.sendChatMessage({ content: this.chatInput }));
    this.chatInput = '';
  }

  /** Convert ms to MM:SS */
  formatTime(ms: number): string { return formatClock(ms); }

  /** Under 30 s on the clock */
  isLowTime(ms?: number): boolean { return isLowTime(ms); }

  /** Evaluation bar share for White (0–100%) */
  evalPercent(score: number): number {
    // score in centipawns; clamp to [-500, 500]
    return Math.round(((Math.min(Math.max(score, -500), 500) + 500) / 1000) * 100);
  }

  moveGroups(moves: any[]): { num: number; white: string; black?: string }[] {
    const groups: { num: number; white: string; black?: string }[] = [];
    for (let i = 0; i < moves.length; i += 2) {
      groups.push({
        num: Math.floor(i / 2) + 1,
        white: moves[i]?.algebraicNotation,
        black: moves[i + 1]?.algebraicNotation,
      });
    }
    return groups;
  }

  // --- ADDED THESE TWO METHODS TO FIX TEMPLATE ERRORS ---

  getPieceSym(piece: any): string {
    if (!piece) return '';
    const symbols: Record<string, Record<string, string>> = {
      white: { king: '♔', queen: '♕', rook: '♖', bishop: '♗', knight: '♘', pawn: '♙' },
      black: { king: '♚', queen: '♛', rook: '♜', bishop: '♝', knight: '♞', pawn: '♟' },
    };
    // U+FE0E forces text (not emoji) rendering of the pawn glyphs
    const sym = symbols[piece.color]?.[piece.type];
    return sym ? sym + '︎' : '';
  }
}