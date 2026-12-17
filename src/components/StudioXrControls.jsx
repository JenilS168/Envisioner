import React, { useRef, useState } from 'react';
import {
  Box,
  Compass,
  Eye,
  Footprints,
  Glasses,
  Layers,
  Move3d,
  Pause,
  Play,
  RotateCcw,
  Scan,
  Scissors,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';

/**
 * Floating 3D Horizontal Section Cutaway Popover.
 */
export function SectionCutPopover({
  enabled,
  cutHeight,
  maxHeight,
  activeBaseY,
  onToggle,
  onChangeHeight,
  onClose,
}) {
  const safeMax = Math.max(3, Math.ceil((maxHeight || 3) * 10) / 10);
  const clamped = Math.max(0.2, Math.min(safeMax, cutHeight));
  const pct = ((clamped - 0.2) / Math.max(0.1, safeMax - 0.2)) * 100;

  const presets = [
    { label: 'Slab 0.4m', value: 0.4 },
    { label: 'Waist 1.2m', value: 1.2 },
    { label: 'Lintel 2.1m', value: 2.1 },
    { label: 'Full', value: safeMax, disable: true },
  ];

  return (
    <div className="view3d-popover view3d-cut-popover" role="region" aria-label="3D section cut controls">
      <div className="view3d-sun-head">
        <span className="view3d-sun-title">
          <Scissors size={13} aria-hidden="true" />
          <span>Section Cutaway</span>
        </span>
        <button
          type="button"
          className="view3d-sun-close"
          onClick={onClose}
          aria-label="Close section cutaway controls"
        >
          <X size={13} />
        </button>
      </div>

      <div className="view3d-cut-presets">
        {presets.map((p) => {
          const isActive = p.disable ? !enabled : (enabled && Math.abs(clamped - p.value) < 0.08);
          return (
            <button
              key={p.label}
              type="button"
              className={`view3d-sun-chip${isActive ? ' active' : ''}`}
              onClick={() => {
                if (p.disable) {
                  onToggle(false);
                } else {
                  onChangeHeight(Math.min(safeMax, p.value));
                  onToggle(true);
                }
              }}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <label className="view3d-sun-row">
        <div className="view3d-sun-label">
          <span>Cut Plane Height</span>
          <strong>{enabled ? `+${(activeBaseY + clamped).toFixed(2)}m` : 'Off (Full)'}</strong>
        </div>
        <input
          type="range"
          min="0.2"
          max={safeMax}
          step="0.05"
          value={clamped}
          onChange={(e) => {
            onChangeHeight(parseFloat(e.target.value));
            if (!enabled) onToggle(true);
          }}
          className="form-slider"
          style={{ '--range-pct': `${Math.max(0, Math.min(100, pct))}%` }}
        />
      </label>
    </div>
  );
}

/**
 * Floating Room Camera Presets & Dollhouse Switcher.
 */
export function RoomPresetsPopover({
  roomTargets = [],
  onFocusDollhouse,
  onFocusRoomOrbit,
  onTeleportRoomWalk,
  onClose,
}) {
  return (
    <div className="view3d-popover view3d-rooms-popover" role="region" aria-label="Room camera views">
      <div className="view3d-sun-head">
        <span className="view3d-sun-title">
          <Compass size={13} aria-hidden="true" />
          <span>Camera &amp; Rooms</span>
        </span>
        <button
          type="button"
          className="view3d-sun-close"
          onClick={onClose}
          aria-label="Close room presets"
        >
          <X size={13} />
        </button>
      </div>

      <button
        type="button"
        className="view3d-room-row view3d-room-dollhouse"
        onClick={() => {
          onFocusDollhouse?.();
          onClose();
        }}
      >
        <div className="view3d-room-meta">
          <Layers size={13} aria-hidden="true" />
          <span>Dollhouse Overview</span>
        </div>
        <span className="view3d-room-tag">Preset</span>
      </button>

      {roomTargets.length === 0 ? (
        <div className="view3d-rooms-empty">
          Close outer walls in 2D to unlock per-room camera jump &amp; VR teleportation.
        </div>
      ) : (
        <div className="view3d-rooms-list">
          {roomTargets.map((room) => (
            <div key={room.id} className="view3d-room-item">
              <button
                type="button"
                className="view3d-room-fly"
                onClick={() => {
                  onFocusRoomOrbit?.(room);
                  onClose();
                }}
                title={`Frame ${room.name} in 3D Orbit`}
              >
                <Eye size={12} aria-hidden="true" />
                <span className="view3d-room-name">{room.name}</span>
                {room.area > 0 && <small>{room.area} m²</small>}
              </button>
              <button
                type="button"
                className="view3d-room-walk-btn"
                onClick={() => {
                  onTeleportRoomWalk?.(room);
                  onClose();
                }}
                title={`Enter First-Person / VR inside ${room.name}`}
              >
                <Footprints size={12} aria-hidden="true" />
                <span>Enter</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * AR / VR Studio Popover — WebXR VR, WebXR AR, iOS AR Quick Look (.usdz), and Touch Walk controls.
 */
export function XrStudioPopover({
  xrSupport,
  arScaleMode,
  onChangeArScaleMode,
  isWalkActive,
  phoneVrActive,
  touchPadsEnabled,
  onToggleTouchPads,
  stepSensorEnabled,
  onToggleStepSensor,
  onStartVr,
  onStartPhoneVr,
  onStartAr,
  onStartDesktopWalk,
  onExportUsdz,
  usdzExporting,
  xrError,
  onClose,
}) {
  const { vrSupported, arSupported, isIosQuickLook } = xrSupport || {};

  return (
    <div className="view3d-popover view3d-xr-popover" role="region" aria-label="AR and VR studio">
      <div className="view3d-sun-head">
        <span className="view3d-sun-title">
          <Glasses size={13} aria-hidden="true" />
          <span>AR / VR Studio</span>
        </span>
        <button
          type="button"
          className="view3d-sun-close"
          onClick={onClose}
          aria-label="Close AR and VR controls"
        >
          <X size={13} />
        </button>
      </div>

      {/* Hardware capability pills */}
      <div className="view3d-xr-caps">
        <span className={`view3d-xr-cap${vrSupported ? ' ready' : ''}`}>
          VR {vrSupported ? 'Ready' : 'Walk Fallback'}
        </span>
        <span className={`view3d-xr-cap${(arSupported || isIosQuickLook) ? ' ready' : ''}`}>
          AR {arSupported ? 'WebXR Live' : isIosQuickLook ? 'Quick Look' : 'Export .USDZ'}
        </span>
      </div>

      {xrError && (
        <div className="view3d-xr-error" role="alert">
          {xrError}
        </div>
      )}

      {/* VR Walkthrough Section */}
      <div className="view3d-xr-section">
        <div className="view3d-xr-sec-title">Virtual Reality &amp; Walkthrough</div>
        <div className="view3d-xr-actions">
          <button
            type="button"
            className={`view3d-xr-btn${!vrSupported ? ' primary' : ''}${phoneVrActive ? ' active' : ''}`}
            onClick={onStartPhoneVr}
            title="Split-screen Cardboard / Box Stereo VR with 360° gyro, physical step walking, & stair climbing"
          >
            <Smartphone size={13} aria-hidden="true" />
            <span>{phoneVrActive ? 'Phone Stereo VR Active' : 'Phone Stereo VR (VR Box / Gyro)'}</span>
          </button>
          <button
            type="button"
            className={`view3d-xr-btn${vrSupported ? ' primary' : ''}`}
            disabled={!vrSupported}
            onClick={onStartVr}
            title={vrSupported ? 'Enter native WebXR headset walkthrough' : 'Requires Meta Quest / PC WebXR headset or desktop emulator'}
          >
            <Glasses size={13} aria-hidden="true" />
            <span>{vrSupported ? 'Enter VR Headset (Quest)' : 'Quest Headset VR (WebXR)'}</span>
          </button>
          <button
            type="button"
            className={`view3d-xr-btn${isWalkActive ? ' active' : ''}`}
            onClick={onStartDesktopWalk}
          >
            <Footprints size={13} aria-hidden="true" />
            <span>{isWalkActive ? 'Walking Active' : 'First-Person Walk (All Floors)'}</span>
          </button>
        </div>

        <label className="view3d-xr-toggle">
          <input
            type="checkbox"
            checked={Boolean(stepSensorEnabled)}
            onChange={(e) => onToggleStepSensor?.(e.target.checked)}
          />
          <span>Step-Walk motion sensor in Phone VR</span>
        </label>

        <label className="view3d-xr-toggle">
          <input
            type="checkbox"
            checked={touchPadsEnabled}
            onChange={(e) => onToggleTouchPads(e.target.checked)}
          />
          <span>Show on-screen Move &amp; Look touch pads</span>
        </label>
      </div>

      {/* Augmented Reality Section */}
      <div className="view3d-xr-section">
        <div className="view3d-xr-sec-title">Augmented Reality Scale &amp; Launch</div>
        <div className="view3d-xr-scale-row">
          <button
            type="button"
            className={`view3d-sun-chip${arScaleMode === 'tabletop' ? ' active' : ''}`}
            onClick={() => onChangeArScaleMode('tabletop')}
          >
            Tabletop (~85 cm)
          </button>
          <button
            type="button"
            className={`view3d-sun-chip${arScaleMode === 'lifesize' ? ' active' : ''}`}
            onClick={() => onChangeArScaleMode('lifesize')}
          >
            1:1 Walk-In
          </button>
        </div>

        <div className="view3d-xr-actions">
          {arSupported && (
            <button
              type="button"
              className="view3d-xr-btn primary"
              onClick={onStartAr}
            >
              <Scan size={13} aria-hidden="true" />
              <span>Launch WebXR Camera AR</span>
            </button>
          )}
          <button
            type="button"
            className={`view3d-xr-btn${isIosQuickLook && !arSupported ? ' primary' : ''}`}
            disabled={usdzExporting}
            onClick={() => onExportUsdz?.({ quickLook: isIosQuickLook })}
          >
            <Smartphone size={13} aria-hidden="true" />
            <span>
              {usdzExporting
                ? 'Building AR Scene…'
                : isIosQuickLook
                ? 'View in iOS AR Quick Look (.USDZ)'
                : 'Export Apple AR (.USDZ)'}
            </span>
          </button>
        </div>

        {!arSupported && !isIosQuickLook && (
          <p className="view3d-xr-note">
            <Sparkles size={11} aria-hidden="true" />
            <span>
              Desktop browsers cannot open camera passthrough directly — open Envisioner in Android Chrome for live WebXR AR, or AirDrop the <code>.usdz</code> file to iPhone/iPad for native true-scale AR Quick Look.
            </span>
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Floating DOM Overlay rendered over live WebXR Camera AR (`immersive-ar`).
 */
export function ArSessionOverlay({
  overlayRef,
  xrState,
  arScaleMode,
  onChangeArScaleMode,
  onPlaceHere,
  onResetPlacement,
  onExitAr,
}) {
  const isAr = xrState?.active && xrState?.mode === 'ar';
  return (
    <div
      ref={overlayRef}
      className={`view3d-ar-dom-overlay${isAr ? ' active' : ''}`}
      style={{ display: isAr ? 'flex' : 'none' }}
    >
      <div className="view3d-ar-pill">
        <Move3d size={14} className="view3d-walk-icon" aria-hidden="true" />
        <span>
          {xrState?.arPlaced
            ? 'AR Anchored'
            : xrState?.hasHit
            ? 'Surface detected — tap Place Model'
            : 'Move phone slowly to scan floor or table'}
        </span>
      </div>

      <div className="view3d-ar-controls">
        <button
          type="button"
          className={`view3d-ar-btn${arScaleMode === 'tabletop' ? ' active' : ''}`}
          onClick={() => onChangeArScaleMode('tabletop')}
        >
          Tabletop
        </button>
        <button
          type="button"
          className={`view3d-ar-btn${arScaleMode === 'lifesize' ? ' active' : ''}`}
          onClick={() => onChangeArScaleMode('lifesize')}
        >
          1:1 Real Size
        </button>
        {!xrState?.arPlaced ? (
          <button type="button" className="view3d-ar-btn primary" onClick={onPlaceHere}>
            Place Model
          </button>
        ) : (
          <button type="button" className="view3d-ar-btn" onClick={onResetPlacement}>
            Move Anchor
          </button>
        )}
        <button type="button" className="view3d-ar-btn danger" onClick={onExitAr}>
          Exit AR
        </button>
      </div>
    </div>
  );
}

/**
 * Quick 1-click room teleport bar rendered above the Walk HUD.
 */
export function WalkRoomBar({ roomTargets = [], onTeleportRoom, visible }) {
  if (!visible || roomTargets.length === 0) return null;
  return (
    <div className="view3d-walk-rooms" role="toolbar" aria-label="Teleport to room">
      {roomTargets.map((room) => (
        <button
          key={room.id}
          type="button"
          className="view3d-walk-room-chip"
          onClick={() => onTeleportRoom?.(room)}
        >
          {room.name}
        </button>
      ))}
    </div>
  );
}

/**
 * Dual-Thumb Touch Joysticks + Elevation buttons for Walk Mode on touch/tablet/desktop.
 */
export function TouchWalkOverlay({
  virtualInputRef,
  onAdjustEyeHeight,
  onLookDragDelta,
  visible,
}) {
  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });
  const stickDragRef = useRef(null);
  const lookDragRef = useRef(null);

  if (!visible) return null;

  const updateStick = (clientX, clientY) => {
    if (!stickDragRef.current) return;
    const maxR = 34;
    const rawX = clientX - stickDragRef.current.originX;
    const rawY = clientY - stickDragRef.current.originY;
    const dist = Math.hypot(rawX, rawY);
    const clampedX = dist > maxR ? (rawX / dist) * maxR : rawX;
    const clampedY = dist > maxR ? (rawY / dist) * maxR : rawY;
    setKnobOffset({ x: clampedX, y: clampedY });
    if (virtualInputRef?.current) {
      virtualInputRef.current.moveX = clampedX / maxR;
      virtualInputRef.current.moveY = -clampedY / maxR; // screen up -> forward (+moveY)
    }
  };

  const resetStick = () => {
    stickDragRef.current = null;
    setKnobOffset({ x: 0, y: 0 });
    if (virtualInputRef?.current) {
      virtualInputRef.current.moveX = 0;
      virtualInputRef.current.moveY = 0;
    }
  };

  return (
    <div className="view3d-touch-layer" aria-label="Touch walkthrough controls">

      {/* Left Move Thumbstick */}
      <div
        className="view3d-joystick-base"
        role="application"
        aria-label="Move joystick"
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          stickDragRef.current = {
            originX: rect.left + rect.width / 2,
            originY: rect.top + rect.height / 2,
          };
          updateStick(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!stickDragRef.current) return;
          e.stopPropagation();
          updateStick(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          resetStick();
        }}
        onPointerCancel={resetStick}
      >
        <span className="view3d-joystick-label">MOVE</span>
        <div
          className="view3d-joystick-knob"
          style={{ transform: `translate(${knobOffset.x}px, ${knobOffset.y}px)` }}
        />
      </div>

      {/* Right Elevation +/- and Look Pad */}
      <div className="view3d-touch-right">
        <div className="view3d-elev-col">
          <button
            type="button"
            className="view3d-elev-btn"
            onClick={() => onAdjustEyeHeight?.(0.35)}
            title="Raise Eye Height (+0.35m)"
          >
            +Up
          </button>
          <button
            type="button"
            className="view3d-elev-btn"
            onClick={() => onAdjustEyeHeight?.(-0.35)}
            title="Lower Eye Height (-0.35m)"
          >
            -Dn
          </button>
        </div>

        <div
          className="view3d-look-pad"
          role="application"
          aria-label="Look around pad"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            lookDragRef.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            if (!lookDragRef.current) return;
            e.stopPropagation();
            const dx = e.clientX - lookDragRef.current.x;
            const dy = e.clientY - lookDragRef.current.y;
            lookDragRef.current = { x: e.clientX, y: e.clientY };
            onLookDragDelta?.(dx, dy);
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            lookDragRef.current = null;
          }}
          onPointerCancel={() => {
            lookDragRef.current = null;
          }}
        >
          <Box size={14} aria-hidden="true" />
          <span>LOOK</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Minimal unobtrusive HUD overlay for Phone-in-Box Stereo Cardboard VR mode.
 */
export function PhoneVrOverlay({
  visible,
  hudState,
  autoWalk,
  stepSensorEnabled,
  floorLabels = [],
  onToggleAutoWalk,
  onToggleStepSensor,
  onRecenter,
  onSetHoldWalk,
  onExit,
}) {
  if (!visible) return null;

  const floorIdx = hudState?.floorIdx ?? 0;
  const floorName = floorLabels[floorIdx] || (floorIdx === 0 ? 'Ground Floor' : `Floor ${floorIdx}`);
  const elevY = (hudState?.footY ?? 0).toFixed(2);
  const steps = hudState?.stepCount ?? 0;

  return (
    <div className="view3d-phonevr-overlay" role="region" aria-label="Phone Stereo VR controls">
      <div className="view3d-phonevr-divider" aria-hidden="true" />

      <div className="view3d-phonevr-bar">
        <span className="view3d-phonevr-status">
          <strong>{floorName}</strong> · +{elevY}m
          {stepSensorEnabled ? ` · ${steps} steps` : ''}
        </span>
        <button
          type="button"
          className={`view3d-ar-btn${autoWalk ? ' active' : ''}`}
          onClick={onToggleAutoWalk}
          title="Continuously walk forward along head look direction (ideal inside closed VR boxes)"
        >
          {autoWalk ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
          <span>{autoWalk ? 'Walking' : 'Auto-Walk'}</span>
        </button>
        <button
          type="button"
          className={`view3d-ar-btn${stepSensorEnabled ? ' active' : ''}`}
          onClick={onToggleStepSensor}
          title="Detect physical steps / walk-in-place via motion sensor"
        >
          <Footprints size={12} aria-hidden="true" />
          <span>{stepSensorEnabled ? 'Steps ON' : 'Steps OFF'}</span>
        </button>
        <button
          type="button"
          className="view3d-ar-btn"
          onClick={onRecenter}
          title="Reset forward view direction"
        >
          <RotateCcw size={12} aria-hidden="true" />
          <span>Recenter</span>
        </button>
        <button
          type="button"
          className="view3d-ar-btn danger"
          onClick={onExit}
        >
          Exit VR
        </button>
      </div>

      <button
        type="button"
        className="view3d-phonevr-hold-btn"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture?.(e.pointerId);
          onSetHoldWalk?.(true);
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          onSetHoldWalk?.(false);
        }}
        onPointerCancel={() => onSetHoldWalk?.(false)}
        onTouchStart={(e) => {
          e.stopPropagation();
          onSetHoldWalk?.(true);
        }}
        onTouchEnd={(e) => {
          e.stopPropagation();
          onSetHoldWalk?.(false);
        }}
        onTouchCancel={() => onSetHoldWalk?.(false)}
      >
        <Footprints size={13} aria-hidden="true" />
        <span>
          {hudState?.movingToSpot
            ? 'Walking to tapped spot…'
            : 'Double-tap anywhere to go · or Hold here'}
        </span>
      </button>
    </div>
  );
}
