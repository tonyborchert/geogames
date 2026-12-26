import { useEffect, useRef, useState } from 'react';
import { loadStreetView, onKeyRefused, streetViewReady } from '../map/google.ts';
import { Card, usePlay, type Q } from './kit.tsx';
import { Confirm, usePin } from './PlaceGames.tsx';

/** A scene that has not appeared by then is not coming. */
const PATIENCE_MS = 12_000;

function Panorama({ pano, onFail }: { pano: string; onFail(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const fail = useRef(onFail);
  fail.current = onFail;
  useEffect(() => {
    let on = true, view: google.maps.StreetViewPanorama | null = null;
    const giveUp = () => { if (on) fail.current(); };
    const off = onKeyRefused(giveUp), timer = setTimeout(giveUp, PATIENCE_MS);
    loadStreetView().then(({ StreetViewPanorama, StreetViewStatus }) => {
      if (!on || !ref.current) return;
      const roomy = matchMedia('(min-width: 761px)').matches, left = { position: google.maps.ControlPosition.LEFT_CENTER };
      view = new StreetViewPanorama(ref.current, {
        pano, visible: true, addressControl: false, showRoadLabels: false, fullscreenControl: false, enableCloseButton: false, imageDateControl: false,
        motionTracking: false, motionTrackingControl: false, linksControl: true, clickToGo: true, scrollwheel: true,
        panControl: roomy, panControlOptions: left, zoomControl: roomy, zoomControlOptions: left,
      });
      view.addListener('status_changed', () => { if (view!.getStatus() === StreetViewStatus.OK) clearTimeout(timer); else giveUp(); });
    }).catch(giveUp);
    const box = ref.current!;
    return () => { on = false; off(); clearTimeout(timer); if (view) { google.maps.event.clearInstanceListeners(view); view.setVisible(false); } box.replaceChildren(); };
  }, [pano]);
  return <div ref={ref} className="gg-photo" />;
}

export function Streetview({ q }: { q: Q<'streetview'> }) {
  const { locked, reveal, layout, setLayout, submit, view } = usePlay();
  const { pin, confirm } = usePin(q);
  const [failed, setFailed] = useState(!q.pano || !streetViewReady());
  const [open, setOpen] = useState(false); // phones: the globe in the corner is large while in use
  // A mouse still resting where the last button was must not blow the globe up over a new scene.
  const [awake, setAwake] = useState(false);
  useEffect(() => { const on = () => setAwake(true); addEventListener('pointermove', on, { once: true }); addEventListener('keydown', on, { once: true }); return () => { removeEventListener('pointermove', on); removeEventListener('keydown', on); }; }, []);
  const narrow = useNarrow();
  const want = reveal ? 'full' : 'corner';
  useEffect(() => { if (layout !== want) setLayout(want); }, [layout, want, setLayout]);
  useEffect(() => () => setLayout('full'), [setLayout]);
  const moveOn = () => submit({ type: 'skip', failed: true });
  // Energy keeps draining in survival, so there nobody has to press a button.
  const leave = failed && !locked && view.config.mode === 'survival';
  useEffect(() => { if (!leave) return; const t = setTimeout(moveOn, 700); return () => clearTimeout(t); }, [leave]); // eslint-disable-line react-hooks/exhaustive-deps
  const big = narrow && open;
  return <>
    {!reveal && <div className="gg-photo-box" data-awake={awake || undefined}>{!failed && <Panorama pano={q.pano!} onFail={() => setFailed(true)} />}</div>}
    <Card title={reveal ? 'It was here' : failed ? 'This scene did not load' : 'Where are you?'}>
      {failed && !locked && <button type="button" className="btn primary gg-confirm" onClick={moveOn}>Move on</button>}
    </Card>
    {!reveal && !failed && narrow && !open && <button type="button" className="gg-corner-open" aria-label="Open the globe" onClick={() => setOpen(true)} />}
    {!reveal && !failed && (!narrow || open) && <div className={`gg-corner-foot${big ? ' big' : ''}`}>
      {big && <button type="button" className="btn" onClick={() => setOpen(false)}>Back</button>}
      {!locked && <Confirm ready={!!pin} onClick={confirm} />}
    </div>}
  </>;
}

function useNarrow(): boolean {
  const [query] = useState(() => matchMedia('(max-width: 760px)'));
  const [narrow, set] = useState(query.matches);
  useEffect(() => { const on = () => set(query.matches); query.addEventListener('change', on); return () => query.removeEventListener('change', on); }, [query]);
  return narrow;
}
