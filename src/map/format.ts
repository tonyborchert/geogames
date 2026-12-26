export const fmtKm = (km: number) => `${km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString('en-US')} km`;
