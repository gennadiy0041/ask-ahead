// ZIP code -> a point on the map. Open-Meteo answers without a key. Only the ZIP is sent.
const API = 'https://geocoding-api.open-meteo.com/v1/search';

export async function findZip(zip, fetchFn = fetch) {
  const response = await fetchFn(`${API}?name=${encodeURIComponent(zip)}&count=10&countryCode=US`, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error('The place search did not answer.');
  const { results = [] } = await response.json();
  return pickPlace(results, zip);
}

/** The place whose own ZIP list has this ZIP. Anything else would be a guess. */
export function pickPlace(results, zip) {
  const r = results.find((x) => x.country_code === 'US' && (x.postcodes ?? []).includes(zip));
  if (!r) return null;
  const round = (x) => Math.round(x * 100) / 100;
  return { label: [r.name, r.admin1].filter(Boolean).join(', '), lat: round(r.latitude), lon: round(r.longitude), timeZone: r.timezone, zip };
}
