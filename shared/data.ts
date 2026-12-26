import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import type { LandFile } from './land.ts';
import type { BorderPoints, City, SubdivisionData, WorldData } from './types.ts';

/** `path` is relative to public/data, e.g. "world.json" or "sub/DEU.json". */
export type LoadJson = (path: string) => Promise<unknown>;

/** Loads each data file once. Failed loads are forgotten so a retry can succeed. */
export class GameData {
  private cache = new Map<string, Promise<unknown>>();
  private load: LoadJson;

  constructor(load: LoadJson) { this.load = load; }

  private once<T>(key: string, make: () => Promise<T>): Promise<T> {
    let p = this.cache.get(key) as Promise<T> | undefined;
    if (!p) {
      p = make();
      this.cache.set(key, p);
      p.catch(() => this.cache.delete(key));
    }
    return p;
  }
  private file<T>(path: string): Promise<T> { return this.once(path, async () => (await this.load(path)) as T); }

  world(): Promise<WorldData> { return this.file('world.json'); }
  cities(): Promise<City[]> { return this.file('cities.json'); }
  borders(): Promise<BorderPoints> { return this.file('borders.json'); }
  /** Only for "Short trip"; about 230 kB compressed. */
  land(): Promise<LandFile> { return this.file('land.json'); }
  async sub(alpha3: string): Promise<SubdivisionData> { return this.file(`sub/${checkCode(alpha3)}.json`); }

  async geo(which: 'world' | string): Promise<GeoJSON.FeatureCollection> {
    const path = which === 'world' ? 'geo/world.topo.json' : `geo/sub-${checkCode(which)}.topo.json`;
    return this.once(`decoded:${path}`, async () => {
      const topo = (await this.load(path)) as Topology;
      const object = topo.objects.territories ?? Object.values(topo.objects)[0];
      return feature(topo, object as GeometryCollection);
    });
  }
}

function checkCode(alpha3: string): string {
  if (!/^[A-Z]{3}$/.test(alpha3)) throw new Error(`Not a country code: ${alpha3}`);
  return alpha3;
}
