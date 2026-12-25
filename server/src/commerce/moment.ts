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

interface Reading {
  celsius: number;
  rainMm: number;
}
interface Source {
  name: string;
  url: (lat: number, lng: number) => string;
  read: (body: any) => Reading;
}

// Two free services without a key: either may refuse a shared hosting address.
const SOURCES: Source[] = [
  {
    name: "Open-Meteo",
    url: (lat, lng) =>
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation`,
    read: (body) => ({ celsius: Number(body.current.temperature_2m), rainMm: Number(body.current.precipitation) }),
  },
  {
    name: "wttr.in",
    url: (lat, lng) => `https://wttr.in/${lat},${lng}?format=j1`,
    read: (body) => {
      const now = (body.data ?? body).current_condition[0];
      return { celsius: Number(now.temp_C), rainMm: Number(now.precipMM) };
    },
  },
];

/** The first service to answer wins. They are sent a city centre, never where a customer is. */
export function cityWeather(fetcher: typeof fetch = fetch, now: () => number = Date.now): WeatherSource {
  const cache = new Map<City, { until: number; weather: Promise<Weather | undefined> }>();

  async function ask({ name, url, read }: Source, city: City): Promise<Reading> {
    try {
      const response = await fetcher(url(...CENTRES[city]), { signal: AbortSignal.timeout(3000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const reading = read(await response.json());
      if (!Number.isFinite(reading.celsius)) throw new Error("no temperature");
      return reading;
    } catch (error) {
      console.warn(`Weather from ${name} failed: ${(error as Error).message}`);
      throw error;
    }
  }

  async function load(city: City): Promise<Weather> {
    const { celsius, rainMm } = await Promise.any(SOURCES.map((source) => ask(source, city)));
    const sky = rainMm > 0 ? "rainy" : celsius >= 32 ? "hot" : celsius <= 18 ? "cold" : undefined;
    return { celsius: Math.round(celsius), sky };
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
