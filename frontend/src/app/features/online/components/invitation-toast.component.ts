import { Component, inject, OnInit, OnDestroy, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Store } from '@ngrx/store';
import { interval, Subscription } from 'rxjs';
import { selectPendingInvitations, selectRespondingTo } from '../../../store/lobby/lobby.selectors';
import { LobbyActions } from '../../../store/lobby/lobby.actions';
import { GameInvitation } from '../../../core/models';

@Component({
  selector: 'app-invitation-toast',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="invitation-toasts" *ngIf="invitations.length > 0" role="region" aria-label="Invitations">
      <div class="invitation-toast" *ngFor="let inv of invitations" role="alertdialog" [attr.aria-label]="inv.inviterUsername + ' vous défie'">
        <div class="toast-eyebrow">Invitation</div>
        <div class="toast-header">
          <span class="challenger">{{ inv.inviterUsername }}</span>
          <span class="label"> vous défie</span>
        </div>
        <div class="toast-details">
          {{ formatTimeControl(inv.timeControlType, inv.timeControlInitialMs) }}
        </div>
        <div class="toast-timer" [class.urgent]="getSecondsLeft(inv) < 30">
          Expire dans {{ getSecondsLeft(inv) }} s
        </div>
        <div class="toast-actions">
          <button class="btn-accept" [disabled]="isResponding(inv)" (click)="accept(inv)">Accepter</button>
          <button class="btn-decline" [disabled]="isResponding(inv)" (click)="decline(inv)">Refuser</button>
        </div>
      </div>
    </div>
  `,
  // The app's Luxe palette (styles.scss): onyx sheet, gold accent, Jost / Cormorant.
  styles: [`
    .invitation-toasts {
      position: fixed; bottom: 24px; right: 24px; z-index: 9999;
      display: flex; flex-direction: column; gap: 12px;
    }
    .invitation-toast {
      background: var(--surface-sheet); border: 1px solid var(--borderh); border-radius: var(--radius-md);
      padding: 18px 20px; width: 300px; box-shadow: var(--pg), 0 18px 48px rgba(0, 0, 0, .55);
      font-family: var(--font);
    }
    .toast-eyebrow {
      font-size: 11px; letter-spacing: .22em; text-transform: uppercase; color: var(--p); margin-bottom: 6px;
    }
    .toast-header { font: 500 22px/1.2 var(--serif); color: var(--text); margin-bottom: 6px; }
    .challenger { color: var(--gold2); }
    .label { color: var(--text); font-style: italic; }
    .toast-details { font-size: 13px; color: var(--textd); margin-bottom: 4px; }
    .toast-timer { font-size: 12px; color: var(--textc); margin-bottom: 14px; font-variant-numeric: tabular-nums; }
    .toast-timer.urgent { color: #e74c3c; }
    .toast-actions { display: flex; gap: 8px; }
    .btn-accept, .btn-decline {
      flex: 1; padding: 10px 8px; border-radius: 2px; cursor: pointer;
      font: 500 12px var(--font); letter-spacing: .14em; text-transform: uppercase; transition: all .2s;
    }
    .btn-accept { border: none; background: var(--gold-grad); color: #140f08; box-shadow: var(--pg); }
    .btn-accept:hover:not(:disabled) { transform: translateY(-1px); }
    .btn-decline { border: 1px solid var(--borderh); background: transparent; color: var(--text); }
    .btn-decline:hover:not(:disabled) { background: var(--pd); border-color: var(--p); color: var(--p); }
    button:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
  `],
})
export class InvitationToastComponent implements OnInit, OnDestroy {
  private store = inject(Store);
  private zone = inject(NgZone);
  private timerSub?: Subscription;

  invitations: GameInvitation[] = [];
  /** Invitations whose answer is on its way: their buttons are off, so a double click can't answer twice */
  private responding: string[] = [];
  now = Date.now();

  isResponding(inv: GameInvitation): boolean { return this.responding.includes(inv.invitationId); }

  ngOnInit(): void {
    this.store.select(selectPendingInvitations).subscribe((inv) => {
      this.invitations = inv.filter((i) => new Date(i.expiresAt).getTime() > Date.now());
    });
    this.store.select(selectRespondingTo).subscribe((ids) => (this.responding = ids));
    // The countdown only matters while a toast is up. The timer runs outside Angular, so the seconds without one
    // don't wake the whole app; a second with one comes back in to redraw it.
    this.zone.runOutsideAngular(() => {
      this.timerSub = interval(1000).subscribe(() => {
        if (!this.invitations.length) return;
        this.zone.run(() => {
          this.now = Date.now();
          // Remove expired toasts from display
          this.invitations = this.invitations.filter(
            (i) => new Date(i.expiresAt).getTime() > this.now
          );
        });
      });
    });
  }

  ngOnDestroy(): void {
    this.timerSub?.unsubscribe();
  }

  getSecondsLeft(inv: GameInvitation): number {
    return Math.max(0, Math.round((new Date(inv.expiresAt).getTime() - this.now) / 1000));
  }

  /** "Blitz · 5′", with the cadence names the lobby uses */
  formatTimeControl(type: string, initialMs: number): string {
    const names: Record<string, string> = { blitz: 'Blitz', rapid: 'Rapide', classical: 'Classique', unlimited: 'Sans limite' };
    const name = names[type] ?? type.charAt(0).toUpperCase() + type.slice(1);
    return type === 'unlimited' ? name : `${name} · ${Math.round(initialMs / 60_000)}′`;
  }

  accept(inv: GameInvitation): void {
    this.store.dispatch(LobbyActions.respondToInvitation({
      invitationId: inv.invitationId,
      response: 'accept',
    }));
  }

  decline(inv: GameInvitation): void {
    this.store.dispatch(LobbyActions.respondToInvitation({
      invitationId: inv.invitationId,
      response: 'decline',
    }));
  }
}
