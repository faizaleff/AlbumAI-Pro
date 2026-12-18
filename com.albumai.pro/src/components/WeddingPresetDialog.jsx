import React, {useRef, useState} from "react";
import {EVENT_TEMPLATE_GROUPS} from "../services/DesignSections";
import {CEREMONY_TRADITIONS, WEDDING_COVERAGES, weddingPresetRows} from "../services/WeddingPresets";
import SidebarButton from "./SidebarButton";
import UxpDropdown from "./UxpDropdown";

const groups = EVENT_TEMPLATE_GROUPS.map(({pick, label}) => ({value: pick, label}));

export default function WeddingPresetDialog({saving, onClose, onCreate}) {
    const [coverage, setCoverage] = useState("wedding");
    const [tradition, setTradition] = useState("tamil-hindu");
    const [rows, setRows] = useState(() => weddingPresetRows(coverage, tradition));
    const [error, setError] = useState("");
    const nextCustom = useRef(0);
    const selected = rows.filter(row => row.selected);

    function selectPreset(nextCoverage, nextTradition) {
        setCoverage(nextCoverage);
        setTradition(nextTradition);
        setRows(weddingPresetRows(nextCoverage, nextTradition));
        setError("");
    }

    function update(id, patch) {
        setRows(current => current.map(row => row.id === id ? {...row, ...patch} : row));
    }

    function move(index, direction) {
        setRows(current => {
            const next = [...current];
            const [row] = next.splice(index, 1);
            next.splice(index + direction, 0, row);
            return next;
        });
    }

    async function create() {
        setError("");
        try {
            await onCreate(selected);
        } catch (failure) {
            setError(failure.message || "Could not create events.");
        }
    }

    return <div className="autoflow-modal-backdrop" role="dialog" aria-modal="true" aria-label="Wedding preset">
        <div className="autoflow-modal-container wedding-preset-dialog">
            <div className="autoflow-modal-header">
                <h3>Wedding preset</h3>
                <SidebarButton disabled={saving} onClick={onClose}>Close</SidebarButton>
            </div>
            <div className="wedding-preset-controls">
                <div className="wedding-preset-field"><span>Coverage</span><UxpDropdown ariaLabel="Coverage" value={coverage} options={WEDDING_COVERAGES}
                    disabled={saving} onValueChange={value => selectPreset(value, tradition)} /></div>
                <div className="wedding-preset-field"><span>Ceremony tradition</span><UxpDropdown ariaLabel="Ceremony tradition" value={tradition} options={CEREMONY_TRADITIONS}
                    disabled={saving}
                    onValueChange={value => selectPreset(coverage, value)} /></div>
            </div>
            <div className="autoflow-modal-body wedding-preset-list">
                {rows.map((row, index) => <div className="wedding-preset-row" key={row.id}>
                    <SidebarButton aria-pressed={row.selected} aria-label={`Include ${row.name || "custom event"}`}
                        className="wedding-preset-check" disabled={saving}
                        onClick={() => update(row.id, {selected: !row.selected})}>{row.selected ? "✓" : "○"}</SidebarButton>
                    <div className="wedding-preset-name">
                        <span>{row.section}</span>
                        <input aria-label="Event name" value={row.name} maxLength={80} placeholder="Event name"
                            disabled={saving} onChange={event => update(row.id, {name: event.target.value})} />
                    </div>
                    <UxpDropdown ariaLabel={`Template group for ${row.name}`} value={row.templateGroup}
                        options={groups} disabled={saving} onValueChange={templateGroup => update(row.id, {templateGroup})} />
                    <SidebarButton aria-label={`Move ${row.name} earlier`} disabled={saving || index === 0}
                        onClick={() => move(index, -1)}>↑</SidebarButton>
                    <SidebarButton aria-label={`Move ${row.name} later`} disabled={saving || index === rows.length - 1}
                        onClick={() => move(index, 1)}>↓</SidebarButton>
                </div>)}
                <SidebarButton disabled={saving} onClick={() => {
                    const id = `custom-${nextCustom.current++}`;
                    setRows(current => [...current, {id, section: "Custom", name: "", templateGroup: "main", selected: true}]);
                }}>+ Custom event</SidebarButton>
            </div>
            {error && <div className="wedding-preset-error" role="alert">{error}</div>}
            <div className="autoflow-modal-footer spread-plan-actions">
                <SidebarButton disabled={saving || !selected.length} onClick={create}>
                    {saving ? "Saving…" : `Create events (${selected.length})`}
                </SidebarButton>
            </div>
        </div>
    </div>;
}
