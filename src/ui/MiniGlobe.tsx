import { BORDERS, DZA, FRA, GRATICULE, LAND, SAU } from './globePaths.ts';

/** Decorative globe painted with the globe tokens of whatever design surrounds it. */
export function MiniGlobe({ detail = false, className = '' }: { detail?: boolean; className?: string }) {
  return (
    <svg className={`mini-globe ${className}`} viewBox="-40 -40 1080 1080" aria-hidden="true">
      <circle className="g-halo" cx="500" cy="500" r="520" />
      <circle className="g-sea" cx="500" cy="500" r="500" />
      <path className="g-grid" d={GRATICULE} />
      <path className="g-shelf" d={LAND} />
      <path className="g-land" d={LAND} />
      <path className="g-alt" d={SAU + FRA} />
      <path className="g-hit" d={DZA} />
      {detail && <path className="g-border" d={BORDERS} />}
      {detail && (
        <g className="g-route">
          <path d="M434 335Q560 380 628 490T694 740" />
          <circle cx="434" cy="335" r="13" /><circle cx="694" cy="740" r="13" />
        </g>
      )}
      <circle className="g-rim" cx="500" cy="500" r="500" />
    </svg>
  );
}
