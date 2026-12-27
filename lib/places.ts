/** Delivery areas with approximate coordinates, used for the distance part of the ETA. */
export const CITIES: Record<string, { name: string; lat: number; lng: number }[]> = {
  Bengaluru: [
    { name: 'MG Road', lat: 12.9756, lng: 77.6068 },
    { name: 'Koramangala', lat: 12.9352, lng: 77.6245 },
    { name: 'Indiranagar', lat: 12.9784, lng: 77.6408 },
    { name: 'Jayanagar', lat: 12.9299, lng: 77.5826 },
  ],
  Mumbai: [
    { name: 'Dadar', lat: 19.0178, lng: 72.8478 },
    { name: 'Bandra', lat: 19.0596, lng: 72.8295 },
    { name: 'Andheri', lat: 19.1136, lng: 72.8697 },
    { name: 'Powai', lat: 19.1176, lng: 72.906 },
  ],
  Delhi: [
    { name: 'Connaught Place', lat: 28.6315, lng: 77.2167 },
    { name: 'Karol Bagh', lat: 28.6519, lng: 77.1909 },
    { name: 'Hauz Khas', lat: 28.5494, lng: 77.2001 },
    { name: 'Lajpat Nagar', lat: 28.5677, lng: 77.2433 },
  ],
  Hyderabad: [
    { name: 'Banjara Hills', lat: 17.4156, lng: 78.4347 },
    { name: 'Hitech City', lat: 17.4435, lng: 78.3772 },
    { name: 'Charminar', lat: 17.3616, lng: 78.4747 },
    { name: 'Secunderabad', lat: 17.4399, lng: 78.4983 },
  ],
  Chennai: [
    { name: 'T. Nagar', lat: 13.0418, lng: 80.2341 },
    { name: 'Adyar', lat: 13.0012, lng: 80.2565 },
    { name: 'Anna Nagar', lat: 13.085, lng: 80.2101 },
    { name: 'Mylapore', lat: 13.0368, lng: 80.2676 },
  ],
  Pune: [
    { name: 'Shivajinagar', lat: 18.5308, lng: 73.8475 },
    { name: 'Koregaon Park', lat: 18.5362, lng: 73.894 },
    { name: 'Kothrud', lat: 18.5074, lng: 73.8077 },
    { name: 'Viman Nagar', lat: 18.5679, lng: 73.9143 },
  ],
};

const ALIASES: Record<string, string> = { bangalore: 'Bengaluru', bombay: 'Mumbai', madras: 'Chennai', 'new delhi': 'Delhi', poona: 'Pune' };

export function resolveCity(input?: string | null): string | null {
  const key = (input ?? '').trim().toLowerCase();
  if (!key) return null;
  return Object.keys(CITIES).find((c) => c.toLowerCase() === key) ?? ALIASES[key] ?? null;
}

export function resolveArea(city: string, area?: string | null) {
  const areas = CITIES[city];
  return areas.find((a) => a.name.toLowerCase() === (area ?? '').trim().toLowerCase()) ?? areas[0];
}
