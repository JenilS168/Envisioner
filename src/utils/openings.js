/**
 * openings.js — Architectural Door & Window Type Catalog.
 *
 * Defines architectural door styles (hinged, double French, sliding patio,
 * pocket, bifold, entry w/ sidelights) and window styles (casement, slider,
 * picture, projecting bay, arched, clerestory) shared consistently across
 * 2D canvas, SVG blueprint export, 3D viewport, GLB export, and Inspector UI.
 */

export const DOOR_CATALOG = {
  single: {
    id: 'single',
    label: 'Single Hinged',
    shortLabel: 'Single',
    description: 'Standard single-leaf hinged interior or entry door',
    defaultWidth: 0.9,
    defaultHeight: 2.1,
    hasSwing: true,
    doubleLeaf: false,
  },
  double: {
    id: 'double',
    label: 'Double French',
    shortLabel: 'French',
    description: 'Paired double-leaf glazed or solid hinged doors',
    defaultWidth: 1.6,
    defaultHeight: 2.1,
    hasSwing: true,
    doubleLeaf: true,
  },
  sliding: {
    id: 'sliding',
    label: 'Sliding Patio',
    shortLabel: 'Slider',
    description: 'Two-panel bypass glazed sliding patio assembly',
    defaultWidth: 2.0,
    defaultHeight: 2.1,
    hasSwing: false,
    doubleLeaf: false,
  },
  pocket: {
    id: 'pocket',
    label: 'Pocket Door',
    shortLabel: 'Pocket',
    description: 'Space-saving leaf retracting into wall cavity',
    defaultWidth: 0.9,
    defaultHeight: 2.1,
    hasSwing: false,
    doubleLeaf: false,
  },
  bifold: {
    id: 'bifold',
    label: 'Bifold Closet',
    shortLabel: 'Bifold',
    description: 'Accordion folding double panel for closets & utility',
    defaultWidth: 1.5,
    defaultHeight: 2.1,
    hasSwing: true,
    doubleLeaf: true,
  },
  entry: {
    id: 'entry',
    label: 'Entry Sidelight',
    shortLabel: 'Entry',
    description: 'Primary entrance door flanked by vertical glazed sidelights',
    defaultWidth: 1.4,
    defaultHeight: 2.2,
    hasSwing: true,
    doubleLeaf: false,
  },
};

export const WINDOW_CATALOG = {
  casement: {
    id: 'casement',
    label: 'Casement Cross',
    shortLabel: 'Casement',
    description: 'Classic mullioned 4-pane architectural casement window',
    defaultWidth: 1.2,
    defaultHeight: 1.1,
    defaultSillHeight: 0.95,
  },
  sliding: {
    id: 'sliding',
    label: 'Horizontal Slider',
    shortLabel: 'Slider',
    description: 'Dual overlapping sash tracks with vertical center stile',
    defaultWidth: 1.6,
    defaultHeight: 1.1,
    defaultSillHeight: 0.95,
  },
  picture: {
    id: 'picture',
    label: 'Picture Span',
    shortLabel: 'Picture',
    description: 'Uninterrupted fixed architectural glass panoramic span',
    defaultWidth: 2.0,
    defaultHeight: 1.4,
    defaultSillHeight: 0.65,
  },
  bay: {
    id: 'bay',
    label: 'Bay Window',
    shortLabel: 'Bay',
    description: 'Three-faceted projecting bay assembly adding sill depth',
    defaultWidth: 2.1,
    defaultHeight: 1.3,
    defaultSillHeight: 0.7,
  },
  arched: {
    id: 'arched',
    label: 'Arched Transom',
    shortLabel: 'Arched',
    description: 'Classical semicircular arched top rail over casement panes',
    defaultWidth: 1.2,
    defaultHeight: 1.5,
    defaultSillHeight: 0.85,
  },
  clerestory: {
    id: 'clerestory',
    label: 'Clerestory Strip',
    shortLabel: 'Clerestory',
    description: 'High daylight ribbon window above eye level',
    defaultWidth: 2.2,
    defaultHeight: 0.55,
    defaultSillHeight: 2.15,
  },
};

export function getDoorStyleId(door) {
  const s = door?.style;
  return s && Object.hasOwn(DOOR_CATALOG, s) ? s : 'single';
}

export function getDoorSpec(doorOrStyle) {
  const id = typeof doorOrStyle === 'string'
    ? (Object.hasOwn(DOOR_CATALOG, doorOrStyle) ? doorOrStyle : 'single')
    : getDoorStyleId(doorOrStyle);
  return DOOR_CATALOG[id];
}

export function getWindowStyleId(win) {
  const s = win?.style;
  return s && Object.hasOwn(WINDOW_CATALOG, s) ? s : 'casement';
}

export function getWindowSpec(winOrStyle) {
  const id = typeof winOrStyle === 'string'
    ? (Object.hasOwn(WINDOW_CATALOG, winOrStyle) ? winOrStyle : 'casement')
    : getWindowStyleId(winOrStyle);
  return WINDOW_CATALOG[id];
}

export const DOOR_STYLE_OPTIONS = Object.values(DOOR_CATALOG);
export const WINDOW_STYLE_OPTIONS = Object.values(WINDOW_CATALOG);
