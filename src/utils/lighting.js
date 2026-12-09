/**
 * lighting.js — Solar time-of-day & azimuth lighting calculator for View3D.
 *
 * Computes sun directional position, color temperature, shadow/ambient balance,
 * and adaptive sky tone without altering project design state.
 */

export const DEFAULT_SUN_CONFIG = {
  enabled: false,
  hour: 13.0,      // 13:00 studio solar noon
  azimuthDeg: 145, // S-E angle
};

export const SUN_PRESETS = [
  { id: 'dawn',    label: 'Dawn',    hour: 6.5,  azimuthDeg: 85  },
  { id: 'morning', label: 'Morning', hour: 9.5,  azimuthDeg: 118 },
  { id: 'noon',    label: 'Noon',    hour: 13.0, azimuthDeg: 165 },
  { id: 'golden',  label: 'Golden',  hour: 17.75, azimuthDeg: 255 },
  { id: 'night',   label: 'Night',   hour: 21.0, azimuthDeg: 300 },
];

/**
 * Formats fractional hour (e.g. 17.75) as "17:45".
 */
export function formatSolarTime(hour = 13.0) {
  const clamped = Math.max(0, Math.min(24, Number(hour) || 0));
  const h = Math.floor(clamped) % 24;
  const m = Math.round((clamped - Math.floor(clamped)) * 60) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function lerp(a, b, t) {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function lerpHex(hexA, hexB, t) {
  const f = Math.max(0, Math.min(1, t));
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, f));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, f));
  const bl = Math.round(lerp(a & 255, b & 255, f));
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Computes Three.js sun light placement and intensity/color atmosphere
 * for a given hour [5..22], azimuth [0..360], and theme ('dark' | 'light').
 */
export function computeSunLighting({
  enabled = false,
  hour = 13.0,
  azimuthDeg = 145,
  theme = 'dark',
} = {}) {
  const isLight = theme === 'light';

  if (!enabled) {
    return {
      sunPosition: [10, 20, 10],
      sunColor: '#FFFFFF',
      sunIntensity: 1.0,
      ambientIntensity: isLight ? 0.68 : 0.5,
      hemiSkyColor: isLight ? '#F8F7F2' : '#CFE6E0',
      hemiGroundColor: isLight ? '#C7C3B8' : '#1E2426',
      hemiIntensity: isLight ? 0.32 : 0.25,
      skyBg: isLight ? '#E9E8E2' : '#101315',
      elevationDeg: 61,
      isDaylight: true,
    };
  }

  const h = Math.max(5.0, Math.min(22.0, Number(hour) || 13.0));
  const isDaylight = h >= 6.0 && h <= 18.75;

  // Compute solar elevation angle above horizon
  let elevationDeg;
  if (isDaylight) {
    // Smooth sine curve from 6:00 (6 deg) -> 12:30 peak (72 deg) -> 18:45 (6 deg)
    const dayProgress = (h - 6.0) / 12.75;
    elevationDeg = 6 + Math.sin(dayProgress * Math.PI) * 66;
  } else {
    // Moonlight angle during night hours
    elevationDeg = 28;
  }

  const elevRad = (elevationDeg * Math.PI) / 180;
  const azRad = ((Number(azimuthDeg) || 145) * Math.PI) / 180;
  const radius = 28;

  const y = Math.max(3.5, Math.sin(elevRad) * radius);
  const horiz = Math.cos(elevRad) * radius;
  const x = Math.sin(azRad) * horiz;
  const z = -Math.cos(azRad) * horiz;

  // Color & intensity curves
  let sunColor = '#FFF8EE';
  let sunIntensity = 1.15;
  let ambientIntensity = isLight ? 0.58 : 0.42;
  let hemiSkyColor = '#E6F4F1';
  let hemiGroundColor = isLight ? '#C9C5B8' : '#212729';
  let hemiIntensity = 0.35;
  let skyBg = isLight ? '#E9E8E2' : '#101315';

  if (!isDaylight) {
    // Cool silver moonlight
    sunColor = '#93C5FD';
    sunIntensity = 0.38;
    ambientIntensity = isLight ? 0.42 : 0.34;
    hemiSkyColor = '#334155';
    hemiGroundColor = '#0F172A';
    hemiIntensity = 0.28;
    skyBg = isLight ? '#232C3B' : '#0B1017';
  } else if (elevationDeg < 26) {
    // Dawn or Golden Hour warm low sun
    const warmT = 1 - Math.max(0, Math.min(1, (elevationDeg - 6) / 20));
    sunColor = lerpHex('#FFF4E0', '#FF9B4A', warmT);
    sunIntensity = lerp(1.15, 1.35, warmT);
    ambientIntensity = isLight ? lerp(0.58, 0.48, warmT) : lerp(0.45, 0.36, warmT);
    hemiSkyColor = lerpHex('#E6F4F1', '#FDBB74', warmT * 0.75);
    hemiGroundColor = isLight ? '#B89B82' : '#261D19';
    hemiIntensity = lerp(0.32, 0.42, warmT);
    skyBg = isLight
      ? lerpHex('#E9E8E2', '#EED8C5', warmT * 0.75)
      : lerpHex('#101315', '#1C1513', warmT * 0.8);
  } else {
    // High daytime sun
    const noonT = Math.max(0, Math.min(1, (elevationDeg - 26) / 46));
    sunColor = lerpHex('#FFF6E8', '#FFFFFF', noonT);
    sunIntensity = lerp(1.1, 1.32, noonT);
    ambientIntensity = isLight ? lerp(0.62, 0.74, noonT) : lerp(0.46, 0.56, noonT);
    skyBg = isLight
      ? lerpHex('#E7E8E4', '#EEF1F4', noonT * 0.6)
      : lerpHex('#101315', '#13191D', noonT * 0.65);
  }

  return {
    sunPosition: [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(z * 100) / 100],
    sunColor,
    sunIntensity,
    ambientIntensity,
    hemiSkyColor,
    hemiGroundColor,
    hemiIntensity,
    skyBg,
    elevationDeg: Math.round(elevationDeg),
    isDaylight,
  };
}
