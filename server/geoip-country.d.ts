declare module 'geoip-country' {
  interface LookupResult {
    range: [number, number];
    country: string;
  }
  const geoip: {
    lookup(ip: string): LookupResult | null;
  };
  export default geoip;
}
