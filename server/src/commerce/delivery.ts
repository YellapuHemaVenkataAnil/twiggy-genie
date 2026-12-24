/** ETA = preparation time + straight-line distance at a fixed speed. An estimate, not a promise. */
export const TRAVEL_SPEED_KMH = 25;

export interface Point {
  lat: number;
  lng: number;
}

export function distanceKm(a: Point, b: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function etaMinutes(prepMinutes: number, from: Point, to: Point): number {
  return Math.ceil(prepMinutes + (distanceKm(from, to) / TRAVEL_SPEED_KMH) * 60);
}

const IST_OFFSET_MINUTES = 330;

/** `hours` is "HH:MM-HH:MM" in Indian time and may cross midnight. */
export function withinOpenHours(hours: string, now: Date): boolean {
  const [open, close] = hours.split("-").map((time) => {
    const [h, m] = time.split(":").map(Number);
    return h! * 60 + m!;
  });
  const minute = (now.getUTCHours() * 60 + now.getUTCMinutes() + IST_OFFSET_MINUTES) % 1440;
  return open! <= close!
    ? minute >= open! && minute < close!
    : minute >= open! || minute < close!;
}

export interface Rules {
  /** Off by default: `is_open` alone decides, as the dataset README defines "closed". */
  enforceOpenHours: boolean;
  /** Seconds the simulator keeps an order in each status. */
  orderStepSeconds: number;
}

export function acceptsOrders(
  restaurant: { isOpen: boolean; openHours: string },
  rules: Rules,
  now = new Date(),
): boolean {
  return restaurant.isOpen && (!rules.enforceOpenHours || withinOpenHours(restaurant.openHours, now));
}
