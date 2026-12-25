/** What time it is in India and what the weather is like, for suggestions that fit. */
import type { City } from "./vocabulary.js";

export type Period = "breakfast" | "lunch" | "snack" | "dinner" | "late night";
export type Sky = "rainy" | "hot" | "cold";
export interface Weather {
  celsius: number;
  sky?: Sky;
}
export type WeatherSource = (city: City) => Promise<Weather | undefined>;

export function periodAt(now: Date): Period {
  const hour = Math.floor(((now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440) / 60);
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "snack";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late night";
}

const CENTRES: Record<City, [number, number]> = {
  Bengaluru: [12.97, 77.59],
  Mumbai: [19.08, 72.88],
  Delhi: [28.61, 77.21],
  Hyderabad: [17.39, 78.49],
  Chennai: [13.08, 80.27],
  Pune: [18.52, 73.86],
};

const FRESH_MS = 30 * 60_000;
const RETRY_MS = 5 * 60_000;

/** Open-Meteo, which needs no key. It is sent a city centre, never where a customer is. */
export function openMeteo(fetcher: typeof fetch = fetch, now: () => number = Date.now): WeatherSource {
  const cache = new Map<City, { until: number; weather: Promise<Weather | undefined> }>();

  async function load(city: City): Promise<Weather | undefined> {
    const [lat, lng] = CENTRES[city];
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation`;
    const response = await fetcher(url, { signal: AbortSignal.timeout(1500) });
    const { current } = (await response.json()) as { current?: { temperature_2m?: unknown; precipitation?: unknown } };
    const celsius = current?.temperature_2m;
    if (!response.ok || typeof celsius !== "number") return undefined;
    const rain = typeof current?.precipitation === "number" && current.precipitation > 0;
    return { celsius: Math.round(celsius), sky: rain ? "rainy" : celsius >= 32 ? "hot" : celsius <= 18 ? "cold" : undefined };
  }

  return (city) => {
    const cached = cache.get(city);
    if (cached && cached.until > now()) return cached.weather;
    // Suggestions work without weather, so a failure is only remembered, never thrown.
    const weather = load(city).catch(() => undefined);
    const entry = { until: now() + FRESH_MS, weather };
    cache.set(city, entry);
    void weather.then((w) => {
      if (!w) entry.until = now() + RETRY_MS;
    });
    return weather;
  };
}

export function describeMoment(city: City, period: Period, weather?: Weather): string {
  const sky = weather ? `, ${weather.celsius}°C${weather.sky ? ` and ${weather.sky}` : ""}` : "";
  return `${period} time in ${city}${sky}`;
}
