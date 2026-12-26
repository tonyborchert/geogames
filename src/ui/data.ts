import { GameData } from '@shared/data.ts';

export const data = new GameData(async (path) => {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${path}`);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json() as Promise<unknown>;
});
