import type { ReactNode } from 'react';
import type { GameActions } from '../game/Game';
import { useHud } from './store';

function Choice({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="again-choice" onClick={onClick}>
      <b>{title}</b>
      <span>{children}</span>
    </button>
  );
}

/** Going badly? Start again without waiting for the end: from the checkpoint, from the beginning, or with other people. */
export function StartAgain({ game }: { game: GameActions }) {
  const open = useHud((s) => s.showAgain);
  const mode = useHud((s) => s.gameMode);
  const m = useHud((s) => s.mission);
  const foe = useHud((s) => s.opponent);
  if (!open) return null;
  const cp = m?.checkpoint;
  return (
    <div className="modal-backdrop" onClick={() => game.closeAgain()}>
      <div className="panel modal again" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Start again?">
        <h2>Start again?</h2>
        <p className="muted">Whatever came after the point you pick is lost.</p>
        {cp && (
          <Choice title={`From the checkpoint: ${cp.title}`} onClick={() => game.retryStage()}>
            Part {cp.stage + 1} of {m.stages}. Everyone who was alive when it began is back.
          </Choice>
        )}
        <Choice title="From the beginning" onClick={() => game.restart(mode)}>
          {m?.campaign ? 'The whole mission, with the same people and gear.' : m?.anew ? 'The whole mission, from the briefing on, in a different town.' : m ? 'The whole mission, from the briefing on.' : foe ? `A new battle against ${foe.name}, on the same map.` : 'All of it, on the same map.'}
        </Choice>
        {m?.campaign && (
          <Choice title="Back to the squad" onClick={() => game.toCampaign()}>
            Take other people or other gear, then set out again.
          </Choice>
        )}
        <div className="row end">
          <button type="button" className="btn primary" autoFocus onClick={() => game.closeAgain()}>
            Keep playing
          </button>
        </div>
      </div>
    </div>
  );
}
