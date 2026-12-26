import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Dialog } from './bits.tsx';
import { DesignButton } from './DesignPicker.tsx';
import { isMuted, setMuted, subscribeMuted } from './feel.ts';
import { Icon } from './icons.tsx';

/** The way home, the same on every page and in every game. `ask`: something would be left behind. */
export function HomeButton({ ask }: { ask?(): void }) {
  const globe = <Icon name="globe" size={26} />;
  return ask ? <button className="btn square home-button" aria-label="Home" onClick={ask}>{globe}</button> : <a className="btn square home-button" href="#/" aria-label="Home">{globe}</a>;
}

/** The frame of every menu page. `go` is the bar with the main action, at the bottom right. */
export function Page({ title, go, ask, className = '', children }: { title: string; go?: ReactNode; ask?(): void; className?: string; children: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  const muted = useSyncExternalStore(subscribeMuted, isMuted);
  useEffect(() => { document.title = title === 'GeoGames' ? title : `${title} · GeoGames`; h.current?.focus(); }, [title]);
  return (
    <div className={`page ${className}`}>
      <header className="page-head">
        <HomeButton ask={ask} />
        <h1 ref={h} tabIndex={-1}>{title}</h1>
        <nav aria-label="App">
          <DesignButton />
          <button className="btn square" aria-label="Sound" aria-pressed={!muted} onClick={() => setMuted(!muted)}><Icon name={muted ? 'mute' : 'sound'} /></button>
          <a className="btn square" href="#/settings" aria-label="Settings"><Icon name="settings" /></a>
        </nav>
      </header>
      <main>{children}</main>
      {go && <div className="go-bar">{go}</div>}
    </div>
  );
}

export function LeaveDialog({ onStay, onLeave, className, children }: { onStay(): void; onLeave(): void; className?: string; children?: ReactNode }) {
  return (
    <Dialog ask title="Leave?" className={className} onClose={onStay}>
      <div className="dialog-go">
        <button className="btn" onClick={onLeave}>Leave</button>
        {children}
        <button className="btn primary" onClick={onStay}>Continue</button>
      </div>
    </Dialog>
  );
}
