import type { CSSProperties, ReactNode } from 'react';
import { MINIGAMES } from '@shared/minigames.ts';
import type { MinigameId } from '@shared/types.ts';
import { Icon } from './icons.tsx';
import { Scene } from './scenes.tsx';

/** A minigame: a small picture of it with a caption. The same wherever minigames are shown; around it goes a button, a label or nothing. */
export const GameTile = ({ game, flag, label = MINIGAMES[game].name, tag, badge }: {
  game: MinigameId;
  /** The flag that was asked about. */
  flag?: string;
  /** Instead of the name of the minigame. */
  label?: string;
  /** A few words below, e.g. why it is off. */
  tag?: ReactNode;
  /** Shown in the corner. */
  badge?: ReactNode;
}) => <span className="tile-in"><Scene game={game} flag={flag} /><strong>{label}</strong>{tag && <small>{tag}</small>}{badge}</span>;

/** In the corner of a tile that can be chosen; seen while it is. */
export const Picked = () => <span className="badge accent" aria-hidden="true"><Icon name="check" size={16} /></span>;
/** In the corner of a lesson that is under way, 0..1. */
export const Ring = ({ value }: { value: number }) => <span className="badge ring" aria-hidden="true" style={{ '--p': value } as CSSProperties} />;

/** A minigame that cannot be played here. Why, one learns by pointing at it; what Street View lacks is a setting away. */
export const OffTile = ({ game, why }: { game: MinigameId; why: string }) => {
  const label = `${MINIGAMES[game].name}: ${why}`;
  return game === 'streetview' && why.startsWith('Needs a ')
    ? <a className="tile off" href="#/settings" aria-label={label} title={why}><GameTile game={game} badge={<span className="badge fair"><Icon name="settings" size={16} /></span>} /></a>
    : <span className="tile off" role="img" aria-label={label} title={why}><GameTile game={game} /></span>;
};
