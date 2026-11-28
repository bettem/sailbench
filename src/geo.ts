// Where a map sits on the Earth, and the projection between the map's
// metres (x east, y south, from the north-west corner) and latitude/longitude.
// The map builders and the map imagery both use this, so they line up.

export interface GeoBox {
  north: number;
  south: number;
  west: number;
  east: number;
}

/** Equirectangular projection: fine over the few kilometres of a race course. */
export function projection({ north, south, west }: Pick<GeoBox, 'north' | 'south' | 'west'>) {
  const KX = Math.cos(((north + south) / 2) * Math.PI / 180) * 111320; // m per degree of longitude
  const KY = 110900;                                                   // m per degree of latitude
  return {
    KX, KY,
    project: ([lat, lon]: [number, number]): [number, number] => [(lon - west) * KX, (north - lat) * KY],
    unproject: (x: number, y: number): [lat: number, lon: number] => [north - y / KY, west + x / KX],
  };
}
