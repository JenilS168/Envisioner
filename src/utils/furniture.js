/**
 * furniture.js — Architectural & Interior Catalog, Footprint Geometry, and SAT Collision.
 *
 * Includes 30 residential, commercial, kitchen, bath/MEP, and outdoor fixtures
 * organized by category while preserving full backward-compatibility with legacy
 * projects, starter templates, and ML floorplan exports.
 */

export const FURNITURE_CATEGORIES = [
  'Living & Lounge',
  'Bedroom & Study',
  'Dining & Kitchen',
  'Bath & Utility',
  'Architectural & Outdoor',
];

export const FURNITURE_CATALOG = {
  // Living & Lounge
  sofa:            { footprintW: 2.1,  footprintD: 0.95, height: 0.80, label: 'Sofa',             shortCode: 'SOFA',  category: 'Living & Lounge',       color: '#7c6f64' },
  l_sofa:          { footprintW: 2.4,  footprintD: 1.70, height: 0.82, label: 'L-Sectional Sofa', shortCode: 'L-SOF', category: 'Living & Lounge',       color: '#6d6359' },
  armchair:        { footprintW: 0.85, footprintD: 0.85, height: 0.82, label: 'Armchair',         shortCode: 'ACHR',  category: 'Living & Lounge',       color: '#8d7b68' },
  coffee_table:    { footprintW: 1.2,  footprintD: 0.60, height: 0.45, label: 'Coffee Table',     shortCode: 'CTBL',  category: 'Living & Lounge',       color: '#785c42' },
  tv_console:      { footprintW: 1.8,  footprintD: 0.45, height: 0.55, label: 'TV Media Unit',    shortCode: 'TV',    category: 'Living & Lounge',       color: '#474a51' },
  bookshelf:       { footprintW: 1.4,  footprintD: 0.36, height: 1.90, label: 'Bookcase',         shortCode: 'BOOK',  category: 'Living & Lounge',       color: '#6b5344' },
  rug:             { footprintW: 2.4,  footprintD: 1.60, height: 0.02, label: 'Area Rug',         shortCode: 'RUG',   category: 'Living & Lounge',       color: '#9f8f7c' },
  chair:           { footprintW: 0.5,  footprintD: 0.50, height: 0.85, label: 'Chair',            shortCode: 'CHR',   category: 'Living & Lounge',       color: '#8a7968' },

  // Bedroom & Study
  bed:             { footprintW: 1.6,  footprintD: 2.00, height: 0.55, label: 'Bed',              shortCode: 'BED',   category: 'Bedroom & Study',       color: '#a89078' },
  king_bed:        { footprintW: 2.0,  footprintD: 2.10, height: 0.60, label: 'King Bed',         shortCode: 'KING',  category: 'Bedroom & Study',       color: '#9c836c' },
  nightstand:      { footprintW: 0.5,  footprintD: 0.45, height: 0.55, label: 'Nightstand',       shortCode: 'NSTD',  category: 'Bedroom & Study',       color: '#785d44' },
  wardrobe:        { footprintW: 1.5,  footprintD: 0.60, height: 2.00, label: 'Wardrobe',         shortCode: 'WARD',  category: 'Bedroom & Study',       color: '#6b5344' },
  dresser:         { footprintW: 1.3,  footprintD: 0.50, height: 0.90, label: 'Dresser',          shortCode: 'DRES',  category: 'Bedroom & Study',       color: '#735a43' },
  desk:            { footprintW: 1.4,  footprintD: 0.70, height: 0.75, label: 'Desk',             shortCode: 'DESK',  category: 'Bedroom & Study',       color: '#5c6f7e' },

  // Dining & Kitchen
  dining_set:      { footprintW: 1.8,  footprintD: 0.90, height: 0.75, label: 'Dining Set',       shortCode: 'DINE',  category: 'Dining & Kitchen',      color: '#8a6648' },
  dining_round:    { footprintW: 1.2,  footprintD: 1.20, height: 0.75, label: 'Round Dining',     shortCode: 'RDIN',  category: 'Dining & Kitchen',      color: '#826046' },
  table:           { footprintW: 1.4,  footprintD: 0.80, height: 0.75, label: 'Table',            shortCode: 'TBL',   category: 'Dining & Kitchen',      color: '#917052' },
  kitchen_counter: { footprintW: 2.4,  footprintD: 0.65, height: 0.90, label: 'Kitchen Counter',  shortCode: 'CNTR',  category: 'Dining & Kitchen',      color: '#7a8490' },
  kitchen_island:  { footprintW: 2.2,  footprintD: 1.00, height: 0.92, label: 'Kitchen Island',   shortCode: 'ISLD',  category: 'Dining & Kitchen',      color: '#697482' },
  fridge:          { footprintW: 0.85, footprintD: 0.78, height: 1.85, label: 'Refrigerator',     shortCode: 'FRID',  category: 'Dining & Kitchen',      color: '#8d99ae' },
  stove:           { footprintW: 0.78, footprintD: 0.68, height: 0.90, label: 'Range & Oven',     shortCode: 'STOV',  category: 'Dining & Kitchen',      color: '#4b525c' },

  // Bath & Utility
  toilet:          { footprintW: 0.45, footprintD: 0.68, height: 0.78, label: 'Toilet',           shortCode: 'WC',    category: 'Bath & Utility',        color: '#b8c4cf' },
  sink:            { footprintW: 0.7,  footprintD: 0.52, height: 0.85, label: 'Sink Vanity',      shortCode: 'SINK',  category: 'Bath & Utility',        color: '#9fb0bf' },
  double_vanity:   { footprintW: 1.4,  footprintD: 0.55, height: 0.85, label: 'Double Vanity',    shortCode: 'VAN2',  category: 'Bath & Utility',        color: '#8da0b2' },
  shower:          { footprintW: 0.95, footprintD: 0.95, height: 2.10, label: 'Shower',           shortCode: 'SHWR',  category: 'Bath & Utility',        color: '#6488a3' },
  bathtub:         { footprintW: 1.7,  footprintD: 0.80, height: 0.60, label: 'Bathtub',          shortCode: 'TUB',   category: 'Bath & Utility',        color: '#cbd5e1' },
  washer_dryer:    { footprintW: 1.3,  footprintD: 0.68, height: 0.90, label: 'Washer / Dryer',   shortCode: 'WASH',  category: 'Bath & Utility',        color: '#94a3b8' },

  // Architectural & Outdoor
  indoor_plant:    { footprintW: 0.55, footprintD: 0.55, height: 1.35, label: 'Indoor Planter',   shortCode: 'PLNT',  category: 'Architectural & Outdoor', color: '#4d7c58' },
  piano:           { footprintW: 1.5,  footprintD: 0.62, height: 1.20, label: 'Upright Piano',    shortCode: 'PNO',   category: 'Architectural & Outdoor', color: '#383230' },
  patio_lounger:   { footprintW: 0.8,  footprintD: 1.95, height: 0.42, label: 'Patio Lounger',    shortCode: 'LNG',   category: 'Architectural & Outdoor', color: '#9e8e74' },
};

/** Effective footprint dimensions for a placed furniture item in metres. */
export function furnitureFootprint(item) {
  const cat = FURNITURE_CATALOG[item.type] || { footprintW: 1, footprintD: 1 };
  const s = item.scale ?? 1;
  return { w: cat.footprintW * s, d: cat.footprintD * s };
}

/**
 * Compute the 4 world-space corner points of a rotated rectangular footprint.
 * Supports arbitrary rotation (in degrees).
 */
export function furnitureCornersAt(cx, cy, w, d, rotDeg = 0) {
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = w / 2;
  const hd = d / 2;
  const local = [
    { x: -hw, y: -hd },
    { x:  hw, y: -hd },
    { x:  hw, y:  hd },
    { x: -hw, y:  hd },
  ];
  return local.map((p) => ({
    x: cx + p.x * cos - p.y * sin,
    y: cy + p.x * sin + p.y * cos,
  }));
}

export function furnitureCorners(item) {
  const { w, d } = furnitureFootprint(item);
  return furnitureCornersAt(item.x, item.y, w, d, item.rotation ?? 0);
}

/** Computes the 4 world-space corners of a wall segment treated as an oriented box. */
export function wallCorners(wall) {
  const dx = wall.end.x - wall.start.x;
  const dy = wall.end.y - wall.start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return [];
  const t = (wall.thickness ?? 0.2) / 2;
  const nx = (-dy / len) * t;
  const ny = (dx / len) * t;
  return [
    { x: wall.start.x + nx, y: wall.start.y + ny },
    { x: wall.end.x   + nx, y: wall.end.y   + ny },
    { x: wall.end.x   - nx, y: wall.end.y   - ny },
    { x: wall.start.x - nx, y: wall.start.y - ny },
  ];
}

/** Generic convex polygon SAT overlap check (touching edges within eps not overlapping). */
export function checkPolygonOverlap(polyA, polyB) {
  if (!polyA?.length || !polyB?.length) return false;
  const eps = 1e-4;
  for (const poly of [polyA, polyB]) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const nx = -(b.y - a.y);
      const ny =   b.x - a.x;
      const len = Math.hypot(nx, ny);
      if (len < 1e-9) continue;
      const ax = nx / len, ay = ny / len;

      let minA = Infinity, maxA = -Infinity;
      for (const p of polyA) {
        const proj = p.x * ax + p.y * ay;
        if (proj < minA) minA = proj;
        if (proj > maxA) maxA = proj;
      }

      let minB = Infinity, maxB = -Infinity;
      for (const p of polyB) {
        const proj = p.x * ax + p.y * ay;
        if (proj < minB) minB = proj;
        if (proj > maxB) maxB = proj;
      }

      if (maxA <= minB + eps || maxB <= minA + eps) return false;
    }
  }
  return true;
}

export const checkPolygonsOverlap = checkPolygonOverlap;

/** True if two furniture items overlap (floor rugs allow placing solid furniture on top). */
export function checkFurnitureOverlap(itemA, itemB) {
  if (!itemA || !itemB) return false;
  // Area rugs sit underneath furniture, so they only collide with other rugs or walls
  if ((itemA.type === 'rug') !== (itemB.type === 'rug')) {
    return false;
  }
  return checkPolygonOverlap(furnitureCorners(itemA), furnitureCorners(itemB));
}

/** True if a furniture item overlaps with a wall segment (treated as an oriented box). */
export function checkFurnitureWallOverlap(item, wall) {
  const wc = wallCorners(wall);
  if (!wc.length) return false;
  return checkPolygonOverlap(furnitureCorners(item), wc);
}
