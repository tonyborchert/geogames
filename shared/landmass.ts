import type { LngLat } from './types.ts';

type Box = [west: number, south: number, east: number, north: number];

/**
 * Parts of countries that cannot be reached over land from the rest of the country, as boxes. Routes run straight through a country,
 * so without this they would jump from Cabinda to Luanda or from Melilla to Madrid. Anything outside the boxes is the main part.
 *
 * Found from the map geometry: parts more than 5 km of water or foreign land away that hold a border point, a capital or a big city.
 * tests/engine-data.test.ts recomputes that and fails when this table no longer fits. The first matching box wins.
 */
const DETACHED: Record<string, Box[][]> = {
  AGO: [[[11.9, -5.8, 13.2, -4.3]]], // Cabinda
  ARG: [[[-68.8, -55.2, -65, -52.5]]], // Tierra del Fuego
  ARM: [[[45.47, 40.59, 45.57, 40.67]]], // Artsvashen
  AZE: [[[44.7, 38.8, 45.85, 39.8], [45.85, 38.8, 46.2, 39.4]]], // Nakhchivan
  BRN: [[[115.01, 4.2, 115.4, 5]]], // Temburong
  CHN: [[[108.5, 18.1, 111.1, 20.17]], [[121.95, 29.86, 122.45, 30.2]]], // Hainan, Zhoushan
  DNK: [[[10.97, 54.5, 12.7, 56.2]]], // Zealand
  ESP: [[[-5.4, 35.8, -5.25, 35.95]], [[-3, 35.2, -2.9, 35.4]], [[2.3, 39.2, 3.5, 40]]], // Ceuta, Melilla, Mallorca
  GBR: [[[-8.2, 54, -5.4, 55.3]]], // Northern Ireland
  // Batam, Nunukan, Sumatra, Java, Sulawesi, Papua, Timor, Lombok and Sumbawa; Borneo is the main part.
  IDN: [
    [[103.8, 0.9, 104.2, 1.2]], [[117.55, 3.96, 117.95, 4.18]], [[95.1, -5.95, 106.15, 5.7]], [[105.2, -8.9, 115.75, -5.87]],
    [[118.7, -5.75, 125.4, 1.8]], [[130.4, -9.2, 141.1, -0.3]], [[123.3, -10.4, 125.2, -8.9]], [[115.8, -9, 116.8, -8.1]],
  ],
  KOR: [[[126.1, 33.1, 127, 33.6]]], // Jeju
  MWI: [[[34.5, -12.15, 34.8, -11.95]]], // Likoma
  MYS: [[[100, 1.2, 104.4, 6.8]]], // the peninsula; Borneo is the main part
  OMN: [[[56.2, 25.18, 56.36, 25.35]], [[56.05, 25.58, 56.5, 26.4]]], // Madha, Musandam
  PSE: [[[34.1, 31.2, 34.6, 31.6]]], // Gaza
  RUS: [[[19.5, 54.3, 22.9, 55.35]]], // Kaliningrad
  TJK: [[[70.48, 39.76, 70.7, 39.9]]], // Vorukh
  TLS: [[[124, -9.55, 124.5, -9.15]]], // Oecusse
  TZA: [[[39.17, -6.5, 39.6, -5.7]]], // Zanzibar
  USA: [[[-180, 51, -129.9, 72]]], // Alaska
  UZB: [[[70.93, 39.86, 71.23, 40.16]], [[71.66, 39.89, 71.8, 40]]], // Sokh, Shohimardon
};

const within = ([x, y]: LngLat, [w, s, e, n]: Box) => x >= w && x <= e && y >= s && y <= n;

/** Name of the connected piece of land a point of this country lies on, e.g. "RUS" or "RUS/1" for Kaliningrad. */
export function landmassOf(country: string, at: LngLat): string {
  const i = (Object.hasOwn(DETACHED, country) ? DETACHED[country]! : []).findIndex(boxes => boxes.some(b => within(at, b)));
  return i < 0 ? country : `${country}/${i + 1}`;
}
