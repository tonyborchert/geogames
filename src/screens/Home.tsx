import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { MINIGAMES } from '@shared/minigames.ts';
import { isDiscord } from '../net/frame.ts';
import { resumable } from '../net/online.ts';
import { linkedRoom } from '../net/serverUrl.ts';
import { go, useApp } from '../ui/app.ts';
import { Dialog } from '../ui/bits.tsx';
import { MODES, regionInfo } from '../ui/catalog.ts';
import { DesignButton } from '../ui/DesignPicker.tsx';
import { isMuted, setMuted, subscribeMuted } from '../ui/feel.ts';
import { Icon } from '../ui/icons.tsx';
import { MiniGlobe } from '../ui/MiniGlobe.tsx';
import { launchFrom } from './Launch.tsx';
import { blocker, fits, lessonConfig, lessonState, loadLearnView, type PlayMode } from '../ui/setup.ts';

export function Home() {
  const { setups, server, play, conn, join } = useApp();
  const [where, setWhere] = useState(false);
  const [lost, setLost] = useState(false);
  // The globe flies from here into the game.
  useLayoutEffect(() => () => launchFrom(document.querySelector('.home .hero-globe')), []);
  useEffect(() => { document.title = 'GeoGames'; }, []);
  const muted = useSyncExternalStore(subscribeMuted, isMuted);
  const start = (mode: PlayMode) => {
    const { config, names } = setups[mode];
    if (blocker(config)) go(`#/customize/${mode}`);
    else if (mode === 'versus' && server) setWhere(true);
    else play(config, names);
  };
  const { last, answer } = loadLearnView(), progress = last && lessonState(last);
  const invited = linkedRoom(), seat = server && !lost ? resumable(server.url) : null;
  return (
    <div className="home">
      <MiniGlobe detail className="hero-globe" />
      <header className="home-head">
        <h1 className="logo"><Icon name="globe" size={26} />GeoGames</h1>
        <nav aria-label="App"><DesignButton /><button className="btn square" aria-label="Sound" aria-pressed={!muted} onClick={() => setMuted(!muted)}><Icon name={muted ? 'mute' : 'sound'} /></button><a className="btn square" href="#/settings" aria-label="Settings"><Icon name="settings" /></a></nav>
      </header>
      <main className="home-main">
        {!conn && (seat ? <button className="btn home-note" onClick={() => { join(seat).catch(() => setLost(true)); }}><Icon name="people" size={18} />Return to room {seat.room}</button>
          : invited && server ? <a className="btn home-note" href="#/online"><Icon name="people" size={18} />Join room {invited}</a>
          : invited && server === null && <p className="notice home-note" role="status"><Icon name="offline" size={18} />Room {invited} is offline</p>)}
        <div className="home-modes">
          {MODES.map((m) => (
            <section key={m.id} className={`mode-card mode-${m.id}`} aria-label={m.name}>
              <button className="mode-big" onClick={() => start(m.id)}><span className="art" aria-hidden="true" /><Icon name={m.id} size={72} /><span className="mode-name">{m.name}</span></button>
              <a className="mode-customize" href={`#/customize/${m.id}`} aria-label={`Customize ${m.name}`}><Icon name="sliders" size={20} />Customize</a>
            </section>
          ))}
        </div>
        <div className="home-learn">
          <a className="learn-big" href="#/learn"><Icon name="learn" size={30} /><span className="mode-name">Learn</span></a>
          {last && progress && progress.known.length > 0 && fits(last.game, last.place, last.tier) && (
            <button className="learn-continue" onClick={() => play(lessonConfig(last, answer), [''])} aria-label={`Continue ${MINIGAMES[last.game].name}, ${regionInfo(last.place).name}, ${progress.known.length} of ${progress.total}`}>
              <Icon name={last.game} size={26} /><span>{regionInfo(last.place).name}</span><span className="num">{progress.known.length}/{progress.total}</span><Icon name="next" size={18} />
            </button>
          )}
        </div>
      </main>
      {where && <DeviceDialog onClose={() => setWhere(false)} />}
    </div>
  );
}

/** Versus: around this device, or in a room. */
export function DeviceDialog({ onClose }: { onClose(): void }) {
  const { setups: { versus }, play, conn } = useApp();
  return (
    <Dialog title="Versus" onClose={onClose}>
      <div className="where-to">
        <button className="btn" onClick={() => play(versus.config, versus.names)}><Icon name="system" size={44} />This device</button>
        <button className="btn" onClick={() => go(conn || isDiscord() ? '#/room' : '#/online')}><Icon name="people" size={44} />Online</button>
      </div>
    </Dialog>
  );
}
