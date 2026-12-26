import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GameData } from '../shared/data';

/** GameData that reads public/data (a checkout) or dist/data (a built image). */
export function diskData(root: string): GameData {
  const dir = [join(root, 'public/data'), join(root, 'dist/data')].find((d) => existsSync(join(d, 'world.json'))) ?? join(root, 'public/data');
  return new GameData(async (path) => {
    if (!/^[\w-]+(\/[\w-]+)*(\.[\w-]+)+$/.test(path)) throw new Error(`Unexpected data path: ${path}`);
    return JSON.parse(await readFile(join(dir, path), 'utf8')) as unknown;
  });
}
