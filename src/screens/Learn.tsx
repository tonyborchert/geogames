import { useState } from 'react';
import { MINIGAMES } from '@shared/minigames.ts';
import { MINIGAME_IDS, type MinigameId, type Tier } from '@shared/types.ts';
import { useApp } from '../ui/app.ts';
import { Dialog, Help, Page, Segmented } from '../ui/bits.tsx';
import { regionInfo } from '../ui/catalog.ts';
import { Icon } from '../ui/icons.tsx';
import { PlacePicker } from '../ui/PlacePicker.tsx';
import { Why } from '../ui/SetupForm.tsx';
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
    <Page title="Learn" actions={<Help />}>
      <main className="learn">
        <div className="learn-place">
          <button className="btn big place-now" aria-haspopup="dialog" onClick={() => setPicking(true)}><Icon name="globe" />{info.name}<Icon name="down" size={18} /></button>
          {/* In a fixed order, so that they do not jump about when one is chosen. */}
          {view.places.length > 1 && <div className="chips" role="group" aria-label="Recent places">
            {[...view.places].sort().map((id) => <button key={id} className="chip" aria-pressed={id === place} onClick={() => visit(id)}><span>{regionInfo(id).name}{mark(id)}</span></button>)}
          </div>}
        </div>
        <div className="learn-options">
          {info.kind !== 'country' && <Segmented<Tier> label="Countries" value={tier} options={[...TIERS]} onChange={(t) => change({ tier: t })} />}
          <Segmented label="Answers" value={answer} options={[{ value: 'type', label: 'Type' }, { value: 'choice', label: '4 choices' }]} onChange={(a) => change({ answer: a })} />
        </div>
        <p className="learn-done" aria-live="polite"><span className="sr-only">{info.name}: </span><b className="num">{here.done}/{here.of}</b> finished</p>
        <ul className="learn-tiles">
          {MINIGAME_IDS.map((game) => {
            const why = whyNot(game, place, tier), { name } = MINIGAMES[game];
            if (why) return <li key={game} className="learn-tile off"><div className="learn-go"><Icon name={game} size={44} /><strong>{name}</strong><Why game={game} tag={why} /></div></li>;
            const { known, total, done } = lessonState({ place, game, tier }), n = known.length || (done ? total : 0);
            return (
              <li key={game} className={`learn-tile${done ? ' done' : ''}`}>
                <button className="learn-go" onClick={() => start(game)} aria-label={`${name}, ${n} of ${total}${done ? ', finished' : ''}`}>
                  <Icon name={game} size={44} />
                  <strong>{name}</strong>
                  <small className="num">{n} / {total}</small>
                  <span className="learn-bar" aria-hidden="true"><i style={{ width: `${(100 * n) / total}%` }} /></span>
                  {done && <span className="learn-check"><Icon name="check" size={18} /></span>}
                </button>
                {known.length > 0 && <button className="btn quiet square learn-again" aria-label={`Start ${name} over`} title="Start over" onClick={() => setAsked(game)}><Icon name="restart" size={18} /></button>}
              </li>
            );
          })}
        </ul>
      </main>
      {picking && <Dialog title="Place" wide onClose={() => setPicking(false)}><PlacePicker single chosen={[place]} onPick={visit} note={mark} /></Dialog>}
      {asked && (
        <Dialog title={`Start ${MINIGAMES[asked].name} over?`} onClose={() => setAsked(null)}>
          <div className="dialog-go"><button className="btn" data-focus onClick={() => setAsked(null)}>Cancel</button><button className="btn primary" onClick={() => { restartLesson({ place, game: asked, tier }); setAsked(null); }}>Start over</button></div>
        </Dialog>
      )}
    </Page>
  );
}
