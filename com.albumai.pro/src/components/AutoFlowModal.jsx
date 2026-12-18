import React, {useState} from "react";
import UxpDropdown from "./UxpDropdown";
import Button from "./SidebarButton";
import PhotoImage from "./PhotoImage";
import {SPREAD_TARGET_TOLERANCE} from "../services/AlbumProjectSettings";

const wholeNumber = /^[1-9]\d*$/;
const templateName = template => template.name || template.fileName || template.id;

export default function AutoFlowModal({pages, events, target, replacing, onClose, onPreview, onGenerate, onEditEvent}) {
    const [eventCounts, setEventCounts] = useState({});
    const [locks, setLocks] = useState({});
    const [reviewedTails, setReviewedTails] = useState({});
    const [openEvent, setOpenEvent] = useState(null);
    const [plan, setPlan] = useState(null);
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState("");
    const [progress, setProgress] = useState("");
    const [error, setError] = useState("");
    const photoCount = events.reduce((sum, event) => sum + event.photoCount, 0);
    const invalidEventCount = events.some(({id, photoCount}) => eventCounts[id] &&
        (!wholeNumber.test(eventCounts[id]) || Number(eventCounts[id]) > Math.floor(photoCount / 2)));
    const rows = new Map(plan?.rows.map(row => [row.id, row]));
    const templateLabels = new Map(plan?.catalog.map(template => [template.id, templateName(template)]));

    function revise() {
        setDirty(true);
        setError("");
    }

    async function preview() {
        setBusy("preview");
        setProgress("Preparing the spread plan…");
        setError("");
        try {
            const counts = Object.fromEntries(events.filter(event => eventCounts[event.id])
                .map(event => [event.id, Number(eventCounts[event.id])]));
            setPlan(await onPreview({counts, locks, reviewedTails}, setProgress));
            setDirty(false);
        } catch (error) {
            setPlan(null);
            setError(error.message || "Could not preview the spread plan.");
        } finally {
            setBusy("");
        }
    }

    async function generate() {
        setBusy("generate");
        setProgress("Preparing spreads…");
        setError("");
        try {
            await onGenerate(plan, setProgress);
            onClose();
        } catch (error) {
            setError(error.message || "Could not generate spreads.");
        } finally {
            setBusy("");
        }
    }

    function setTemplateLock(lane, spread, templateId) {
        setLocks(previous => {
            const rest = (previous[lane.id] || []).filter(lock => lock.start !== spread.start);
            return {...previous, [lane.id]: templateId ? [...rest, {start: spread.start, size: spread.size, templateId}] : rest};
        });
        revise();
    }

    return <div className="autoflow-modal-backdrop" role="dialog" aria-modal="true" aria-label="Spread plan">
        <div className="autoflow-modal-container design-flow-dialog spread-plan-dialog">
            <div className="autoflow-modal-header"><h3>Spread plan</h3>
                <Button onClick={onClose} disabled={Boolean(busy)}>Close</Button></div>
            <div className="autoflow-modal-body">
                <div className="spread-plan-target">
                    <strong>{target && photoCount ? `Project target · ${target} main spreads (±${SPREAD_TARGET_TOLERANCE})` :
                        "Main spread count · Auto"}</strong>
                    <span>{photoCount} photos · Box, Cover, First Page and Last Page count separately.</span>
                </div>
                {plan && !dirty && <div role="status">
                    {plan.issue || plan.count + " planned spreads"}
                    {plan.special?.map(page => <div key={page.id}>{page.label} · {templateLabels.get(page.templateId)}</div>)}
                </div>}
                {plan && dirty && <div role="status">Preview again to apply changes.</div>}
                {events.length > 0 && <span>Enter a count to lock an event. Leave it on Auto to share the album target.</span>}
                <div className="spread-plan-events">
                    {events.map(event => {
                        const row = rows.get(event.id);
                        const expanded = openEvent === event.id;
                        const locked = event.lanes.some(lane => locks[lane.id]?.length || reviewedTails[lane.id]);
                        const adjustedCount = row?.lanes.reduce((sum, lane) => sum + lane.spreads.filter(spread => spread.notice).length, 0);
                        const plannedCount = row?.lanes.reduce((sum, lane) => sum + lane.spreads.length, 0);
                        return <section key={event.id} className="spread-plan-event">
                            <div className="spread-plan-event-header">
                                <Button className="spread-plan-event-toggle" aria-expanded={expanded} disabled={Boolean(busy)}
                                    onClick={() => setOpenEvent(expanded ? null : event.id)}>
                                    {expanded ? "▾ " : "▸ "}{event.name}
                                </Button>
                                <span>{event.photoCount} photos{plannedCount ? " · " + plannedCount + " spreads" : ""}</span>
                                <input type="text" inputMode="numeric" maxLength={3} placeholder="Auto"
                                    aria-label={event.name + " spread count lock"} title="Enter a count to lock it. Clear for Auto."
                                    value={eventCounts[event.id] || ""} disabled={Boolean(busy)}
                                    aria-invalid={Boolean(eventCounts[event.id] && (!wholeNumber.test(eventCounts[event.id]) ||
                                        Number(eventCounts[event.id]) > Math.floor(event.photoCount / 2))) || undefined}
                                    onChange={change => {
                                        setEventCounts(previous => ({...previous, [event.id]: change.target.value.trim()})); revise();
                                    }} />
                            </div>
                            {adjustedCount > 0 && !dirty && <div className="spread-plan-issue">{adjustedCount} layout{adjustedCount === 1 ? "" : "s"} adjusted · open event to review</div>}
                            {row?.issue && !dirty && <div className="spread-plan-issue">
                                <span role="alert">{row.issue}</span>
                                <Button disabled={Boolean(busy)} onClick={() => onEditEvent(event.id)}>Edit event</Button>
                            </div>}
                            {expanded && <div className="spread-plan-event-content">
                                {locked && <Button disabled={Boolean(busy)} onClick={() => {
                                    setLocks(previous => ({...previous, ...Object.fromEntries(event.lanes.map(lane => [lane.id, []]))}));
                                    setReviewedTails(previous => ({...previous, ...Object.fromEntries(event.lanes.map(lane => [lane.id, null]))}));
                                    revise();
                                }}>Clear PSD choices</Button>}
                                {!row && <span>Preview plan to see the spreads here.</span>}
                                {row?.tail && !dirty && <div className="spread-plan-lane">
                                    <strong>Review · {row.tail.photos.length} photos</strong>
                                    <div>{row.tail.reason}</div>
                                    {row.tail.template && <div>
                                        Suggested PSD · {templateName(row.tail.template)}
                                        <Button disabled={Boolean(busy)} onClick={() => {
                                            setReviewedTails(previous => ({...previous, [row.tail.laneId]: {
                                                start: row.tail.start, templateId: row.tail.template.id
                                            }}));
                                            revise();
                                        }}>Use this PSD</Button>
                                    </div>}
                                    <div className="spread-plan-thumbnails">
                                        {row.tail.photos.slice(0, 12).map((photo, index) => <div key={photo.id} title={photo.name}>
                                            <PhotoImage photo={photo} role="spread-plan" profile="draft" alt={photo.name}
                                                style={{width: 34, height: 34, objectFit: "cover"}}/>
                                            {row.tail.slots?.[index] && <span>Slot {index + 1}</span>}
                                        </div>)}
                                    </div>
                                    {row.tail.photos.length > 12 && <div>Open Edit event to see all photos.</div>}
                                </div>}
                                {Boolean(row?.feasible.length) && <div>Available counts · {row.feasible.join(", ")}</div>}
                                {row?.lanes.map(lane => <div className="spread-plan-lane" key={lane.id}>
                                    <strong>{lane.label}</strong>
                                    {lane.spreads.map((spread, index) => {
                                        const currentLock = locks[lane.id]?.find(lock => lock.start === spread.start);
                                        const available = lane.templates.filter(template => template.smartObjects.length === spread.size);
                                        return <div className="spread-plan-spread" key={spread.start}>
                                            <div><strong>{index + 1} · {spread.size} photos</strong>
                                                <span>{templateLabels.get(spread.sheet.templateId)}</span>
                                                {spread.notice && <span>{spread.notice}</span>}
                                                {spread.sheet.slots.some(slot => slot.fitMode === "fit") &&
                                                    <span>Fit used for orientation mismatch</span>}
                                            </div>
                                            <div className="spread-plan-thumbnails">
                                                {spread.photos.map(photo => <PhotoImage key={photo.id} photo={photo}
                                                    role="spread-plan" profile="draft" alt={photo.name}
                                                    style={{width: 34, height: 34, objectFit: "cover"}}/>)}
                                            </div>
                                            <UxpDropdown ariaLabel={event.name + " " + lane.label + " PSD for spread " + (index + 1)}
                                                value={currentLock?.templateId || ""} disabled={Boolean(busy)}
                                                options={[{value: "", label: "Automatic PSD"}, ...available.map(template =>
                                                    ({value: template.id, label: templateName(template)}))]}
                                                onValueChange={id => setTemplateLock(lane, spread, id)}/>
                                        </div>;
                                    })}
                                </div>)}
                            </div>}
                        </section>;
                    })}
                </div>
                {invalidEventCount && <div role="alert">Enter a whole number within the event’s photo count, allowing at least two photos per spread.</div>}
                {busy && progress && <div role="status">{progress}</div>}
                {error && <div role="alert">{error}</div>}
                {replacing && plan?.ready && !dirty && <div>Generate replaces the current Design spreads. You can undo from the project toolbar.</div>}
            </div>
            <div className="autoflow-modal-footer spread-plan-actions">
                <Button disabled={Boolean(busy) || invalidEventCount ||
                    (!events.length && !pages.length)} onClick={preview}>
                    {busy === "preview" ? "Planning…" : "Preview plan"}
                </Button>
                <Button disabled={Boolean(busy) || dirty || !plan?.ready} onClick={generate}>
                    {busy === "generate" ? "Generating…" : "Generate spreads"}
                </Button>
            </div>
        </div>
    </div>;
}
