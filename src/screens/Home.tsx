import { useEffect } from 'react';
import type { GameMode } from '@shared/types.ts';
import { linkedRoom } from '../net/serverUrl.ts';
import { go, useApp } from '../ui/app.ts';
import { MODES } from '../ui/catalog.ts';
import { DesignButton } from '../ui/DesignPicker.tsx';
import { Icon } from '../ui/icons.tsx';
import { MiniGlobe } from '../ui/MiniGlobe.tsx';
import { bestFor, blocker, DIFFICULTIES, gameCount, learnProgress, learnTotal, regionList, relevant, TIERS } from '../ui/setup.ts';

const BEST = { survival: 'correct', casual: 'in a row', versus: 'points', learn: '' } as const;

export function Home() {
  const { setup, server, play } = useApp();
  const { config, names } = setup;
  useEffect(() => { document.title = 'GeoGames'; }, []);
  const start = (mode: GameMode) => {
    const c = { ...config, mode };
    if (blocker(c)) go('#/setup'); else play(c, names);
  };
  const known = learnProgress(config);
  const items = learnTotal(config);
  const lostInvite = server === null && linkedRoom();
  return (
    <div className="home">
      <MiniGlobe detail className="hero-globe" />
      <header className="home-head">
        <h1 className="logo"><Icon name="globe" size={26} />GeoGames</h1>
        <nav aria-label="App"><DesignButton /><a className="btn square" href="#/settings" aria-label="Settings"><Icon name="settings" /></a></nav>
      </header>
      <main className="home-main">
        {lostInvite && <p className="notice" role="status">Room {lostInvite} cannot be reached: its server does not answer. <a href="#/settings">Check the server address</a></p>}
        <section className="now" aria-labelledby="now">
          <p className="now-label">Your game</p>
          <h2 id="now">{regionList(config, 3) || 'No region yet'}</h2>
          <p className="now-line">
            {[gameCount(config), relevant(config).tier && TIERS[config.tier - 1]!.label.replace('+ T', 'With t'), DIFFICULTIES[config.difficulty - 1]!.label].filter(Boolean).join(', ').toLowerCase().replace(/^./, (x) => x.toUpperCase())}
          </p>
          <a className="btn now-change" href="#/setup"><Icon name="sliders" size={18} />Change setup</a>
        </section>
        <section aria-labelledby="play">
          <h2 id="play" className="section">Play</h2>
          <ul className="modes-list">
            {MODES.map((m) => {
              const best = m.id === 'learn' ? null : bestFor({ ...config, mode: m.id });
              return (
                <li key={m.id}>
                  <button className="mode-go" onClick={() => start(m.id)}>
                    <Icon name={m.id} size={26} />
                    <span><strong>{m.name}</strong><small>{m.id !== 'learn' || !items ? m.blurb : known ? `Continue: ${known.known.length} of ${known.total.toLocaleString('en')} known.` : `About ${items.toLocaleString('en')} items. Misses come back until you know them.`}</small></span>
                    {best !== null ? <span className="best num"><b>{best.toLocaleString('en')}</b> best, {BEST[m.id]}</span> : <span className="go-arrow"><Icon name="next" /></span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <nav className="more" aria-label="More ways to play">
          <a className="more-link" href="#/duel"><Icon name="versus" /><span><strong>Quick duel</strong><small>One minigame, 10 rounds</small></span></a>
          <a className="more-link" href="#/profiles"><Icon name="bookmark" /><span><strong>Profiles</strong><small>Saved and ready-made setups</small></span></a>
          {server && <a className="more-link" href="#/online"><Icon name="people" /><span><strong>Online</strong><small>Open a room or join one</small></span></a>}
        </nav>
      </main>
    </div>
  );
}
