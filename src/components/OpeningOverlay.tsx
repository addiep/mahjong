/** What sits in the middle of the table while a hand is being opened. */

import { useEffect, useState } from 'react';
import { diceTotal, wallSeatFor, type GameState, type SeatIndex } from '@mahjong/engine';
import { Dice, type ThrowSide } from './Dice';
import styles from './Opening.module.css';

export function OpeningOverlay({ state, localSeat, throwFrom, onThrow }: {
  state: GameState;
  localSeat: SeatIndex | undefined;
  /** Which side of the table, as drawn, the thrower sits on. */
  throwFrom: ThrowSide;
  onThrow?: (() => void) | undefined;
}) {
  const opening = state.opening!;
  const { stage, round, thrower, dice, human } = opening;
  const mine = thrower === localSeat;
  const name = mine ? 'You' : state.players[thrower]?.name ?? '';
  const [pressed, setPressed] = useState(false);
  useEffect(() => setPressed(false), [round, stage]);

  let title: string;
  if (stage === 'deal') {
    title = 'Dealing';
  } else if (stage === 'rolled' && dice) {
    const total = diceTotal(dice);
    if (round === 1) {
      const owner = wallSeatFor(total);
      const whose = owner === localSeat ? 'your' : `${state.players[owner]?.name}’s`;
      title = `${total}: ${whose} wall`;
    } else {
      title = `${total}: break ${total} stacks from the right`;
    }
  } else {
    const what = round === 1 ? 'to choose the wall' : 'to break the wall';
    title = mine
      ? `Your throw, ${what}`
      : human ? `Waiting for ${name} to throw ${what}` : `${name} is throwing ${what}`;
  }

  return (
    <div className={styles.overlay} data-stage={stage}>
      {stage === 'rolled' && dice && <Dice key={round} roll={dice} from={throwFrom} />}
      <p className={styles.title} aria-live="polite">{title}</p>
      {stage === 'throw' && mine && onThrow && (
        <button
          type="button"
          className={styles.throwBtn}
          disabled={pressed}
          onClick={() => { setPressed(true); onThrow(); }}
        >
          Throw dice
        </button>
      )}
    </div>
  );
}
