// The maps you can race on. Each is a file in maps/ (built by the scripts
// in scripts/build-*.ts); its id is the file name.
//
// To add a map: build maps/<id>.json, import it here and add an entry.

import fremantle from '../maps/fremantle.json';
import canberra from '../maps/canberra.json';
import brisbane from '../maps/brisbane.json';
import type { MapData } from './sim/world.ts';
import type { GeoBox } from './geo.ts';

export interface MapInfo {
  id: string;
  data: MapData;
  /** A line or two about the venue and its course, for players (and LLMs). */
  description: string;
  /** Where the map is (its x/y origin is the north-west corner), for map imagery and the map builders. */
  geo: GeoBox;
}

export const MAPS: MapInfo[] = [
  {
    id: 'fremantle',
    data: fremantle,
    geo: { north: -32.025, south: -32.090, west: 115.695, east: 115.790 },
    description: 'Open water off Fremantle, Western Australia, on the SailGP Perth course, '
      + 'in the "Fremantle Doctor" sea breeze from the south-west.',
  },
  {
    id: 'canberra',
    data: canberra as MapData,
    geo: { north: -35.282, south: -35.316, west: 149.075, east: 149.16 },
    description: 'Lake Burley Griffin in Canberra: a windward-leeward course in the Central Basin, '
      + 'in the afternoon north-westerly. Flat water and little current, but watch for the islands and the shore.',
  },
  {
    id: 'brisbane',
    data: brisbane as MapData,
    geo: { north: -27.445, south: -27.505, west: 152.985, east: 153.06 },
    description: 'A race down the Brisbane River, from the Milton reach round South Bank and Kangaroo Point '
      + 'to the Story Bridge, in a winter westerly. The river is only about 250 m wide: '
      + 'mostly fast reaching, with tight bends and the banks close on both sides.',
  },
];

export const DEFAULT_MAP = 'fremantle';

export function findMap(id: string): MapInfo | undefined {
  return MAPS.find(m => m.id === id);
}

/** Which map a run was sailed on. Older run files only recorded the map's name. */
export function mapIdOf(run: { map: { id?: string; name: string } }): string | undefined {
  return run.map.id ?? MAPS.find(m => (m.data.name ?? '') === run.map.name)?.id;
}
