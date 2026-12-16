/**
 * App shell -- a thin render layer over the game hooks: the lobby until
 * game_start, then the server-driven board. The game is online only; local
 * pass-and-play was removed on 2026-12-08 (it is in git history).
 */

import { useState } from 'react';
import { Board } from './components/Board';
import { ScorePanel } from './components/ScorePanel';
import { OnlineLobby } from './components/OnlineLobby';
import { ErrorBoundary } from './components/ErrorBoundary';
import { inferTable, isWinningHand, isBarred, type KnitMode, type SeatIndex } from '@mahjong/engine';
import { SEAT_NAMES, getAddKongOptions, getConcealedKongOptions } from './lib/game-helpers';
import { useEventLog } from './hooks/useEventLog';
import { useOnlineGame } from './hooks/useOnlineGame';
import { useCompactLayout } from './hooks/useCompactLayout';
import styles from './App.module.css';

export function App() {
  // Todo E: read the event log aloud (Web Speech API). A client-side display
  // preference, not part of GameConfig, so it lives here rather than in
  // engine state. Toggled from the toolbar.
  const [speakEvents, setSpeakEvents] = useState(false);
  const { events, logEvent, clearEvents } = useEventLog(speakEvents);
  const online = useOnlineGame(logEvent, clearEvents);
  // Small windows get a tighter table, with the guesses panel hidden unless asked for.
  const compact = useCompactLayout();
  const [showGuesses, setShowGuesses] = useState(false);
  // K / C grouping of your hand; stays on from one deal to the next.
  const [knitView, setKnitView] = useState<KnitMode | null>(null);

  // Lobby until game_start, then the server-driven Board.
  if (!online.onlineGameInfo) {
    return (
      <div className={styles.app}>
        <OnlineLobby
          onGameStart={(seat, isCreator, socket) =>
            online.setOnlineGameInfo({ seat, isCreator, socket })}
        />
      </div>
    );
  }

  const { seat: localSeat, isCreator } = online.onlineGameInfo;
  const { onlineState } = online;

  // Waiting for the first game_state from the server.
  if (!onlineState) {
    return (
      <div className={styles.app}>
        <div className={styles.toolbar}><span className={styles.title}>Mah Jong</span></div>
        <div className={styles.onlinePlaceholder}>
          <p>Connected as {SEAT_NAMES[localSeat] ?? `seat ${localSeat + 1}`}.</p>
          <p className={styles.onlineHint}>Waiting for the server to deal the tiles...</p>
        </div>
      </div>
    );
  }

  // The drawn-tile gold border: only shown for the local player's own turn.
  const onlineDrawnTileId =
    !onlineState.opening && onlineState.phase === 'DISCARDING' && onlineState.currentSeat === localSeat
      ? (onlineState.lastDrawnTileId ?? null)
      : null;

  // The Mah Jong button is only offered when the hand really is complete
  // (the server rejects anything else).
  const me = onlineState.players[localSeat];
  const canDeclareWin =
    onlineState.phase === 'DISCARDING' && onlineState.currentSeat === localSeat &&
    me !== undefined && !isBarred(onlineState, localSeat as SeatIndex) && isWinningHand(me.concealed, me.melds, onlineState.config);

  // Added kong options: only offered when it's the local player's turn to discard.
  const onlineKongOptions =
    onlineState.phase === 'DISCARDING' && onlineState.currentSeat === localSeat
      ? getAddKongOptions(onlineState)
      : [];
  const onlineConcealedKongOptions =
    onlineState.phase === 'DISCARDING' && onlineState.currentSeat === localSeat
      ? getConcealedKongOptions(onlineState)
      : [];

  return (
    <div className={styles.app}>
      {/* Reconnecting banner (Module 3.4) -- fixed overlay, clears when state arrives */}
      {!online.onlineConnected && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0,
          background: '#b00', color: '#fff',
          textAlign: 'center', padding: '6px 0',
          fontSize: '13px', zIndex: 1000,
        }}>
          Connection lost — reconnecting...
        </div>
      )}

      <div className={styles.toolbar}>
        <span className={styles.title}>Mah Jong</span>
        <div className={styles.controls}>
          <button type="button" className={styles.newHandBtn} onClick={online.handleOnlineHint}>
            Hint
          </button>
          <label>
            <input
              type="checkbox"
              checked={speakEvents}
              onChange={e => setSpeakEvents(e.target.checked)}
            />
            Speak events
          </label>
          <label>
            <input
              type="checkbox"
              checked={online.onlineRevealAll}
              onChange={e => online.handleOnlineSetRevealAll(e.target.checked)}
            />
            Reveal all hands
          </label>
          {compact && (
            <label>
              <input
                type="checkbox"
                checked={showGuesses}
                onChange={e => setShowGuesses(e.target.checked)}
              />
              Show guesses
            </label>
          )}
        </div>
      </div>

      <div className={styles.tableArea}>
        <ErrorBoundary>
          <Board
            state={onlineState}
            localSeat={localSeat as SeatIndex}
            revealAll={online.onlineRevealAll}
            onDiscard={
              onlineState.phase === 'DISCARDING' && onlineState.currentSeat === localSeat
                ? online.handleOnlineDiscard : undefined
            }
            onDeclareWin={canDeclareWin ? online.handleOnlineDeclareWin : undefined}
            onAddKong={onlineKongOptions.length > 0 ? online.handleOnlineAddKong : undefined}
            addKongOptions={onlineKongOptions.length > 0 ? onlineKongOptions : undefined}
            onConcealedKong={onlineConcealedKongOptions.length > 0 ? online.handleOnlineConcealedKong : undefined}
            concealedKongOptions={onlineConcealedKongOptions.length > 0 ? onlineConcealedKongOptions : undefined}
            onClaimResponse={online.handleOnlineClaimResponse}
            onClaimIntent={online.handleOnlineClaimIntent}
            onClaimCancel={online.handleOnlineClaimCancel}
            drawnTileId={onlineDrawnTileId}
            scores={online.onlineRunningTotals}
            compact={compact}
            knitView={knitView}
            onKnitViewChange={setKnitView}
            inference={!compact || showGuesses ? inferTable(onlineState) : undefined}
            onThrowDice={online.handleOnlineThrowDice}
            lastEvents={events}
          />
        </ErrorBoundary>
      </div>

      {onlineState.phase === 'HAND_OVER' && online.onlineHandScore && (
        <ErrorBoundary>
          <ScorePanel
            winnerName={online.onlineHandScore.winnerName}
            result={online.onlineHandScore.result}
            winnerSeat={online.onlineHandScore.winnerSeat}
            hands={online.onlineHandScore.hands}
            viewerSeat={localSeat as SeatIndex}
            winnerHand={online.onlineHandScore.winnerHand}
            settlement={online.onlineHandScore.settlement}
            runningTotals={onlineState.players.map((p, i) => ({
              name:  p.name,
              total: online.onlineRunningTotals[i] ?? 0,
            }))}
            onNewHand={isCreator ? online.handleOnlineNewHand : () => {}}
          />
        </ErrorBoundary>
      )}
    </div>
  );
}

export default App;
