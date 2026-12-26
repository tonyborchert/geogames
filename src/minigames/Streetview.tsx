import { useEffect, useRef, useState } from 'react';
import type { LngLat } from '@shared/types';
import { AttributionControl, Map as GLMap, NavigationControl } from '../map/engine.ts';
import { getMapsKey, loadStreetView, onKeyRefused } from '../map/google.ts';
import { isDiscord } from '../net/frame.ts';
import { Card, Tap, usePlay, type Q } from './kit.tsx';
import { Confirm, usePin } from './PlaceGames.tsx';

/** In Discord the URL mapping "/esri" → server.arcgisonline.com is needed; its proxy no longer wants a /.proxy prefix. */
const TILES = () => `${isDiscord() ? `${location.origin}/esri` : 'https://server.arcgisonline.com'}/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`;

function Satellite({ at }: { at: LngLat }) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [lng, lat] = at;
  useEffect(() => {
    const dy = 0.12, dx = dy / Math.max(0.15, Math.cos(lat * Math.PI / 180));
    const map = new GLMap({
      container: ref.current!, center: [lng, lat], zoom: 14.5, minZoom: 11.5, maxZoom: 17, maxBounds: [[lng - dx, lat - dy], [lng + dx, lat + dy]],
      dragRotate: false, touchPitch: false, pitchWithRotate: false, attributionControl: false, renderWorldCopies: false,
      style: {
        version: 8,
        sources: { esri: { type: 'raster', tiles: [TILES()], tileSize: 256, maxzoom: 17, attribution: 'Imagery: Esri, Maxar, Earthstar Geographics, and the GIS User Community' } },
        layers: [{ id: 'esri', type: 'raster', source: 'esri' }],
      },
    });
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    map.addControl(new AttributionControl({ compact: false }), 'bottom-left');
    map.addControl(new NavigationControl({ showCompass: false }), 'bottom-left');
    let ok = false;
    map.on('data', (e) => { if ('tile' in e && e.tile) { ok = true; setFailed(false); } });
    map.on('error', () => { if (!ok) setFailed(true); });
    return () => map.remove();
  }, [lng, lat]);
  return <><div ref={ref} className="gg-photo" role="img" aria-label="Satellite image of the place to find" />{failed && <p className="gg-photo-error panel">The satellite image did not load. Check your connection, or skip this one.</p>}</>;
}

function Panorama({ pano, onFail }: { pano: string; onFail(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const fail = useRef(onFail);
  fail.current = onFail;
  useEffect(() => {
    let on = true, view: google.maps.StreetViewPanorama | null = null;
    const off = onKeyRefused(() => on && fail.current());
    loadStreetView().then(({ StreetViewPanorama, StreetViewStatus }) => {
      if (!on || !ref.current) return;
      view = new StreetViewPanorama(ref.current, {
        pano, visible: true, addressControl: false, showRoadLabels: false, fullscreenControl: false, enableCloseButton: false,
        motionTracking: false, motionTrackingControl: false, imageDateControl: false, panControl: false, zoomControl: false, linksControl: true, clickToGo: true,
      });
      view.addListener('status_changed', () => { if (on && view!.getStatus() !== StreetViewStatus.OK) fail.current(); });
    }).catch(() => on && fail.current());
    const box = ref.current!;
    return () => { on = false; off(); if (view) { google.maps.event.clearInstanceListeners(view); view.setVisible(false); } box.replaceChildren(); };
  }, [pano]);
  return <div ref={ref} className="gg-photo" />;
}

export function Streetview({ q }: { q: Q<'streetview'> }) {
  const { locked, reveal, layout, setLayout } = usePlay();
  const { pin, confirm } = usePin(q);
  const [noPano, setNoPano] = useState(false);
  const [open, setOpen] = useState(false); // phones: globe instead of the picture
  const narrow = useNarrow();
  const want = reveal ? 'full' : narrow ? (open ? 'full' : 'hidden') : 'corner';
  useEffect(() => { if (layout !== want) setLayout(want); }, [layout, want, setLayout]);
  useEffect(() => () => setLayout('full'), [setLayout]);
  const street = !!q.pano && !noPano && !!getMapsKey();
  return <>
    {!reveal && <div className="gg-photo-box" style={{ visibility: narrow && open ? 'hidden' : undefined }}>
      {street ? <Panorama pano={q.pano!} onFail={() => setNoPano(true)} /> : <Satellite at={q.at} />}
    </div>}
    <Card title={reveal ? 'It was here' : 'Where is this?'} note={reveal || locked ? null : open && narrow ? `${Tap()} the globe to place your pin.` : street ? 'Look around, then place your pin.' : 'Seen from above. Drag and zoom, then place your pin.'}>
      {narrow && !reveal && <div className="gg-row">
        <button type="button" className="btn" aria-pressed={open} onClick={() => setOpen(!open)}>{open ? 'Back to the picture' : 'Open the globe'}</button>
        {open && !locked && <button type="button" className="btn primary" disabled={!pin} onClick={confirm}>Confirm</button>}
      </div>}
    </Card>
    {!narrow && !reveal && <div className="gg-corner-foot">{!locked && <Confirm ready={!!pin} onClick={confirm} />}</div>}
  </>;
}

function useNarrow(): boolean {
  const [query] = useState(() => matchMedia('(max-width: 760px)'));
  const [narrow, set] = useState(query.matches);
  useEffect(() => { const on = () => set(query.matches); query.addEventListener('change', on); return () => query.removeEventListener('change', on); }, [query]);
  return narrow;
}
