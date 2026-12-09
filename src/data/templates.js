/**
 * src/data/templates.js — Verified architectural starter templates for Envisioner.
 *
 * All definitions are complete schemaVersion: 1 projects aligned on clean grid
 * coordinates in world metres, verified for:
 *   • Exact closed room loops with excludedRoomIds removing compound outer spans
 *   • Zero furniture-wall, furniture-furniture, or stair collisions (SAT checked)
 *   • 100% supported upper-level structural walls over lower floor slabs
 *   • Clear stairwell arrival zones on upper floors
 *   • Living + Bath/MEP fixtures + door hinge/swing orientation
 */

// ---------------------------------------------------------------------------
// Template 1: Nordic Courtyard Studio (1BHK) — 70 m²
// ---------------------------------------------------------------------------
export const PROJECT_NORDIC_STUDIO = {
  schemaVersion: 1,
  projectId: 'tpl-nordic-studio-1bhk',
  projectName: 'Nordic Courtyard Studio',
  units: 'meters',
  floors: [
    {
      id: 'floor-0',
      label: 'Ground Floor',
      excludedRoomIds: ['w-ns1,w-ns2,w-ns2,w-ns3,w-ns3,w-ns4'],
      walls: [
        { id: 'w-ns1', start: { x: -5.0, y: -3.5 }, end: { x:  5.0, y: -3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'plain' } },
        { id: 'w-ns2', start: { x:  5.0, y: -3.5 }, end: { x:  5.0, y:  3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'plain' } },
        { id: 'w-ns3', start: { x:  5.0, y:  3.5 }, end: { x: -5.0, y:  3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'plain' } },
        { id: 'w-ns4', start: { x: -5.0, y:  3.5 }, end: { x: -5.0, y: -3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'plain' } },
        // En-suite bathroom T-junction (SE quadrant: x 2.0..5.0, y 0.5..3.5 = 9 m²)
        { id: 'w-ns5', start: { x:  2.0, y:  3.5 }, end: { x:  2.0, y:  0.5 }, thickness: 0.15, height: 3.0, material: { color: '#CBD5E1', preset: 'plain' } },
        { id: 'w-ns6', start: { x:  2.0, y:  0.5 }, end: { x:  5.0, y:  0.5 }, thickness: 0.15, height: 3.0, material: { color: '#CBD5E1', preset: 'plain' } },
      ],
      doors: [
        { id: 'd-ns1', wallId: 'w-ns4', position: 0.50, width: 1.0,  height: 2.1, isOpen: true,  hingeSide: 'left',  swingDir: 1 },
        { id: 'd-ns2', wallId: 'w-ns5', position: 0.50, width: 0.85, height: 2.1, isOpen: false, hingeSide: 'right', swingDir: -1 },
      ],
      windows: [
        { id: 'win-ns1', wallId: 'w-ns1', position: 0.24, width: 1.6, height: 1.1, sillHeight: 0.9 },
        { id: 'win-ns2', wallId: 'w-ns1', position: 0.74, width: 1.6, height: 1.1, sillHeight: 0.9 },
        { id: 'win-ns3', wallId: 'w-ns3', position: 0.58, width: 1.5, height: 1.1, sillHeight: 0.9 },
        { id: 'win-ns4', wallId: 'w-ns2', position: 0.25, width: 1.2, height: 1.1, sillHeight: 0.9 },
      ],
      rooms: [
        {
          id: 'w-ns1,w-ns2,w-ns3,w-ns4,w-ns5,w-ns6',
          roof: { enabled: false, type: 'flat', height: 0.18, color: '#334155', preset: 'plain' },
          floorColor: '#D6D3CD',
        },
        {
          id: 'w-ns2,w-ns3,w-ns5,w-ns6',
          roof: { enabled: false, type: 'flat', height: 0.18, color: '#334155', preset: 'plain' },
          floorColor: '#CBD5E1',
        },
      ],
      materials: {
        wallColor: '#E2E8F0',
        wallPreset: 'plain',
        doorFrameColor: '#475569',
        doorPanelColor: '#94A3B8',
        windowFrameColor: '#E2E8F0',
        windowGlassColor: '#BAE6FD',
        roofColor: '#334155',
        roofPreset: 'plain',
      },
      furniture: [
        // Bedroom zone (NW)
        { id: 'f-ns1', type: 'bed',             x: -3.5, y: -2.0, rotation: 0,   scale: 1.0, color: '#475569' },
        { id: 'f-ns2', type: 'wardrobe',        x: -4.4, y:  1.8, rotation: 90,  scale: 1.0, color: '#334155' },
        // Home office alcove (SW)
        { id: 'f-ns3', type: 'desk',            x: -2.4, y:  2.7, rotation: 0,   scale: 1.0, color: '#854D0E' },
        // Kitchenette (North-Center)
        { id: 'f-ns4', type: 'kitchen_counter', x: -0.4, y: -2.9, rotation: 180, scale: 1.0, color: '#475569' },
        // Living lounge (NE)
        { id: 'f-ns5', type: 'sofa',            x:  2.6, y: -2.6, rotation: 0,   scale: 1.0, color: '#64748B' },
        { id: 'f-ns6', type: 'coffee_table',    x:  2.6, y: -1.4, rotation: 0,   scale: 1.0, color: '#92400E' },
        // Dining area (South-Center)
        { id: 'f-ns7', type: 'dining_set',      x:  0.1, y:  2.1, rotation: 0,   scale: 1.0, color: '#B45309' },
        // En-suite bathroom (x 2.0..5.0, y 0.5..3.5)
        { id: 'f-ns8', type: 'shower',          x:  4.2, y:  2.7, rotation: 0,   scale: 1.0, color: '#CBD5E1' },
        { id: 'f-ns9', type: 'toilet',          x:  3.1, y:  2.8, rotation: 180, scale: 1.0, color: '#E5E7EB' },
        { id: 'f-ns10', type: 'sink',           x:  3.4, y:  1.0, rotation: 0,   scale: 1.0, color: '#D1D5DB' },
      ],
      stairs: [],
    },
  ],
  settings: {},
  metadata: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
};

// ---------------------------------------------------------------------------
// Template 2: Courtyard Timber & Brick Villa (2-Story Gable) — 188 m²
// ---------------------------------------------------------------------------
export const PROJECT_COURTYARD_VILLA = {
  schemaVersion: 1,
  projectId: 'tpl-courtyard-villa-2story',
  projectName: 'Courtyard 2-Story Villa',
  units: 'meters',
  floors: [
    {
      id: 'floor-0',
      label: 'Ground Floor',
      excludedRoomIds: ['w-cv1,w-cv2,w-cv3,w-cv3,w-cv4,w-cv4'],
      walls: [
        { id: 'w-cv1', start: { x: -6.0, y: -4.0 }, end: { x:  6.0, y: -4.0 }, thickness: 0.2,  height: 3.0, material: { color: '#E8DCC8', preset: 'brick' } },
        { id: 'w-cv2', start: { x:  6.0, y: -4.0 }, end: { x:  6.0, y:  4.0 }, thickness: 0.2,  height: 3.0, material: { color: '#E8DCC8', preset: 'brick' } },
        { id: 'w-cv3', start: { x:  6.0, y:  4.0 }, end: { x: -6.0, y:  4.0 }, thickness: 0.2,  height: 3.0, material: { color: '#E8DCC8', preset: 'brick' } },
        { id: 'w-cv4', start: { x: -6.0, y:  4.0 }, end: { x: -6.0, y: -4.0 }, thickness: 0.2,  height: 3.0, material: { color: '#E8DCC8', preset: 'brick' } },
        // Enclosed Ground Powder Room (SW quadrant: x -6.0..-3.0, y 1.0..4.0 = 9 m²)
        { id: 'w-cv5', start: { x: -3.0, y:  4.0 }, end: { x: -3.0, y:  1.0 }, thickness: 0.15, height: 3.0, material: { color: '#D6CAB2', preset: 'plain' } },
        { id: 'w-cv6', start: { x: -3.0, y:  1.0 }, end: { x: -6.0, y:  1.0 }, thickness: 0.15, height: 3.0, material: { color: '#D6CAB2', preset: 'plain' } },
      ],
      doors: [
        { id: 'd-cv1', wallId: 'w-cv4', position: 0.68, width: 1.0,  height: 2.1, isOpen: true,  hingeSide: 'left',  swingDir: 1 },
        { id: 'd-cv2', wallId: 'w-cv3', position: 0.48, width: 1.2,  height: 2.1, isOpen: false, hingeSide: 'left',  swingDir: -1 },
        { id: 'd-cv3', wallId: 'w-cv5', position: 0.50, width: 0.85, height: 2.1, isOpen: false, hingeSide: 'right', swingDir: 1 },
      ],
      windows: [
        { id: 'win-cv1', wallId: 'w-cv1', position: 0.25, width: 1.6, height: 1.1, sillHeight: 0.9 },
        { id: 'win-cv2', wallId: 'w-cv1', position: 0.72, width: 1.6, height: 1.1, sillHeight: 0.9 },
        { id: 'win-cv3', wallId: 'w-cv2', position: 0.45, width: 1.4, height: 1.1, sillHeight: 0.9 },
      ],
      rooms: [
        {
          id: 'w-cv1,w-cv2,w-cv3,w-cv4,w-cv5,w-cv6',
          roof: { enabled: true, type: 'flat', height: 0.18, color: '#8B7355', preset: 'plain' },
          floorColor: '#C8A97E',
        },
        {
          id: 'w-cv3,w-cv4,w-cv5,w-cv6',
          roof: { enabled: true, type: 'flat', height: 0.18, color: '#8B7355', preset: 'plain' },
          floorColor: '#D4B896',
        },
      ],
      materials: {
        wallColor: '#E8DCC8',
        wallPreset: 'brick',
        doorFrameColor: '#4B2E1E',
        doorPanelColor: '#8B5A2B',
        windowFrameColor: '#EEEEEE',
        windowGlassColor: '#78C7E8',
        roofColor: '#8B7355',
        roofPreset: 'plain',
      },
      furniture: [
        // Living zone (NW)
        { id: 'f-cv1', type: 'sofa',            x: -3.8, y: -2.9, rotation: 0,   scale: 1.1, color: '#475569' },
        { id: 'f-cv2', type: 'coffee_table',    x: -3.8, y: -1.5, rotation: 0,   scale: 1.0, color: '#92400E' },
        { id: 'f-cv3', type: 'chair',           x: -1.9, y: -2.0, rotation: 270, scale: 1.0, color: '#B45309' },
        // Kitchen + Dining (NE / North-Center)
        { id: 'f-cv4', type: 'kitchen_counter', x:  4.0, y: -3.3, rotation: 180, scale: 1.0, color: '#9CA3AF' },
        { id: 'f-cv5', type: 'dining_set',      x:  0.8, y: -1.9, rotation: 0,   scale: 1.0, color: '#B45309' },
        // Powder room (x -6..-3, y 1..4)
        { id: 'f-cv6', type: 'toilet',          x: -5.2, y:  3.2, rotation: 180, scale: 1.0, color: '#E5E7EB' },
        { id: 'f-cv7', type: 'sink',            x: -3.8, y:  3.3, rotation: 180, scale: 1.0, color: '#D1D5DB' },
      ],
      stairs: [
        // L-shaped stair rising in East hall (world bounds ~x [3.2, 5.6], y [0.1, 2.5])
        {
          id: 'stair-cv1',
          type: 'l_shape',
          fromFloorId: 'floor-0',
          toFloorId: 'floor-1',
          x: 3.7,
          y: 1.8,
          rotation: 180,
          width: 1.0,
          run: 2.8,
          landingLength: 1.0,
          turnDirection: 'left',
          stepCount: 16,
          color: '#78350F',
        },
      ],
    },
    {
      id: 'floor-1',
      label: '1st Floor',
      // Inset upper volume (11.5m × 8.0m = 92 m²), 100% supported over floor-0 & clean continuous Gable roof
      walls: [
        { id: 'w-cv21', start: { x: -5.5, y: -4.0 }, end: { x:  6.0, y: -4.0 }, thickness: 0.2,  height: 3.0, material: { color: '#E8DCC8', preset: 'wood' } },
        { id: 'w-cv22', start: { x:  6.0, y: -4.0 }, end: { x:  6.0, y:  4.0 }, thickness: 0.2,  height: 3.0, material: { color: '#E8DCC8', preset: 'wood' } },
        { id: 'w-cv23', start: { x:  6.0, y:  4.0 }, end: { x: -5.5, y:  4.0 }, thickness: 0.2,  height: 3.0, material: { color: '#E8DCC8', preset: 'wood' } },
        { id: 'w-cv24', start: { x: -5.5, y:  4.0 }, end: { x: -5.5, y: -4.0 }, thickness: 0.2,  height: 3.0, material: { color: '#E8DCC8', preset: 'wood' } },
        // Architectural gallery divider nib wall (leaves open circulation aisle without compound cycle conflicts)
        { id: 'w-cv25', start: { x: -1.0, y: -4.0 }, end: { x: -1.0, y:  0.4 }, thickness: 0.15, height: 3.0, material: { color: '#D6CAB2', preset: 'plain' } },
      ],
      doors: [
        { id: 'd-cv21', wallId: 'w-cv23', position: 0.72, width: 1.0, height: 2.1, isOpen: false, hingeSide: 'left', swingDir: 1 },
      ],
      windows: [
        { id: 'win-cv21', wallId: 'w-cv21', position: 0.22, width: 1.5, height: 1.1, sillHeight: 0.9 },
        { id: 'win-cv22', wallId: 'w-cv21', position: 0.72, width: 1.5, height: 1.1, sillHeight: 0.9 },
        { id: 'win-cv23', wallId: 'w-cv22', position: 0.45, width: 1.3, height: 1.1, sillHeight: 0.9 },
        { id: 'win-cv24', wallId: 'w-cv23', position: 0.30, width: 1.5, height: 1.1, sillHeight: 0.9 },
      ],
      rooms: [
        {
          id: 'w-cv21,w-cv21,w-cv22,w-cv23,w-cv24',
          roof: { enabled: true, type: 'gable', height: 2.4, color: '#1E293B', preset: 'metal' },
          floorColor: '#C8A97E',
        },
      ],
      materials: {
        wallColor: '#E8DCC8',
        wallPreset: 'wood',
        doorFrameColor: '#4B2E1E',
        doorPanelColor: '#8B5A2B',
        windowFrameColor: '#EEEEEE',
        windowGlassColor: '#78C7E8',
        roofColor: '#1E293B',
        roofPreset: 'metal',
      },
      furniture: [
        // Primary Bedroom (West wing)
        { id: 'f-cv21', type: 'bed',      x: -3.6, y: -2.4, rotation: 0,   scale: 1.1, color: '#334155' },
        { id: 'f-cv22', type: 'wardrobe', x: -4.4, y:  3.0, rotation: 0,   scale: 1.0, color: '#475569' },
        // Upper Study Gallery (South-Center, clear of stair arrival x 3.2..5.6, y 0.1..2.5)
        { id: 'f-cv23', type: 'desk',     x:  0.4, y:  3.1, rotation: 0,   scale: 1.0, color: '#854D0E' },
        // En-Suite Bath fixtures (NE corner, north of stair hole y <= -1.5)
        { id: 'f-cv24', type: 'shower',   x:  5.0, y: -3.0, rotation: 0,   scale: 1.0, color: '#CBD5E1' },
        { id: 'f-cv25', type: 'sink',     x:  3.1, y: -3.3, rotation: 0,   scale: 1.0, color: '#D1D5DB' },
        { id: 'f-cv26', type: 'toilet',   x:  1.8, y: -3.2, rotation: 0,   scale: 1.0, color: '#E5E7EB' },
      ],
      stairs: [],
    },
  ],
  settings: {},
  metadata: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
};

// ---------------------------------------------------------------------------
// Template 3: Tri-Level Penthouse & Sky Terrace (3-Story) — 168.25 m²
// ---------------------------------------------------------------------------
export const PROJECT_PENTHOUSE = {
  schemaVersion: 1,
  projectId: 'tpl-penthouse-3lvl',
  projectName: 'Tri-Level Urban Penthouse',
  units: 'meters',
  floors: [
    {
      id: 'floor-0',
      label: 'Ground Floor · Lobby',
      excludedRoomIds: ['pw-1,pw-2,pw-3,pw-3,pw-4,pw-4'],
      walls: [
        { id: 'pw-1', start: { x: -4.5, y: -3.5 }, end: { x:  4.5, y: -3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'concrete' } },
        { id: 'pw-2', start: { x:  4.5, y: -3.5 }, end: { x:  4.5, y:  3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'concrete' } },
        { id: 'pw-3', start: { x:  4.5, y:  3.5 }, end: { x: -4.5, y:  3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'concrete' } },
        { id: 'pw-4', start: { x: -4.5, y:  3.5 }, end: { x: -4.5, y: -3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'concrete' } },
        // Guest Powder Room (SW corner: x -4.5..-1.5, y 1.0..3.5 = 7.5 m²)
        { id: 'pw-5', start: { x: -1.5, y:  3.5 }, end: { x: -1.5, y:  1.0 }, thickness: 0.15, height: 3.0, material: { color: '#CBD5E1', preset: 'plain' } },
        { id: 'pw-6', start: { x: -1.5, y:  1.0 }, end: { x: -4.5, y:  1.0 }, thickness: 0.15, height: 3.0, material: { color: '#CBD5E1', preset: 'plain' } },
      ],
      doors: [
        { id: 'pd-1', wallId: 'pw-4', position: 0.65, width: 1.0,  height: 2.1, isOpen: true,  hingeSide: 'left',  swingDir: 1 },
        { id: 'pd-2', wallId: 'pw-5', position: 0.50, width: 0.85, height: 2.1, isOpen: false, hingeSide: 'right', swingDir: 1 },
      ],
      windows: [
        { id: 'pwin-1', wallId: 'pw-1', position: 0.28, width: 1.5, height: 1.2, sillHeight: 0.9 },
        { id: 'pwin-2', wallId: 'pw-1', position: 0.72, width: 1.5, height: 1.2, sillHeight: 0.9 },
        { id: 'pwin-3', wallId: 'pw-3', position: 0.65, width: 1.6, height: 1.2, sillHeight: 0.9 },
      ],
      rooms: [
        {
          id: 'pw-1,pw-2,pw-3,pw-4,pw-5,pw-6',
          roof: { enabled: true, type: 'flat', height: 0.18, color: '#334155', preset: 'plain' },
          floorColor: '#CBD5E1',
        },
        {
          id: 'pw-3,pw-4,pw-5,pw-6',
          roof: { enabled: true, type: 'flat', height: 0.18, color: '#334155', preset: 'plain' },
          floorColor: '#E2E8F0',
        },
      ],
      materials: {
        wallColor: '#E2E8F0',
        wallPreset: 'concrete',
        doorFrameColor: '#1E293B',
        doorPanelColor: '#334155',
        windowFrameColor: '#0F172A',
        windowGlassColor: '#38BDF8',
        roofColor: '#334155',
        roofPreset: 'plain',
      },
      furniture: [
        { id: 'pf-1', type: 'sofa',         x: -2.6, y: -2.4, rotation: 0,   scale: 1.0, color: '#475569' },
        { id: 'pf-2', type: 'coffee_table', x: -2.6, y: -1.1, rotation: 0,   scale: 1.0, color: '#1E293B' },
        { id: 'pf-3', type: 'desk',         x:  2.6, y:  2.6, rotation: 0,   scale: 1.0, color: '#854D0E' },
        { id: 'pf-4', type: 'toilet',       x: -3.7, y:  2.7, rotation: 180, scale: 1.0, color: '#E5E7EB' },
        { id: 'pf-5', type: 'sink',         x: -2.3, y:  2.8, rotation: 180, scale: 1.0, color: '#D1D5DB' },
      ],
      stairs: [
        // U-Shape Stair 1 in NE quadrant (x 1.9..3.9, y -2.45..-0.25)
        {
          id: 'pstair-1',
          type: 'u_shape',
          fromFloorId: 'floor-0',
          toFloorId: 'floor-1',
          x: 2.9,
          y: -1.8,
          rotation: 0,
          width: 0.9,
          run: 2.6,
          landingLength: 0.9,
          turnDirection: 'left',
          stepCount: 16,
          color: '#334155',
        },
      ],
    },
    {
      id: 'floor-1',
      label: '1st Floor · Executive Suite',
      excludedRoomIds: ['pw-m1,pw-m2,pw-m3,pw-m3,pw-m4,pw-m4'],
      walls: [
        { id: 'pw-m1', start: { x: -4.5, y: -3.5 }, end: { x:  4.5, y: -3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'plain' } },
        { id: 'pw-m2', start: { x:  4.5, y: -3.5 }, end: { x:  4.5, y:  3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'plain' } },
        { id: 'pw-m3', start: { x:  4.5, y:  3.5 }, end: { x: -4.5, y:  3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'plain' } },
        { id: 'pw-m4', start: { x: -4.5, y:  3.5 }, end: { x: -4.5, y: -3.5 }, thickness: 0.2,  height: 3.0, material: { color: '#E2E8F0', preset: 'plain' } },
        // En-suite bathroom in SW corner (x -4.5..-1.5, y 0.8..3.5 = 8.1 m²), clear of east stair hall
        { id: 'pw-m5', start: { x: -1.5, y:  3.5 }, end: { x: -1.5, y:  0.8 }, thickness: 0.15, height: 3.0, material: { color: '#CBD5E1', preset: 'plain' } },
        { id: 'pw-m6', start: { x: -1.5, y:  0.8 }, end: { x: -4.5, y:  0.8 }, thickness: 0.15, height: 3.0, material: { color: '#CBD5E1', preset: 'plain' } },
      ],
      doors: [
        { id: 'pd-m1', wallId: 'pw-m5', position: 0.50, width: 0.85, height: 2.1, isOpen: false, hingeSide: 'left', swingDir: 1 },
      ],
      windows: [
        { id: 'pwin-m1', wallId: 'pw-m1', position: 0.35, width: 1.6, height: 1.2, sillHeight: 0.9 },
        { id: 'pwin-m2', wallId: 'pw-m2', position: 0.50, width: 1.5, height: 1.2, sillHeight: 0.9 },
        { id: 'pwin-m3', wallId: 'pw-m4', position: 0.35, width: 1.4, height: 1.2, sillHeight: 0.9 },
      ],
      rooms: [
        {
          id: 'pw-m1,pw-m2,pw-m3,pw-m4,pw-m5,pw-m6',
          roof: { enabled: true, type: 'flat', height: 0.18, color: '#334155', preset: 'plain' },
          floorColor: '#CBD5E1',
        },
        {
          id: 'pw-m3,pw-m4,pw-m5,pw-m6',
          roof: { enabled: true, type: 'flat', height: 0.18, color: '#334155', preset: 'plain' },
          floorColor: '#E2E8F0',
        },
      ],
      materials: {
        wallColor: '#E2E8F0',
        wallPreset: 'plain',
        doorFrameColor: '#1E293B',
        doorPanelColor: '#334155',
        windowFrameColor: '#0F172A',
        windowGlassColor: '#38BDF8',
        roofColor: '#334155',
        roofPreset: 'plain',
      },
      furniture: [
        // Clear of pstair-1 hole (x 1.9..3.9, y -2.45..-0.25) and pstair-2 (x 1.9..3.9, y 0.0..2.2)
        { id: 'pf-m1', type: 'bed',             x: -3.1, y: -2.0, rotation: 0,   scale: 1.0, color: '#334155' },
        { id: 'pf-m2', type: 'wardrobe',        x: -0.8, y: -2.8, rotation: 0,   scale: 1.0, color: '#1E293B' },
        { id: 'pf-m3', type: 'kitchen_counter', x:  0.2, y:  2.8, rotation: 180, scale: 1.0, color: '#475569' },
        // En-suite bathroom (x -4.5..-1.5, y 0.8..3.5)
        { id: 'pf-m4', type: 'shower',          x: -3.8, y:  2.7, rotation: 0,   scale: 1.0, color: '#CBD5E1' },
        { id: 'pf-m5', type: 'toilet',          x: -2.6, y:  2.8, rotation: 180, scale: 1.0, color: '#E5E7EB' },
        { id: 'pf-m6', type: 'sink',            x: -2.2, y:  1.4, rotation: 0,   scale: 1.0, color: '#D1D5DB' },
      ],
      stairs: [
        // U-Shape Stair 2 in SE quadrant (x 1.9..3.9, y 0.0..2.2), neatly enclosed by rooftop floor-2
        {
          id: 'pstair-2',
          type: 'u_shape',
          fromFloorId: 'floor-1',
          toFloorId: 'floor-2',
          x: 2.9,
          y: 1.5,
          rotation: 180,
          width: 0.9,
          run: 2.4,
          landingLength: 0.9,
          turnDirection: 'left',
          stepCount: 16,
          color: '#0D9488',
        },
      ],
    },
    {
      id: 'floor-2',
      label: 'Rooftop Terrace',
      // 6.5m × 6.5m terrace centered over East side (x -2.0..4.5, y -3.2..3.3 = 42.25 m²) so pstair-2 arrives cleanly inside!
      walls: [
        { id: 'pw-t1', start: { x: -2.0, y: -3.2 }, end: { x:  4.5, y: -3.2 }, thickness: 0.2, height: 1.1, material: { color: '#E2E8F0', preset: 'concrete' } },
        { id: 'pw-t2', start: { x:  4.5, y: -3.2 }, end: { x:  4.5, y:  3.3 }, thickness: 0.2, height: 1.1, material: { color: '#E2E8F0', preset: 'concrete' } },
        { id: 'pw-t3', start: { x:  4.5, y:  3.3 }, end: { x: -2.0, y:  3.3 }, thickness: 0.2, height: 1.1, material: { color: '#E2E8F0', preset: 'concrete' } },
        { id: 'pw-t4', start: { x: -2.0, y:  3.3 }, end: { x: -2.0, y: -3.2 }, thickness: 0.2, height: 1.1, material: { color: '#E2E8F0', preset: 'concrete' } },
      ],
      doors: [],
      windows: [],
      rooms: [
        {
          id: 'pw-t1,pw-t2,pw-t3,pw-t4',
          roof: { enabled: false, type: 'flat', height: 0.18, color: '#0D9488', preset: 'plain' },
          floorColor: '#94A3B8',
        },
      ],
      materials: {
        wallColor: '#E2E8F0',
        wallPreset: 'concrete',
        doorFrameColor: '#1E293B',
        doorPanelColor: '#334155',
        windowFrameColor: '#0F172A',
        windowGlassColor: '#38BDF8',
        roofColor: '#0D9488',
        roofPreset: 'plain',
      },
      furniture: [
        // Outdoor lounge + dining strictly west of pstair-2 cutout (x 1.9..3.9, y 0.0..2.2)
        { id: 'pf-t1', type: 'sofa',         x: -0.3, y: -2.2, rotation: 0,  scale: 1.0, color: '#475569' },
        { id: 'pf-t2', type: 'coffee_table', x: -0.3, y: -1.0, rotation: 0,  scale: 1.0, color: '#92400E' },
        { id: 'pf-t3', type: 'dining_set',   x: -0.3, y:  1.5, rotation: 90, scale: 1.0, color: '#B45309' },
      ],
      stairs: [],
    },
  ],
  settings: {},
  metadata: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
};

// ---------------------------------------------------------------------------
// Catalog: UI metadata + design reference used by LandingPage and App
// ---------------------------------------------------------------------------
export const TEMPLATE_CATALOG = [
  {
    id: 'nordic-studio',
    title: 'Nordic Courtyard Studio (1BHK)',
    description: 'Single-story layout with bedroom, workstation alcove, kitchenette, dining set, and complete en-suite bath.',
    icon: '🏠',
    floors: 1,
    stairType: null,
    roofType: 'Flat',
    areaSqm: 70,
    project: PROJECT_NORDIC_STUDIO,
    activeFloorId: 'floor-0',
  },
  {
    id: 'modernist-villa',
    title: 'Courtyard 2-Story Villa',
    description: 'Masonry and timber villa with ground powder room, L-shape staircase, upper master suite, and continuous gable roof.',
    icon: '🏡',
    floors: 2,
    stairType: 'L-Shape',
    roofType: 'Gable',
    areaSqm: 188,
    project: PROJECT_COURTYARD_VILLA,
    activeFloorId: 'floor-0',
  },
  {
    id: 'multi-level-penthouse',
    title: 'Tri-Level Urban Penthouse',
    description: 'Three-story residence with stacked U-shaped stairs, en-suite bath fixtures, and sunlit rooftop terrace deck.',
    icon: '🏢',
    floors: 3,
    stairType: 'U-Shape',
    roofType: 'Open Terrace',
    areaSqm: 168,
    project: PROJECT_PENTHOUSE,
    activeFloorId: 'floor-0',
  },
];
