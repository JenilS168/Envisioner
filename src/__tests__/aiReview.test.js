import { expect, it } from 'vitest';
import { FURNITURE_CATALOG } from '../utils/furniture';
import { reviewFurnitureType } from '../utils/mlAdapter';

it('keeps review choices and refits each furniture correction to its original box', () => {
  const row = { id: 'item', type: 'chair', sourceBox: { width: 210, height: 95 },
    x: 2, y: 3, rotation: 270, excluded: true };
  for (const [type, spec] of Object.entries(FURNITURE_CATALOG)) {
    const edit = reviewFurnitureType(row, type, 100);
    expect(edit).toMatchObject({ ...row, type, color: spec.color });
    expect(reviewFurnitureType(edit, 'sofa', 100).scale).toBeCloseTo(1);
  }
  expect(reviewFurnitureType(row, 'unknown', 100)).toBe(row);
});
