// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import AiConvertReviewCanvas from '../components/AiConvertReviewCanvas.jsx';

it('fits a wide plan after zooming and picks a wall in the restored view', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { this.callback = callback; }
    observe() { this.callback(); }
    disconnect() {}
  });
  const context = Object.fromEntries(
    ['clearRect', 'fillRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'arc', 'fill'].map(name => [name, vi.fn()])
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const onSelect = vi.fn();
  try {
    await act(() => root.render(createElement(AiConvertReviewCanvas, {
      walls: [{id: 'garage-wall', start: {x: 10, y: 3}, end: {x: 90, y: 3}}],
      onSelect,
    })));
    const canvas = container.querySelector('canvas');
    const ends = () => context.arc.mock.calls.slice(-2).map(([x, y]) => [x, y]);
    const fitted = ends();
    expect(fitted[0][0]).toBeGreaterThan(0);
    expect(fitted[1][0]).toBeLessThan(600);
    expect(fitted[1][0] - fitted[0][0]).toBeGreaterThan(450);
    for (let i = 0; i < 5; i++) canvas.dispatchEvent(new WheelEvent('wheel', {deltaY: -1}));
    expect(ends()[0][0]).toBeLessThan(0);
    container.querySelector('button').click();
    expect(ends()).toEqual(fitted);
    canvas.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true, clientX: Math.round(fitted[0][0]), clientY: Math.round(fitted[0][1]),
    }));
    expect(onSelect).toHaveBeenCalledWith('garage-wall');
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
