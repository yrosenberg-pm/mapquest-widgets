/** Map ISO 3166-1 alpha-2 codes to HERE API country codes (alpha-3). */
const HERE_COUNTRY_CODES: Record<string, string> = {
  US: 'USA',
  GB: 'GBR',
  FR: 'FRA',
  DE: 'DEU',
  JP: 'JPN',
  AU: 'AUS',
  CA: 'CAN',
  MX: 'MEX',
  SG: 'SGP',
  AE: 'ARE',
  IN: 'IND',
  BR: 'BRA',
};

export function toHereCountryCode(iso2: string): string {
  // Accepts a single code or a comma-separated list ("US,CA,MX").
  // HERE rejects the whole filter unless every code is ISO-3.
  return iso2
    .split(',')
    .map((part) => {
      const key = part.trim().toUpperCase();
      return HERE_COUNTRY_CODES[key] ?? key;
    })
    .filter(Boolean)
    .join(',');
}
