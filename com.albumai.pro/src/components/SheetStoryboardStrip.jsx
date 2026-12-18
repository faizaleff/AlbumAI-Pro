import { specialAlbumPage } from "../services/AlbumPhotoSelects";
import { PsdPreviews } from "../services/TemplateDocumentReader";
import React, {useEffect, useRef, useState} from "react";
import SidebarButton from "./SidebarButton";

// UXP does not consistently propagate :hover to a thumbnail's wrapper.
export function bindStoryboardHover(track,doc=document){
    let active=null;
    const show=node=>{if(node===active)return;active?.removeAttribute('data-actions-visible');active=node;active?.setAttribute('data-actions-visible','true');};
    const move=e=>{const card=e.target?.closest?.('[data-spread-card]');show(card&&track.contains(card)?card:null);};
    const leave=()=>show(null);
    doc.addEventListener('mousemove',move);track.addEventListener('mouseover',move);track.addEventListener('mouseleave',leave);
    return()=>{leave();doc.removeEventListener('mousemove',move);track.removeEventListener('mouseover',move);track.removeEventListener('mouseleave',leave);};
}

function DuplicateSpreadAction({sheetId, index, disabled, onDuplicate}) {
    const root = useRef(null);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        if (!open) return;
        const close = e => { if (e.type === "keydown" ? e.key === "Escape" : !root.current?.contains(e.target)) setOpen(false); };
        document.addEventListener("mousedown", close, true);
        document.addEventListener("keydown", close, true);
        return () => { document.removeEventListener("mousedown", close, true); document.removeEventListener("keydown", close, true); };
    }, [open]);
    useEffect(() => { if(disabled)setOpen(false); }, [disabled]);
    const duplicate = destination => {setOpen(false);onDuplicate(sheetId,destination);};
    return <div ref={root} className={"design-thumb-duplicate"+(open?" is-open":"")} data-spread-action="duplicate">
        <SidebarButton className="design-thumb-copy" disabled={disabled} title="Duplicate next to this spread"
            aria-label={"Duplicate spread " + (index + 1) + " next"} onClick={() => duplicate("next")}>
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 5h9v9H5zM11 5V2H2v9h3" fill="none" stroke="currentColor" strokeWidth="1.3"/></svg>
        </SidebarButton>
        <SidebarButton className="design-thumb-copy-more" disabled={disabled} title="Duplicate options" aria-label="Duplicate options"
            aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>▾</SidebarButton>
        {open && <div className="design-thumb-copy-menu">
            <SidebarButton disabled={disabled} onClick={() => duplicate("next")}>Duplicate next</SidebarButton>
            <SidebarButton disabled={disabled} onClick={() => duplicate("end")}>Duplicate to end</SidebarButton>
        </div>}
    </div>;
}

function MiniSpreadPreview({ slotCount = 1, filledCount = 0 }) {
    const slots = Array.from({ length: Math.max(1, Math.min(6, slotCount)) });

    return (
        <div className="storyboard-mini-spread">
            {slots.map((_, i) => (
                <div
                    key={i}
                    className={`mini-slot${i < filledCount ? " filled" : ""}`}
                />
            ))}
        </div>
    );
}

function StoryboardCard({
    sheet,
    index,
    totalSheets,
    template,
    isSelected,
    onSelect,
    onMove,
    onDuplicate,
    onRemove,
    disabled
}) {
    const assignedSlots = Array.isArray(sheet.slots) ? sheet.slots : [];
    const templateSlots = Array.isArray(template?.smartObjects) && template.smartObjects.length > 0
        ? template.smartObjects.length
        : (Number.isInteger(template?.slotCount) && template.slotCount > 0 ? template.slotCount : null);
    const totalSlots = templateSlots || (assignedSlots.length > 0 ? assignedSlots.length : 1);
    const filledCount = Math.min(assignedSlots.length, totalSlots);
    const isFull = filledCount >= totalSlots && totalSlots > 0;

    return (
        <div
            className={`storyboard-card${isSelected ? " is-selected" : ""}`}
            onClick={() => onSelect(sheet)}
        >
            <div className="storyboard-card-header">
                <span className="storyboard-sheet-number">#{index + 1}</span>
                <span className={`storyboard-fill-pill${isFull ? " is-full" : filledCount > 0 ? " is-partial" : ""}`}>
                    {filledCount}/{totalSlots}
                </span>
            </div>

            <MiniSpreadPreview
                slotCount={totalSlots}
                filledCount={filledCount}
            />

            <div className="storyboard-card-info">
                <span className="storyboard-sheet-label" title={sheet.label || sheet.id}>
                    {sheet.label || sheet.id}
                </span>
                <span className="storyboard-template-name" title={template?.name || sheet.templateId}>
                    {template?.name || sheet.templateId}
                </span>
                {Array.isArray(sheet.typographyAssignments) && sheet.typographyAssignments.length > 0 && (
                    <span className="storyboard-template-name" title="Typography assignments saved for this sheet">
                        Typography: {sheet.typographyAssignments.length}
                    </span>
                )}
            </div>

            <div className="storyboard-card-actions" onClick={e => e.stopPropagation()}>
                <button
                    type="button"
                    className="storyboard-action-btn"
                    onClick={() => onMove(sheet.id, index - 1)}
                    disabled={disabled || index === 0}
                    title="Move sheet left"
                >
                    ←
                </button>
                <button
                    type="button"
                    className="storyboard-action-btn"
                    onClick={() => onMove(sheet.id, index + 1)}
                    disabled={disabled || index === totalSheets - 1}
                    title="Move sheet right"
                >
                    →
                </button>
                <button
                    type="button"
                    className="storyboard-action-btn"
                    onClick={() => onDuplicate(sheet.id)}
                    disabled={disabled}
                    title="Duplicate sheet"
                >
                    +
                </button>
                <button
                    type="button"
                    className="storyboard-action-btn danger"
                    onClick={() => onRemove(sheet.id)}
                    disabled={disabled}
                    title="Delete sheet"
                >
                    ✕
                </button>
            </div>
        </div>
    );
}

export default function SheetStoryboardStrip({
    sheets = [],
    selectedSheetId,
    templates = [],
    onSelectSheet,
    onMoveSheet,
    onDuplicateSheet,
    onRemoveSheet,
    onAddSheet,
    onRemoveAllSheets,
    disabled = false,
    compact = false,
    editingSheetId = null,
    selectionActive = true,
    onRefresh, renderDraft, automaticPreview = false, draftSheetId, draftSheetIds = [], renderBusy = false, refreshDisabled = disabled,
    projectId,
    photos = []
}) {
    const track = useRef(null);
    useEffect(()=>{if(compact&&track.current)return bindStoryboardHover(track.current);},[compact]);
    const selectedIndex = compact ? sheets.findIndex(sheet => sheet.id === selectedSheetId) : -1;
    const [previewRange, setPreviewRange] = useState({start: 0, end: 4});
    const updatePreviewRange = React.useCallback(() => {
        const viewport = track.current;
        const card = viewport?.querySelector("[data-spread-card]");
        if (!card) return;
        const width = card.getBoundingClientRect().width;
        if (!(width > 0)) return;
        const start = Math.max(0, Math.floor(viewport.scrollLeft / width) - 1);
        const end = start + Math.ceil(viewport.clientWidth / width) + 3;
        setPreviewRange(range => range.start === start && range.end === end ? range : {start, end});
    }, []);
    useEffect(() => {
        if (!compact) return;
        window.addEventListener("resize", updatePreviewRange);
        const viewport = track.current;
        const observer = typeof ResizeObserver === "function" && viewport ? new ResizeObserver(updatePreviewRange) : null;
        observer?.observe(viewport);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", updatePreviewRange);
        };
    }, [compact, updatePreviewRange]);
    useEffect(() => {
        if (selectedIndex < 0 || !track.current) {
            updatePreviewRange();
            return;
        }
        const viewport = track.current;
        const followSelection = () => {
            const card = Array.from(viewport.children).find(node =>
                node.getAttribute("data-spread-card") === selectedSheetId);
            if (!card) return;
            const item = card.getBoundingClientRect(), bounds = viewport.getBoundingClientRect();
            const left = item.left - bounds.left, right = item.right - bounds.right;
            if (left < 0) viewport.scrollLeft += left - 8;
            else if (right > 0) viewport.scrollLeft += right + 8;
            updatePreviewRange();
        };
        followSelection();
        // UXP can report the previous flex layout until the next animation frame.
        const frame = window.requestAnimationFrame?.(followSelection);
        return () => { if (frame != null) window.cancelAnimationFrame?.(frame); };
    }, [selectedSheetId, selectedIndex, sheets.length, updatePreviewRange]);
    const templateMap = new Map((templates || []).map(t => [t.id, t]));

    if (compact) {
        let spreadNumber = 0;
        return <section className="design-storyboard" aria-label="Album spreads">
            <div className="design-storyboard-track" ref={track} onScroll={updatePreviewRange}>
                {sheets.map((sheet, index) => {
                    const page = specialAlbumPage(sheet.id);
                    const caption = page ? page.label : `${String(++spreadNumber).padStart(2, "0")} · ${sheet.label || sheet.id}`;
                    const dimmed=editingSheetId!=null && sheet.id!==editingSheetId;
                    const nearby = index === selectedIndex || (index >= previewRange.start && index < previewRange.end);
                    const template = templateMap.get(sheet.templateId);
                    const resolved = nearby ? PsdPreviews.resolve(projectId, sheet, template, photos) : null;
                    const templateImage = nearby && !sheet.slots?.length && !sheet.slotLayout?.length &&
                        PsdPreviews.get(PsdPreviews.key(projectId, null, template));
                    const image = templateImage?.status === "ready" ? templateImage : resolved?.image;
                    const needsRefresh = nearby && (image?.status !== "ready" ||
                        (!automaticPreview && (draftSheetId === sheet.id || draftSheetIds.includes(sheet.id) || resolved.dirty)));
                    return <div key={sheet.id} className={"design-thumb-wrap"+(page ? " is-special-page" : "")+(dimmed?" is-edit-inactive":"")} data-spread-card={sheet.id}><SidebarButton
                    className={"design-spread-thumb" + (sheet.id === selectedSheetId && selectionActive ? " is-selected" : "")}
                    disabled={disabled || dimmed} aria-pressed={sheet.id === selectedSheetId}
                    aria-label={"Select spread " + (index + 1) + ": " + (sheet.label || sheet.id)} onClick={() => {if(!dimmed)onSelectSheet(sheet);}}>
                    <div className="design-spread-images">{(() => {
                        if (!nearby) return null;
                        return renderDraft?.(sheet, resolved) || (image?.status === "ready" ? <img className="design-spread-render" src={image.src} alt="Rendered spread"/> : <span>Preview pending</span>);
                    })()}</div>
                    <span>{caption}</span>
                </SidebarButton>
                    {needsRefresh && <div className="design-thumb-stale" aria-hidden="true"/>}
                    {onRefresh && needsRefresh && <SidebarButton data-spread-action="refresh" className="design-thumb-refresh" aria-label="Refresh preview" title="Refresh preview"
                        disabled={refreshDisabled || renderBusy || editingSheetId!=null} onClick={() => onRefresh(sheet.id)}>↻</SidebarButton>}
                    {!page && onDuplicateSheet && <DuplicateSpreadAction sheetId={sheet.id} index={index} disabled={disabled || renderBusy || editingSheetId!=null} onDuplicate={onDuplicateSheet}/>}
                    {onRemoveSheet && <SidebarButton data-spread-action="remove" className="design-thumb-remove"
                        aria-label={"Remove spread " + (index + 1)} title="Remove spread" disabled={disabled || editingSheetId!=null}
                        onClick={() => onRemoveSheet(sheet.id)}><svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg></SidebarButton>}
                </div>; })}
            </div>
            <div className="design-storyboard-actions">
                {onAddSheet && <SidebarButton className="design-spread-add" data-spread-action="add" disabled={disabled || editingSheetId!=null} onClick={onAddSheet}>+ Add spread</SidebarButton>}
                {onRemoveAllSheets && <SidebarButton className="design-remove-all" disabled={disabled || !sheets.length || editingSheetId!=null}
                    aria-label="Remove all spreads" title="Remove all spreads" onClick={onRemoveAllSheets}>Remove all</SidebarButton>}
            </div>
        </section>;
    }

    return (
        <section className="storyboard-strip-container" aria-label="Album Sheet Storyboard">
            <div className="storyboard-strip-header">
                <div className="storyboard-title-group">
                    <strong>Sheet Storyboard</strong>
                    <span className="storyboard-sheet-count">
                        {sheets.length} {sheets.length === 1 ? "sheet" : "sheets"}
                    </span>
                </div>
            </div>

            <div className="storyboard-scroll-track">
                {sheets.map((sheet, index) => {
                    const template = templateMap.get(sheet.templateId);
                    const isSelected = selectedSheetId === sheet.id;

                    return (
                        <StoryboardCard
                            key={sheet.id}
                            sheet={sheet}
                            index={index}
                            totalSheets={sheets.length}
                            template={template}
                            isSelected={isSelected}
                            onSelect={onSelectSheet}
                            onMove={onMoveSheet}
                            onDuplicate={onDuplicateSheet}
                            onRemove={onRemoveSheet}
                            disabled={disabled}
                        />
                    );
                })}

                {onAddSheet && (
                    <button
                        type="button"
                        className="storyboard-add-card"
                        onClick={onAddSheet}
                        disabled={disabled}
                        title="Add a new Album Sheet"
                    >
                        <span className="add-icon">+</span>
                        <span className="add-text">Add Sheet</span>
                    </button>
                )}
            </div>
        </section>
    );
}
