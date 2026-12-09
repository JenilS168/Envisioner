/**
 * blueprintExport.js — Vector Architectural Sheet (.SVG) & Print-Ready (.PNG) exporter.
 *
 * Produces a standalone, clean 2D drafting sheet complete with title block,
 * graphic scale bar, north arrow, wall dimension strings, room area callouts,
 * fenestration swings/glazing, stair treads, and furniture footprints.
 */

import { floorRoomLoops } from './geometry.js';
import { FURNITURE_CATALOG } from './furniture.js';
import { getStairPolygons, getSpiralRadius } from './stairs.js';
import { getDoorStyleId, getWindowStyleId } from './openings.js';

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getBlueprintPalette(theme = 'light') {
  if (theme === 'dark') {
    return {
      bg: '#101315',
      sheetBorder: '#2A3035',
      gridFine: 'rgba(255, 255, 255, 0.04)',
      gridBold: 'rgba(255, 255, 255, 0.09)',
      roomFill: 'rgba(47, 196, 151, 0.06)',
      wallFill: '#DFE4E8',
      wallCasing: '#0D0F10',
      dimText: '#99A2A1',
      dimLine: 'rgba(153, 162, 161, 0.45)',
      roomCode: '#99A2A1',
      roomArea: '#2FC497',
      door: '#F59E0B',
      window: '#38BDF8',
      stairFill: 'rgba(47, 196, 151, 0.16)',
      stairStroke: '#2FC497',
      furnFill: 'rgba(227, 231, 230, 0.08)',
      furnStroke: 'rgba(227, 231, 230, 0.35)',
      furnText: '#E3E7E6',
      titleBg: '#131618',
      titleText: '#E3E7E6',
      titleMuted: '#99A2A1',
      accent: '#2FC497',
    };
  }
  return {
    bg: '#F6F5F0',
    sheetBorder: '#C9C6BC',
    gridFine: 'rgba(24, 26, 24, 0.05)',
    gridBold: 'rgba(24, 26, 24, 0.11)',
    roomFill: 'rgba(13, 148, 136, 0.045)',
    wallFill: '#232623',
    wallCasing: '#181A18',
    dimText: '#545852',
    dimLine: 'rgba(84, 88, 82, 0.45)',
    roomCode: '#545852',
    roomArea: '#0D9488',
    door: '#B45309',
    window: '#0284C7',
    stairFill: 'rgba(13, 148, 136, 0.14)',
    stairStroke: '#0D9488',
    furnFill: 'rgba(24, 26, 24, 0.06)',
    furnStroke: 'rgba(24, 26, 24, 0.36)',
    furnText: '#181A18',
    titleBg: '#EEEDE8',
    titleText: '#181A18',
    titleMuted: '#545852',
    accent: '#0D9488',
  };
}

/**
 * Generates a complete architectural sheet SVG string for a given floor.
 */
export function buildBlueprintSvg(
  floor,
  {
    projectName = 'Untitled Project',
    theme = 'light',
    sheetWidth = 1400,
    sheetHeight = 960,
  } = {}
) {
  const p = getBlueprintPalette(theme);
  const walls = floor?.walls || [];
  const doors = floor?.doors || [];
  const windows = floor?.windows || [];
  const furniture = floor?.furniture || [];
  const stairs = floor?.stairs || [];
  const loops = floorRoomLoops(floor || {});
  const totalArea = loops.reduce((s, l) => s + (l.area || 0), 0);

  // Compute plan bounding box in world metres
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const w of walls) {
    minX = Math.min(minX, w.start.x, w.end.x);
    minY = Math.min(minY, w.start.y, w.end.y);
    maxX = Math.max(maxX, w.start.x, w.end.x);
    maxY = Math.max(maxY, w.start.y, w.end.y);
  }
  for (const f of furniture) {
    minX = Math.min(minX, f.x - 1);
    minY = Math.min(minY, f.y - 1);
    maxX = Math.max(maxX, f.x + 1);
    maxY = Math.max(maxY, f.y + 1);
  }
  for (const s of stairs) {
    minX = Math.min(minX, s.x - 2);
    minY = Math.min(minY, s.y - 2);
    maxX = Math.max(maxX, s.x + 2);
    maxY = Math.max(maxY, s.y + 2);
  }

  if (!Number.isFinite(minX)) {
    minX = -5;
    maxX = 5;
    minY = -4;
    maxY = 4;
  }

  const margin = 48;
  const titleBarH = 88;
  const drawLeft = margin;
  const drawTop = margin;
  const drawW = sheetWidth - margin * 2;
  const drawH = sheetHeight - margin * 2 - titleBarH;

  const spanX = Math.max(2, maxX - minX);
  const spanY = Math.max(2, maxY - minY);
  const pxPerMeter = Math.min((drawW * 0.78) / spanX, (drawH * 0.78) / spanY);
  const clampedScale = Math.max(12, Math.min(110, pxPerMeter));

  const worldCenterX = (minX + maxX) / 2;
  const worldCenterY = (minY + maxY) / 2;
  const svgCenterX = drawLeft + drawW / 2;
  const svgCenterY = drawTop + drawH / 2;

  const toX = (wx) => svgCenterX + (wx - worldCenterX) * clampedScale;
  const toY = (wy) => svgCenterY + (wy - worldCenterY) * clampedScale;

  const gridSpacingPx = clampedScale * 0.5;
  const boldSpacingPx = clampedScale * 2.5;
  const scaleBarMeters = clampedScale >= 60 ? 2 : 5;
  const scaleBarPx = scaleBarMeters * clampedScale;

  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetWidth}" height="${sheetHeight}" viewBox="0 0 ${sheetWidth} ${sheetHeight}">`
  );
  parts.push(`<defs>`);
  parts.push(
    `<pattern id="bp-grid-fine" width="${gridSpacingPx.toFixed(2)}" height="${gridSpacingPx.toFixed(2)}" patternUnits="userSpaceOnUse"><path d="M ${gridSpacingPx.toFixed(2)} 0 L 0 0 0 ${gridSpacingPx.toFixed(2)}" fill="none" stroke="${p.gridFine}" stroke-width="1"/></pattern>`
  );
  parts.push(
    `<pattern id="bp-grid-bold" width="${boldSpacingPx.toFixed(2)}" height="${boldSpacingPx.toFixed(2)}" patternUnits="userSpaceOnUse"><path d="M ${boldSpacingPx.toFixed(2)} 0 L 0 0 0 ${boldSpacingPx.toFixed(2)}" fill="none" stroke="${p.gridBold}" stroke-width="1"/></pattern>`
  );
  parts.push(`<clipPath id="bp-viewport-clip"><rect x="${drawLeft}" y="${drawTop}" width="${drawW}" height="${drawH}"/></clipPath>`);
  parts.push(`</defs>`);

  // Sheet background & grid
  parts.push(`<rect width="${sheetWidth}" height="${sheetHeight}" fill="${p.bg}"/>`);
  parts.push(`<rect x="${drawLeft}" y="${drawTop}" width="${drawW}" height="${drawH}" fill="url(#bp-grid-fine)"/>`);
  parts.push(`<rect x="${drawLeft}" y="${drawTop}" width="${drawW}" height="${drawH}" fill="url(#bp-grid-bold)"/>`);

  // Drawing frame
  parts.push(`<rect x="${drawLeft}" y="${drawTop}" width="${drawW}" height="${sheetHeight - margin * 2}" fill="none" stroke="${p.sheetBorder}" stroke-width="1.5"/>`);

  // Clipped architectural plan geometry
  parts.push(`<g clip-path="url(#bp-viewport-clip)">`);

  // Closed rooms
  for (const loop of loops) {
    const pts = loop.points.map((pt) => `${toX(pt.x).toFixed(2)},${toY(pt.y).toFixed(2)}`).join(' ');
    parts.push(`<polygon points="${pts}" fill="${p.roomFill}" stroke="none"/>`);
  }

  // Furniture footprints
  for (const item of furniture) {
    const cat = FURNITURE_CATALOG[item.type] || { footprintW: 1, footprintD: 1, label: item.type };
    const wPx = cat.footprintW * (item.scale ?? 1) * clampedScale;
    const hPx = cat.footprintD * (item.scale ?? 1) * clampedScale;
    const cx = toX(item.x);
    const cy = toY(item.y);
    const rot = item.rotation ?? 0;
    const lbl = cat.shortCode || String(item.type || 'ITEM').slice(0, 5).toUpperCase();
    const isRound = item.type === 'dining_round' || item.type === 'indoor_plant';
    const isDashed = item.type === 'rug';
    parts.push(
      `<g transform="translate(${cx.toFixed(2)},${cy.toFixed(2)}) rotate(${rot})">` +
        (isRound
          ? `<ellipse cx="0" cy="0" rx="${(wPx / 2).toFixed(2)}" ry="${(hPx / 2).toFixed(2)}" fill="${p.furnFill}" stroke="${p.furnStroke}" stroke-width="1.2"/>`
          : `<rect x="${(-wPx / 2).toFixed(2)}" y="${(-hPx / 2).toFixed(2)}" width="${wPx.toFixed(2)}" height="${hPx.toFixed(2)}" rx="3" fill="${p.furnFill}" stroke="${p.furnStroke}" stroke-width="1.2"${isDashed ? ' stroke-dasharray="4 3"' : ''}/>`) +
        `<text x="0" y="3.5" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="${Math.max(8, Math.min(12, Math.min(wPx, hPx) * 0.25)).toFixed(1)}" font-weight="600" fill="${p.furnText}">${escapeXml(lbl)}</text>` +
      `</g>`
    );
  }

  // Stairs
  for (const stair of stairs) {
    const polys = getStairPolygons(stair);
    if (stair.type === 'spiral') {
      const rPx = getSpiralRadius(stair) * clampedScale;
      const cx = toX(stair.x);
      const cy = toY(stair.y);
      const rot = stair.rotation ?? 0;
      const steps = Math.max(10, Math.min(20, stair.stepCount ?? 15));
      let spokes = '';
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        spokes += `<line x1="0" y1="0" x2="${(Math.cos(a) * rPx).toFixed(2)}" y2="${(Math.sin(a) * rPx).toFixed(2)}" stroke="${p.stairStroke}" stroke-width="0.9" opacity="0.65"/>`;
      }
      parts.push(
        `<g transform="translate(${cx.toFixed(2)},${cy.toFixed(2)}) rotate(${rot})">` +
          `<circle cx="0" cy="0" r="${rPx.toFixed(2)}" fill="${p.stairFill}" stroke="${p.stairStroke}" stroke-width="1.4"/>` +
          spokes +
          `<circle cx="0" cy="0" r="${Math.max(3, rPx * 0.14).toFixed(2)}" fill="${p.stairStroke}"/>` +
        `</g>`
      );
      continue;
    }
    for (const poly of polys) {
      const pts = poly.map((pt) => `${toX(pt.x).toFixed(2)},${toY(pt.y).toFixed(2)}`).join(' ');
      parts.push(`<polygon points="${pts}" fill="${p.stairFill}" stroke="${p.stairStroke}" stroke-width="1.4"/>`);
    }
  }

  // Walls (casing + body)
  for (const w of walls) {
    const x1 = toX(w.start.x);
    const y1 = toY(w.start.y);
    const x2 = toX(w.end.x);
    const y2 = toY(w.end.y);
    const sw = Math.max(3, (w.thickness ?? 0.2) * clampedScale);
    parts.push(
      `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${p.wallCasing}" stroke-width="${(sw + 2.5).toFixed(2)}" stroke-linecap="square"/>`
    );
    parts.push(
      `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${p.wallFill}" stroke-width="${sw.toFixed(2)}" stroke-linecap="square"/>`
    );
  }

  // Doors (gap + style-specific architectural symbol)
  const wallMap = new Map(walls.map((w) => [w.id, w]));
  for (const d of doors) {
    const w = wallMap.get(d.wallId);
    if (!w) continue;
    const style = getDoorStyleId(d);
    const x1 = toX(w.start.x);
    const y1 = toY(w.start.y);
    const x2 = toX(w.end.x);
    const y2 = toY(w.end.y);
    const cx = x1 + d.position * (x2 - x1);
    const cy = y1 + d.position * (y2 - y1);
    const deg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    const dw = (d.width ?? 0.9) * clampedScale;
    const boxH = Math.max(8, 0.28 * clampedScale);
    const arcAng = d.isOpen ? Math.PI / 2 : Math.PI / 3;
    const sx = d.hingeSide === 'right' ? -1 : 1;
    const sy = d.swingDir === -1 ? -1 : 1;

    let sym = `<rect x="${(-dw / 2).toFixed(2)}" y="${(-boxH / 2).toFixed(2)}" width="${dw.toFixed(2)}" height="${boxH.toFixed(2)}" fill="${p.bg}" stroke="${p.door}" stroke-width="1.4"/>`;
    if (style === 'sliding') {
      sym += `<line x1="${(-dw / 2).toFixed(2)}" y1="-2" x2="2" y2="-2" stroke="${p.door}" stroke-width="1.5"/>` +
             `<line x1="-2" y1="2" x2="${(dw / 2).toFixed(2)}" y2="2" stroke="${p.door}" stroke-width="1.5"/>`;
    } else if (style === 'pocket') {
      sym += `<rect x="${(dw / 2).toFixed(2)}" y="${(-boxH * 0.28).toFixed(2)}" width="${(dw * 0.85).toFixed(2)}" height="${(boxH * 0.56).toFixed(2)}" fill="none" stroke="${p.door}" stroke-width="1" stroke-dasharray="3 2"/>` +
             `<line x1="${(-dw / 2).toFixed(2)}" y1="0" x2="${(dw * 0.1).toFixed(2)}" y2="0" stroke="${p.door}" stroke-width="1.6"/>`;
    } else if (style === 'double' || style === 'bifold') {
      const hw = dw / 2;
      const ex1 = -hw + hw * Math.cos(arcAng);
      const ey1 = hw * Math.sin(arcAng);
      const ex2 = hw - hw * Math.cos(arcAng);
      const ey2 = hw * Math.sin(arcAng);
      const dash = style === 'bifold' ? ' stroke-dasharray="3 2"' : '';
      sym += `<path d="M ${(-hw).toFixed(2)} 0 L ${ex1.toFixed(2)} ${ey1.toFixed(2)} M 0 0 A ${hw.toFixed(2)} ${hw.toFixed(2)} 0 0 1 ${ex1.toFixed(2)} ${ey1.toFixed(2)}" fill="none" stroke="${p.door}" stroke-width="1.2"${dash}/>` +
             `<path d="M ${hw.toFixed(2)} 0 L ${ex2.toFixed(2)} ${ey2.toFixed(2)} M 0 0 A ${hw.toFixed(2)} ${hw.toFixed(2)} 0 0 0 ${ex2.toFixed(2)} ${ey2.toFixed(2)}" fill="none" stroke="${p.door}" stroke-width="1.2"${dash}/>`;
    } else {
      const ex = -dw / 2 + dw * Math.cos(arcAng);
      const ey = (dw / 2) * Math.sin(arcAng);
      sym += `<path d="M ${(-dw / 2).toFixed(2)} 0 A ${(dw / 2).toFixed(2)} ${(dw / 2).toFixed(2)} 0 0 1 ${ex.toFixed(2)} ${ey.toFixed(2)}" fill="none" stroke="${p.door}" stroke-width="1.3"/>`;
      if (style === 'entry') {
        sym += `<line x1="${(-dw * 0.35).toFixed(2)}" y1="${(-boxH / 2).toFixed(2)}" x2="${(-dw * 0.35).toFixed(2)}" y2="${(boxH / 2).toFixed(2)}" stroke="${p.door}" stroke-width="1"/>` +
               `<line x1="${(dw * 0.35).toFixed(2)}" y1="${(-boxH / 2).toFixed(2)}" x2="${(dw * 0.35).toFixed(2)}" y2="${(boxH / 2).toFixed(2)}" stroke="${p.door}" stroke-width="1"/>`;
      }
    }
    parts.push(`<g transform="translate(${cx.toFixed(2)},${cy.toFixed(2)}) rotate(${deg.toFixed(2)}) scale(${sx},${sy})">${sym}</g>`);
  }

  // Windows
  for (const win of windows) {
    const w = wallMap.get(win.wallId);
    if (!w) continue;
    const style = getWindowStyleId(win);
    const x1 = toX(w.start.x);
    const y1 = toY(w.start.y);
    const x2 = toX(w.end.x);
    const y2 = toY(w.end.y);
    const cx = x1 + win.position * (x2 - x1);
    const cy = y1 + win.position * (y2 - y1);
    const deg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    const ww = (win.width ?? 1.2) * clampedScale;
    const wh = Math.max(8, 0.22 * clampedScale);
    let wSym = '';
    if (style === 'bay') {
      const bayD = Math.max(8, Math.min(18, ww * 0.18));
      const pts = `${(-ww / 2).toFixed(2)},${(wh / 2).toFixed(2)} ${(-ww * 0.3).toFixed(2)},${(wh / 2 + bayD).toFixed(2)} ${(ww * 0.3).toFixed(2)},${(wh / 2 + bayD).toFixed(2)} ${(ww / 2).toFixed(2)},${(wh / 2).toFixed(2)}`;
      wSym = `<rect x="${(-ww / 2).toFixed(2)}" y="${(-wh / 2).toFixed(2)}" width="${ww.toFixed(2)}" height="${wh.toFixed(2)}" fill="${p.bg}" stroke="${p.window}" stroke-width="1.3"/>` +
             `<polygon points="${pts}" fill="${p.bg}" stroke="${p.window}" stroke-width="1.5"/>`;
    } else if (style === 'sliding') {
      wSym = `<rect x="${(-ww / 2).toFixed(2)}" y="${(-wh / 2).toFixed(2)}" width="${ww.toFixed(2)}" height="${wh.toFixed(2)}" fill="${p.bg}" stroke="${p.window}" stroke-width="1.5"/>` +
             `<line x1="${(-ww / 2).toFixed(2)}" y1="-1.5" x2="2" y2="-1.5" stroke="${p.window}" stroke-width="1.2"/>` +
             `<line x1="-2" y1="1.5" x2="${(ww / 2).toFixed(2)}" y2="1.5" stroke="${p.window}" stroke-width="1.2"/>`;
    } else if (style === 'picture') {
      wSym = `<rect x="${(-ww / 2).toFixed(2)}" y="${(-wh / 2).toFixed(2)}" width="${ww.toFixed(2)}" height="${wh.toFixed(2)}" fill="${p.bg}" stroke="${p.window}" stroke-width="1.5"/>` +
             `<line x1="${(-ww / 2).toFixed(2)}" y1="0" x2="${(ww / 2).toFixed(2)}" y2="0" stroke="${p.window}" stroke-width="1.4"/>`;
    } else {
      wSym = `<rect x="${(-ww / 2).toFixed(2)}" y="${(-wh / 2).toFixed(2)}" width="${ww.toFixed(2)}" height="${wh.toFixed(2)}" fill="${p.bg}" stroke="${p.window}" stroke-width="1.5"/>` +
             `<line x1="${(-ww / 2).toFixed(2)}" y1="0" x2="${(ww / 2).toFixed(2)}" y2="0" stroke="${p.window}" stroke-width="1.1"/>` +
             `<line x1="0" y1="${(-wh / 2).toFixed(2)}" x2="0" y2="${(wh / 2).toFixed(2)}" stroke="${p.window}" stroke-width="1.1"/>`;
    }
    parts.push(`<g transform="translate(${cx.toFixed(2)},${cy.toFixed(2)}) rotate(${deg.toFixed(2)})">${wSym}</g>`);
  }

  // Wall length callouts
  for (const w of walls) {
    const lenM = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
    if (lenM < 0.35) continue;
    const x1 = toX(w.start.x);
    const y1 = toY(w.start.y);
    const x2 = toX(w.end.x);
    const y2 = toY(w.end.y);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const pxLen = Math.hypot(dx, dy) || 1;
    const nx = -dy / pxLen;
    const ny = dx / pxLen;
    const mx = (x1 + x2) / 2 + nx * 16;
    const my = (y1 + y2) / 2 + ny * 16;
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (deg > 90 || deg < -90) deg += 180;
    parts.push(
      `<text x="${mx.toFixed(2)}" y="${my.toFixed(2)}" transform="rotate(${deg.toFixed(1)} ${mx.toFixed(2)} ${my.toFixed(2)})" text-anchor="middle" dominant-baseline="central" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="600" fill="${p.dimText}">${lenM.toFixed(2)} m</text>`
    );
  }

  // Room zone tags
  const roomsMeta = floor?.rooms || [];
  loops.forEach((loop, idx) => {
    if (!loop?.bounds) return;
    const cx = toX(loop.bounds.centerX);
    const cy = toY(loop.bounds.centerY);
    const customName = roomsMeta.find((r) => r.id === loop.id)?.name?.trim();
    const code = customName ? customName.toUpperCase() : `ROOM ${String(idx + 1).padStart(2, '0')}`;
    const areaTxt = `${(loop.area || 0).toFixed(1)} m²`;
    parts.push(
      `<text x="${cx.toFixed(2)}" y="${(cy - 6).toFixed(2)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" font-weight="600" letter-spacing="1.2" fill="${p.roomCode}">${escapeXml(code)}</text>`
    );
    parts.push(
      `<text x="${cx.toFixed(2)}" y="${(cy + 10).toFixed(2)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="12" font-weight="700" fill="${p.roomArea}">${escapeXml(areaTxt)}</text>`
    );
  });

  parts.push(`</g>`);

  // North Arrow (top-right inside viewport)
  const northX = drawLeft + drawW - 38;
  const northY = drawTop + 42;
  parts.push(`<g transform="translate(${northX}, ${northY})">`);
  parts.push(`<circle cx="0" cy="0" r="18" fill="${p.titleBg}" stroke="${p.sheetBorder}" stroke-width="1.2"/>`);
  parts.push(`<polygon points="0,-12 5,6 0,2 -5,6" fill="${p.accent}"/>`);
  parts.push(`<text x="0" y="29" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700" fill="${p.titleMuted}">N</text>`);
  parts.push(`</g>`);

  // Title Block Footer
  const tbTop = drawTop + drawH;
  parts.push(`<rect x="${drawLeft}" y="${tbTop}" width="${drawW}" height="${titleBarH}" fill="${p.titleBg}" stroke="${p.sheetBorder}" stroke-width="1.5"/>`);
  parts.push(`<line x1="${drawLeft + drawW - 440}" y1="${tbTop}" x2="${drawLeft + drawW - 440}" y2="${tbTop + titleBarH}" stroke="${p.sheetBorder}" stroke-width="1"/>`);
  parts.push(`<line x1="${drawLeft + drawW - 220}" y1="${tbTop}" x2="${drawLeft + drawW - 220}" y2="${tbTop + titleBarH}" stroke="${p.sheetBorder}" stroke-width="1"/>`);

  // Left block: Project Title & Floor
  parts.push(`<text x="${drawLeft + 22}" y="${tbTop + 26}" font-family="JetBrains Mono, monospace" font-size="10" font-weight="600" letter-spacing="1.6" fill="${p.accent}">ENVISIONER ARCHITECTURAL SHEET</text>`);
  parts.push(`<text x="${drawLeft + 22}" y="${tbTop + 52}" font-family="Space Grotesk, Inter, sans-serif" font-size="22" font-weight="700" fill="${p.titleText}">${escapeXml(projectName)}</text>`);
  parts.push(`<text x="${drawLeft + 22}" y="${tbTop + 72}" font-family="JetBrains Mono, monospace" font-size="11" fill="${p.titleMuted}">LEVEL: ${escapeXml(floor?.label || 'Ground Floor')} · UNITS: METRES</text>`);

  // Middle block: Metrics
  const midX = drawLeft + drawW - 418;
  parts.push(`<text x="${midX}" y="${tbTop + 28}" font-family="JetBrains Mono, monospace" font-size="10" fill="${p.titleMuted}">FLOOR AREA</text>`);
  parts.push(`<text x="${midX}" y="${tbTop + 54}" font-family="JetBrains Mono, monospace" font-size="18" font-weight="700" fill="${p.titleText}">${totalArea.toFixed(1)} m²</text>`);
  parts.push(`<text x="${midX}" y="${tbTop + 73}" font-family="JetBrains Mono, monospace" font-size="10.5" fill="${p.titleMuted}">${loops.length} rooms · ${walls.length} walls · ${doors.length} doors</text>`);

  // Right block: Scale bar + date
  const rightX = drawLeft + drawW - 198;
  const barY = tbTop + 34;
  parts.push(`<text x="${rightX}" y="${tbTop + 22}" font-family="JetBrains Mono, monospace" font-size="10" fill="${p.titleMuted}">GRAPHIC SCALE (0 – ${scaleBarMeters}.0 m)</text>`);
  parts.push(`<path d="M ${rightX} ${barY - 4} L ${rightX} ${barY + 3} L ${(rightX + scaleBarPx).toFixed(1)} ${barY + 3} L ${(rightX + scaleBarPx).toFixed(1)} ${barY - 4}" fill="none" stroke="${p.accent}" stroke-width="2"/>`);
  parts.push(`<text x="${rightX}" y="${tbTop + 53}" font-family="JetBrains Mono, monospace" font-size="10" fill="${p.titleText}">0m</text>`);
  parts.push(`<text x="${(rightX + scaleBarPx).toFixed(1)}" y="${tbTop + 53}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="10" fill="${p.accent}">${scaleBarMeters}.0 m</text>`);
  parts.push(`<text x="${rightX}" y="${tbTop + 73}" font-family="JetBrains Mono, monospace" font-size="9.5" fill="${p.titleMuted}">GENERATED ${escapeXml(new Date().toISOString().slice(0, 10))}</text>`);

  parts.push(`</svg>`);
  return parts.join('\n');
}

/**
 * Triggers a browser file download for any text/SVG/CSV payload.
 */
export function downloadTextFile(content, filename, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Triggers a browser file download from an existing data URL (e.g. canvas PNG snapshot).
 */
export function downloadDataUrl(dataUrl, filename) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Rasterizes an SVG sheet string onto a high-DPI offscreen canvas and downloads PNG.
 */
export function exportSvgAsPng(svgString, filename, width = 2100, height = 1440) {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(url);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) {
            reject(new Error('Failed to encode PNG image.'));
            return;
          }
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(pngUrl);
          resolve();
        }, 'image/png');
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to render blueprint SVG to PNG.'));
    };
    img.src = url;
  });
}
