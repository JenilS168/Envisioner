import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Download, X } from 'lucide-react';
import { computeProjectSchedule } from '../utils/schedule';

/**
 * ScheduleModal — Live architectural Area & Quantity Takeoff across all levels.
 */
export default function ScheduleModal({
  design,
  projectName = 'Untitled Project',
  onExportCsv,
  onClose,
}) {
  const [selectedFloorId, setSelectedFloorId] = useState('all');

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const schedule = useMemo(() => computeProjectSchedule(design), [design]);

  const filteredFloors = useMemo(() => {
    if (selectedFloorId === 'all') return schedule.floors;
    return schedule.floors.filter((f) => f.floorId === selectedFloorId);
  }, [schedule.floors, selectedFloorId]);

  const filteredRooms = useMemo(() => {
    if (selectedFloorId === 'all') return schedule.rooms;
    return schedule.rooms.filter((r) => r.floorId === selectedFloorId);
  }, [schedule.rooms, selectedFloorId]);

  const activeTotals = useMemo(() => {
    if (selectedFloorId === 'all') return schedule.totals;
    const f = schedule.floors.find((row) => row.floorId === selectedFloorId);
    if (!f) return schedule.totals;
    return {
      floorCount: 1,
      wallCount: f.wallCount,
      wallLengthM: f.wallLengthM,
      grossWallAreaSqm: f.grossWallAreaSqm,
      openingsAreaSqm: f.openingsAreaSqm,
      netWallAreaSqm: f.netWallAreaSqm,
      roomCount: f.roomCount,
      totalAreaSqm: f.totalAreaSqm,
      totalPerimeterM: f.totalPerimeterM,
      doorCount: f.doorCount,
      windowCount: f.windowCount,
      stairCount: f.stairCount,
      furnitureCount: f.furnitureCount,
    };
  }, [schedule, selectedFloorId]);

  return (
    <div className="hdr-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="hdr-modal schedule-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="hdr-modal-header">
          <ClipboardList size={18} style={{ color: 'var(--accent-primary)' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 id="schedule-modal-title">Area &amp; Quantity Schedule</h3>
            <div className="schedule-subtitle">{projectName}</div>
          </div>

          {schedule.floors.length > 1 && (
            <select
              className="form-select schedule-floor-filter"
              aria-label="Filter schedule by level"
              value={selectedFloorId}
              onChange={(e) => setSelectedFloorId(e.target.value)}
            >
              <option value="all">All Levels ({schedule.floors.length})</option>
              {schedule.floors.map((f) => (
                <option key={f.floorId} value={f.floorId}>
                  {f.label}
                </option>
              ))}
            </select>
          )}

          {onExportCsv && (
            <button
              type="button"
              className="btn btn-accent-soft btn-sm"
              onClick={() => onExportCsv(schedule)}
              title="Download Quantity Takeoff (.csv)"
            >
              <Download size={13} aria-hidden="true" />
              <span>Export .CSV</span>
            </button>
          )}

          <button
            type="button"
            className="hdr-modal-close"
            onClick={onClose}
            aria-label="Close schedule"
          >
            <X size={15} />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="schedule-kpi-grid">
          <div className="schedule-kpi">
            <span>Floor Area</span>
            <strong>{activeTotals.totalAreaSqm.toFixed(1)} m²</strong>
            <small>{activeTotals.roomCount} enclosed {activeTotals.roomCount === 1 ? 'room' : 'rooms'}</small>
          </div>
          <div className="schedule-kpi">
            <span>Wall Centerline</span>
            <strong>{activeTotals.wallLengthM.toFixed(1)} m</strong>
            <small>{activeTotals.wallCount} segments</small>
          </div>
          <div className="schedule-kpi">
            <span>Net Wall Surface</span>
            <strong>{activeTotals.netWallAreaSqm.toFixed(1)} m²</strong>
            <small>−{activeTotals.openingsAreaSqm.toFixed(1)} m² openings</small>
          </div>
          <div className="schedule-kpi">
            <span>Openings &amp; Circ.</span>
            <strong>{activeTotals.doorCount + activeTotals.windowCount}</strong>
            <small>{activeTotals.doorCount} doors · {activeTotals.windowCount} win · {activeTotals.stairCount} stairs</small>
          </div>
        </div>

        <div className="schedule-sections">
          {/* Room Schedule */}
          <section className="schedule-section">
            <div className="schedule-section-head">
              <h4>Room Area Schedule</h4>
              <span>{filteredRooms.length} {filteredRooms.length === 1 ? 'zone' : 'zones'}</span>
            </div>
            {filteredRooms.length === 0 ? (
              <div className="schedule-empty">No enclosed rooms detected in the selected scope.</div>
            ) : (
              <div className="schedule-table-wrap">
                <table className="schedule-table">
                  <thead>
                    <tr>
                      <th>Room</th>
                      <th>Name</th>
                      <th>Level</th>
                      <th className="num">Area (m²)</th>
                      <th className="num">Perimeter (m)</th>
                      <th>Roof</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRooms.map((r) => (
                      <tr key={r.id}>
                        <td className="mono">{r.roomCode}</td>
                        <td>{r.roomName || <span style={{ color: 'var(--text-dim)' }}>Unnamed</span>}</td>
                        <td>{r.floorLabel}</td>
                        <td className="num mono">{r.areaSqm.toFixed(2)}</td>
                        <td className="num mono">{r.perimeterM.toFixed(2)}</td>
                        <td>{r.roofEnabled ? `${r.roofType} (${r.roofPreset})` : 'Open / Slab'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Level Summary (when viewing All Levels) */}
          {selectedFloorId === 'all' && filteredFloors.length > 0 && (
            <section className="schedule-section">
              <div className="schedule-section-head">
                <h4>Level Breakdown</h4>
                <span>{filteredFloors.length} {filteredFloors.length === 1 ? 'level' : 'levels'}</span>
              </div>
              <div className="schedule-table-wrap">
                <table className="schedule-table">
                  <thead>
                    <tr>
                      <th>Level</th>
                      <th className="num">Elev.</th>
                      <th className="num">Rooms</th>
                      <th className="num">Area (m²)</th>
                      <th className="num">Walls (m)</th>
                      <th className="num">Openings</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredFloors.map((f) => (
                      <tr key={f.floorId}>
                        <td>{f.label}</td>
                        <td className="num mono">+{f.elevationM.toFixed(1)}m</td>
                        <td className="num mono">{f.roomCount}</td>
                        <td className="num mono">{f.totalAreaSqm.toFixed(2)}</td>
                        <td className="num mono">{f.wallLengthM.toFixed(2)}</td>
                        <td className="num mono">{f.doorCount}D / {f.windowCount}W</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Wall Finishes & Furnishings Split */}
          <div className="schedule-split-row">
            <section className="schedule-section">
              <div className="schedule-section-head">
                <h4>Wall Finishes (All Levels)</h4>
                <span>{schedule.wallFinishes.length} types</span>
              </div>
              {schedule.wallFinishes.length === 0 ? (
                <div className="schedule-empty">No walls drafted yet.</div>
              ) : (
                <div className="schedule-table-wrap">
                  <table className="schedule-table">
                    <thead>
                      <tr>
                        <th>Finish</th>
                        <th className="num">Len (m)</th>
                        <th className="num">Net (m²)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {schedule.wallFinishes.map((wf) => (
                        <tr key={wf.preset}>
                          <td>{wf.label}</td>
                          <td className="num mono">{wf.lengthM.toFixed(1)}</td>
                          <td className="num mono">{wf.netAreaSqm.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="schedule-section">
              <div className="schedule-section-head">
                <h4>Furnishings (All Levels)</h4>
                <span>{schedule.totals.furnitureCount} items</span>
              </div>
              {schedule.furnitureSummary.length === 0 ? (
                <div className="schedule-empty">No furniture placed yet.</div>
              ) : (
                <div className="schedule-table-wrap">
                  <table className="schedule-table">
                    <thead>
                      <tr>
                        <th>Catalog Item</th>
                        <th className="num">Qty</th>
                      </tr>
                    </thead>
                    <tbody>
                      {schedule.furnitureSummary.map((item) => (
                        <tr key={item.type}>
                          <td>{item.label}</td>
                          <td className="num mono">{item.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
