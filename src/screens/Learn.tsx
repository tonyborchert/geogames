import { useState } from 'react';
import { MINIGAMES } from '@shared/minigames.ts';
import { MINIGAME_IDS, type MinigameId, type Tier } from '@shared/types.ts';
import { useApp } from '../ui/app.ts';
import { Dialog, Segmented } from '../ui/bits.tsx';
import { regionInfo } from '../ui/catalog.ts';
import { GameTile, OffTile, Ring } from '../ui/GameTile.tsx';
import { Icon } from '../ui/icons.tsx';
import { Page } from '../ui/Page.tsx';
import { VerdictBadge } from '../ui/Verdict.tsx';
import { PlacePicker } from '../ui/PlacePicker.tsx';
import { lessonConfig, lessonState, loadLearnView, placeProgress, restartLesson, saveLearnView, TIERS, whyNot, type LearnView } from '../ui/setup.ts';

/** One place, one minigame at a time. */
export function Learn() {
  const { play } = useApp();
  const [view, setView] = useState(loadLearnView);
  const [picking, setPicking] = useState(false);
  const [asked, setAsked] = useState<MinigameId | null>(null);
  const change = (v: Partial<LearnView>) => { const next = { ...view, ...v }; setView(next); saveLearnView(next); };
  const { tier, answer } = view, place = view.places[0]!, info = regionInfo(place);
  const visit = (id: string) => { change({ places: [id, ...view.places.filter((p) => p !== id)].slice(0, 6) }); setPicking(false); };
  const places = placeProgress(tier), here = places.get(place)!;
  const start = (game: MinigameId) => { const last = { place, game, tier }; change({ last }); play(lessonConfig(last, answer), ['']); };
  const mark = (id: string) => { const p = places.get(id)!; return p.done > 0 && <small className="num" aria-label={`${p.done} of ${p.of} finished`}>{p.done}/{p.of}</small>; };
  return (
    <Page title="Learn">
      <div className="toolbar">
        <button className="btn" aria-haspopup="dialog" onClick={() => setPicking(true)}><Icon name="search" size={18} />{info.name}<Icon name="down" size={18} /></button>
        <Segmented label="Answers" hideLabel value={answer} options={[{ value: 'type', label: 'Type' }, { value: 'choice', label: '4 choices' }]} onChange={(a) => change({ answer: a })} />
        {info.kind !== 'country' && <Segmented<Tier> label="Countries" hideLabel value={tier} options={[...TIERS]} onChange={(t) => change({ tier: t })} />}
        <p className="sr-only" aria-live="polite">{info.name}: {here.done} of {here.of} finished</p>
      </div>
      <ul className="tiles lessons">
        {MINIGAME_IDS.map((game) => {
          const why = whyNot(game, place, tier), { name } = MINIGAMES[game];
          if (why) return <li key={game}><OffTile game={game} why={why} /></li>;
          const { known, total, done } = lessonState({ place, game, tier }), n = known.length || (done ? total : 0);
          return (
            <li key={game} className="tile">
              <button onClick={() => start(game)} title={MINIGAMES[game].blurb} aria-label={`${name}, ${n} of ${total}${done ? ', finished' : ''}`}>
                <GameTile game={game} badge={done ? <VerdictBadge of="good" decorative /> : n > 0 && <Ring value={n / total} />} />
              </button>
              {known.length > 0 && <button className="btn square tile-again" aria-label={`Start ${name} over`} title="Start over" onClick={() => setAsked(game)}><Icon name="restart" size={18} /></button>}
            </li>
          );
        })}
      </ul>
      {picking && <Dialog title="Place" wide onClose={() => setPicking(false)}><PlacePicker single chosen={[place]} onPick={visit} note={mark} /></Dialog>}
      {asked && (
        <Dialog title={`Start ${MINIGAMES[asked].name} over?`} onClose={() => setAsked(null)}>
          <div className="dialog-go"><button className="btn" data-focus onClick={() => setAsked(null)}>Cancel</button><button className="btn primary" onClick={() => { restartLesson({ place, game: asked, tier }); setAsked(null); }}>Start over</button></div>
        </Dialog>
      )}
    </Page>
  );
}
