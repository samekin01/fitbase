export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** 直線距離を実際の道のりに近づける係数（道は直線より長い） */
export const ROUTE_FACTOR = 1.3;

/** 直線距離から徒歩の目安（分）を出す。道のりを直線の1.3倍、分速80mとして計算する */
export function metersToWalkMinutes(meters: number): number {
  return Math.max(1, Math.ceil((meters * ROUTE_FACTOR) / 80));
}
