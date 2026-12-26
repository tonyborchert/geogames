import { Component, lazy, type ReactNode } from 'react';

/** The globe and its libraries are large, so they load only when a game starts. */
export const MinigameStage = lazy(() => import('../map/index.ts').then((m) => ({ default: m.MinigameStage })));

export class StageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    return this.state.failed
      ? <div className="veil" role="alert"><div className="panel veil-card"><h2>Could not load</h2><p>The globe needs WebGL.</p><button className="btn primary" onClick={() => location.reload()}>Reload</button></div></div>
      : this.props.children;
  }
}
