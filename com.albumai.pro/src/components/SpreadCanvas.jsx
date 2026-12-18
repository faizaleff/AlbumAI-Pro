import { unstable_batchedUpdates } from "react-dom";
import {groupSlotCells} from "../services/PhotoAutoFlowEngine";
import { fitTemplate } from "./ManualSpread";
import { createPhotoDecisionLookup, photoDecisionKey } from "../services/PhotoBrowserModel";
import ThumbnailZoom, {useThumbnailZoomMotion} from "./ThumbnailZoom";
import { ToolbarIcon } from "./LibraryToolbar";
import UxpDropdown from "./UxpDropdown";
import { specialAlbumPage } from "../services/AlbumPhotoSelects";
import { DESIGN_SECTIONS, designTemplateSection } from "../services/DesignSections";
import {bindSpreadNavigation,bindDesignFocus} from './SpreadNavigation';
import {FIT_VIEW,useSheetViewport,releaseSheetNavigation,focusSheetKeys,sheetInputTool} from './SheetViewport';
import {previewLayers,layerState,layerPatch,reorderLayer} from './LayerModel';
import {layoutMaskCover} from "../services/SlotLayoutPreview";
import SlotEditingSurface from "./SlotEditingSurface";
import {isPhotoFittedSlotFrame,orientSlotFrame,layoutRegions,restorePsdSlotFrames,setSlotFrame} from "../project/SlotLayout";
import {textPointScale,scopedTextChange} from "./TextToolModel";
import {bindPreviewTextInteractions} from "./PreviewTextInteractions";
import {textMetadata, previewTextLayers, newTextAssignment, copyTextValue} from "./TextToolModel";
import {installedTextFonts} from "../services/TextFontCatalog";
import {textDraftValue, textDraftPosition, PreviewTextLayer} from "./PreviewTextEditor";
import {RulerToggle} from "./RulerToggle";
import {bindSpreadDrag, transferSpreadPhoto} from "./spreadDrag";
import { normalizePhotoPosition } from "../project/AlbumSheetSchema";
import { PsdPreviews, previewSlotRegions } from "../services/TemplateDocumentReader";
import React, { useEffect, useRef, useState } from "react";
import PhotoImage from "./PhotoImage";
import SidebarButton from "./SidebarButton";
import SheetStoryboardStrip from "./SheetStoryboardStrip";

function TemplateCardPreview({image}) {
    if (image?.src) return <img src={image.src} alt=""/>;
    if (!image?.regions?.length) return null;
    return <div className="design-template-diagram" aria-label="Slot layout">
        {image.regions.map(region => <span key={region.id} style={{
            left: region.x * 100 + "%", top: region.y * 100 + "%",
            width: region.width * 100 + "%", height: region.height * 100 + "%"
        }}/>)}
    </div>;
}

const CROP_FOCUS_OPTIONS = ["center", "top", "bottom", "left", "right"];

function DesignToolIcon({kind}) {
    const paths = {
        slots: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
        rectangle: "M3 5h18v14H3z",
        ellipse: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18",
        freehand: "M3 17C0 6 9 2 12 7s12-1 9 7-10 9-11 3-6 6-7 0z",
        hand: "M5 12V7a2 2 0 0 1 4 0v5V4a2 2 0 0 1 4 0v8V6a2 2 0 0 1 4 0v7l1-4a2 2 0 0 1 4 1l-3 10H9l-7-7a2 2 0 0 1 3-1z",
        zoom: "M15 15l7 7M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14M6 10h8M10 6v8",
        ruler: "M3 5h18v14H3zM7 5v6M11 5v4M15 5v6M19 5v4",
        addSlot: "M3 3h18v18H3zM12 7v10M7 12h10",
        moveSlot: "M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4",
        apply: "M4 12l5 5L20 6",
        applyAll: "M2 12l5 5L18 6M12 17l10-10",
        discard: "M6 6l12 12M18 6L6 18",
        discardAll: "M7 3h14v14M3 7h14v14H3zM7 11l6 6M13 11l-6 6",
        reset: "M3 3v6h6M3 9a9 9 0 1 1 0 6",
        remove: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"
    };
    return <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[kind]} fill="none" stroke="#f4f6fa" strokeWidth="1.7"/></svg>;
}

function SlotCard({
    slot,
    assignedPhoto,
    cropFocus = "center",
    selectedPhoto,
    onAssign,
    onUnassign,
    onSetCropFocus,
    swapSourceSlotId,
    onStartSwap,
    onCancelSwap,
    disabled
}) {
    const slotId = slot?.layerId ?? slot?.id ?? slot?.slotId;
    const slotName = slot?.layerName ?? slot?.name ?? slot?.slotName ?? `Slot ${slotId}`;
    const isSwapSource = swapSourceSlotId != null && String(swapSourceSlotId) === String(slotId);

    const handleAssignSelected = () => {
        if (selectedPhoto?.id && !disabled) {
            onAssign(slotId, selectedPhoto.id);
        }
    };

    const cycleCropFocus = () => {
        if (disabled) return;
        const currentIndex = CROP_FOCUS_OPTIONS.indexOf(cropFocus);
        const nextIndex = (currentIndex + 1) % CROP_FOCUS_OPTIONS.length;
        onSetCropFocus(slotId, CROP_FOCUS_OPTIONS[nextIndex]);
    };

    const faceCount = assignedPhoto?.faces?.length || assignedPhoto?.aiAnalysis?.faces?.length || 0;

    return (
        <div
            className={`spread-slot-card${isSwapSource ? " is-swap-source" : ""}${assignedPhoto ? " has-photo" : " is-empty"}`}
        >
            <div className="spread-slot-header">
                <div className="spread-slot-title-group">
                    <span className="spread-slot-name" title={slotName}>{slotName}</span>
                    {faceCount > 0 && (
                        <span className="spread-slot-face-badge" title={`${faceCount} face${faceCount > 1 ? "s" : ""} detected`}>
                            👤 {faceCount}
                        </span>
                    )}
                </div>
                {assignedPhoto && (
                    <button
                        type="button"
                        className="spread-slot-crop-btn"
                        onClick={cycleCropFocus}
                        disabled={disabled}
                        title={`Crop focus: ${cropFocus}. Click to cycle.`}
                    >
                        Crop: {cropFocus}
                    </button>
                )}
            </div>

            <div className="spread-slot-preview-box">
                {assignedPhoto ? (
                    <div className={`spread-slot-image-wrapper crop-focus-${cropFocus}`}>
                        <PhotoImage photo={assignedPhoto} size={180} />
                    </div>
                ) : (
                    <div className="spread-slot-placeholder">
                        <span className="placeholder-icon">📷</span>
                        <span className="placeholder-text">Drop photo here</span>
                        <button
                            type="button"
                            className="spread-slot-assign-btn"
                            onClick={handleAssignSelected}
                            disabled={disabled || !selectedPhoto?.id}
                            title={selectedPhoto?.id
                                ? `Assign ${selectedPhoto.name || "selected photo"} to ${slotName}`
                                : "Select a photo in Library to assign it to this slot"}
                        >
                            + Assign {selectedPhoto?.name ? `(${selectedPhoto.name})` : "Selected"}
                        </button>
                    </div>
                )}
            </div>

            <div className="spread-slot-footer">
                {assignedPhoto ? (
                    <>
                        <span className="spread-slot-photo-name" title={assignedPhoto.name}>
                            {assignedPhoto.name}
                        </span>
                        <div className="spread-slot-actions">
                            {swapSourceSlotId == null ? (
                                <button
                                    type="button"
                                    className="spread-slot-action-btn"
                                    onClick={() => onStartSwap(slotId)}
                                    disabled={disabled}
                                    title="Swap photo with another slot"
                                >
                                    ⇄ Swap
                                </button>
                            ) : isSwapSource ? (
                                <button
                                    type="button"
                                    className="spread-slot-action-btn active"
                                    onClick={onCancelSwap}
                                    title="Cancel swap"
                                >
                                    Cancel
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className="spread-slot-action-btn active"
                                    onClick={() => onStartSwap(slotId)}
                                    disabled={disabled}
                                    title="Swap with this slot"
                                >
                                    ⇄ Swap Here
                                </button>
                            )}
                            <button
                                type="button"
                                className="spread-slot-action-btn danger"
                                onClick={() => onUnassign(slotId)}
                                disabled={disabled}
                                title="Clear photo from slot"
                            >
                                ✕
                            </button>
                        </div>
                    </>
                ) : (
                    <span className="spread-slot-status-empty">Empty slot</span>
                )}
            </div>
        </div>
    );
}

export default function SpreadCanvas({
    sheet,
    template,
    photos = [],
    selectedPhoto = null,
    onAssignSlot,
    onUnassignSlot,
    onSwapSlots,
    onSetSlotCrop,
    onRenderSheet,
    renderBusy = false,
    disabled = false
}) {
    const [swapSourceSlotId, setSwapSourceSlotId] = useState(null);

    if (!sheet) {
        return (
            <div className="spread-canvas-empty">
                <p>Select an Album Sheet from the storyboard below to design its spread.</p>
            </div>
        );
    }

    let smartObjects = (Array.isArray(template?.smartObjects) && template.smartObjects.length > 0)
        ? template.smartObjects.filter(slot => slot?.layerId != null)
        : [];

    if (smartObjects.length === 0) {
        if (template?.fileName === "01.psd" || template?.name === "01.psd" || template?.slotCount === 2) {
            smartObjects = [
                { layerId: 2, layerName: "Slot 2" },
                { layerId: 4, layerName: "Slot 4" }
            ];
        } else if (template?.fileName === "02.psd" || template?.name === "02.psd" || template?.slotCount === 1) {
            smartObjects = [
                { layerId: 2, layerName: "Slot 2" }
            ];
        }
    }

    const assignedSlots = Array.isArray(sheet.slots) ? sheet.slots : [];
    const photoById = new Map((photos || []).map(p => [String(p.id), p]));

    // Slot list is strictly derived from canonical registered template smartObjects,
    // or from existing assigned slots if template descriptor is unavailable.
    // Synthetic slot IDs are NEVER invented.
    let slotList = [];
    if (smartObjects.length > 0) {
        slotList = smartObjects.map(so => ({
            layerId: so.layerId,
            layerName: so.layerName || `Slot ${so.layerId}`
        }));
    } else if (assignedSlots.length > 0) {
        slotList = assignedSlots.map(s => ({
            layerId: s.slotId,
            layerName: `Slot ${s.slotId}`
        }));
    }

    const totalSlotsCount = smartObjects.length > 0
        ? smartObjects.length
        : (Number.isInteger(template?.slotCount) && template.slotCount > 0
            ? template.slotCount
            : (assignedSlots.length || 0));

    const handleStartOrCompleteSwap = (targetSlotId) => {
        if (swapSourceSlotId == null) {
            setSwapSourceSlotId(targetSlotId);
        } else if (String(swapSourceSlotId) !== String(targetSlotId)) {
            onSwapSlots(sheet.id, swapSourceSlotId, targetSlotId);
            setSwapSourceSlotId(null);
        } else {
            setSwapSourceSlotId(null);
        }
    };

    const filledCount = slotList.filter(slot => {
        const slotId = slot?.layerId ?? slot?.id ?? slot?.slotId;
        return assignedSlots.some(s => String(s.slotId) === String(slotId));
    }).length;

    return (
        <section className="spread-canvas-container" aria-label="Spread Canvas Designer">
            <div className="spread-canvas-header">
                <div className="spread-canvas-meta">
                    <h3 className="spread-sheet-title">{sheet.label || sheet.id}</h3>
                    <span className="spread-template-badge">{template?.name || sheet.templateId}</span>
                    <span className="spread-fill-badge">
                        {filledCount} / {totalSlotsCount || slotList.length} slots assigned
                    </span>
                </div>

                {onRenderSheet && (
                    <button
                        type="button"
                        className="spread-render-btn"
                        onClick={() => onRenderSheet(sheet.id)}
                        disabled={disabled || renderBusy || !slotList.length}
                        title="Render this spread in Photoshop"
                    >
                        {renderBusy ? "Rendering…" : "⚡ Render Spread"}
                    </button>
                )}
            </div>

            {slotList.length === 0 ? (
                <div className="spread-canvas-no-slots">
                    <p>No Smart Object photo slots detected for template: <strong>{template?.name || sheet.templateId}</strong>.</p>
                </div>
            ) : (
                <div className="spread-slots-grid">
                    {slotList.map((slot) => {
                        const slotId = slot?.layerId ?? slot?.id ?? slot?.slotId;
                        const assignment = assignedSlots.find(s => String(s.slotId) === String(slotId));
                        const assignedPhoto = assignment ? photoById.get(String(assignment.photoId)) : null;

                        return (
                            <SlotCard
                                key={slotId}
                                slot={slot}
                                assignedPhoto={assignedPhoto}
                                cropFocus={assignment?.cropFocus || "center"}
                                selectedPhoto={selectedPhoto}
                                onAssign={(sId, pId) => onAssignSlot(sheet.id, sId, pId)}
                                onUnassign={(sId) => onUnassignSlot(sheet.id, sId)}
                                onSetCropFocus={(sId, focus) => onSetSlotCrop(sheet.id, sId, focus)}
                                swapSourceSlotId={swapSourceSlotId}
                                onStartSwap={handleStartOrCompleteSwap}
                                onCancelSwap={() => setSwapSourceSlotId(null)}
                                disabled={disabled}
                            />
                        );
                    })}
                </div>
            )}
        </section>
    );
}


// The registry records slot identities, not PSD geometry. This overview must
// never invent layer IDs or imply that its arrangement reproduces the PSD.
export function designSlotOverview(sheet, template) {
    const assignments = sheet?.slots || [];
    const slots = template?.smartObjects?.filter(slot => slot?.layerId != null) || [];
    return (slots.length ? slots : assignments.map(slot => ({layerId: slot.slotId})))
        .map(slot => ({...slot, assignment: assignments.find(item => String(item.slotId) === String(slot.layerId))}));
}

export function filterDesignPhotos(photos, sheets, query = "", unused = false) {
    const placed = new Set((sheets || []).flatMap(sheet => (sheet.slots || []).map(slot => String(slot.photoId))));
    return photos.filter(photo => (!unused || !placed.has(String(photo.id))) &&
        String(photo.name || photo.id).toLowerCase().includes(query.trim().toLowerCase()));
}

export function canonicalPreviewRegions(regions, templateRegions) {
    if (!templateRegions?.length) return regions;
    const rendered = new Map(regions.map(region => [String(region.id), region]));
    const canonical = new Set(templateRegions.map(region => String(region.id)));
    return templateRegions.map(region => {
        const previous = rendered.get(String(region.id));
        if (!previous) return region;
        const frameChanged = ["x", "y", "width", "height"].some(key =>
            Math.abs(previous[key] - region[key]) > 0.0005);
        return frameChanged ? {...previous, ...region, coverSrc: region.coverSrc, frameChanged} : previous;
    }).concat(regions.filter(region => !canonical.has(String(region.id))));
}

// Match the fill/anchor math used by Photoshop without rendering on every gesture.
export function draftPhotoFrame(slot, photo, region, aspect, delta = {}) {
    const position = normalizePhotoPosition(slot?.position);
    const ratio = (Number(photo?.width || photo?.metadata?.width) / Number(photo?.height || photo?.metadata?.height)) / (region.width * aspect / region.height);
    if (!Number.isFinite(ratio) || ratio <= 0) return null;
    const fit = slot.fitMode === "fit";
    const minZoom = fit ? 1 : Math.min(ratio, 1 / ratio);
    const zoom = Math.max(minZoom, position.zoom);
    const width = (fit ? Math.min(1, ratio) : Math.max(1, ratio)) * zoom;
    const height = (fit ? Math.min(1, 1 / ratio) : Math.max(1, 1 / ratio)) * zoom;
    const focus = fit ? "center" : slot.cropFocus || "center";
    const anchorX = focus === "left" ? 0 : focus === "right" ? 1 - width : (1 - width) / 2;
    const anchorY = focus === "top" ? 0 : focus === "bottom" ? 1 - height : (1 - height) / 2;
    const x = width <= 1 ? (1 - width) / 2 : Math.max(1 - width, Math.min(0, anchorX + position.x + (delta.x || 0)));
    const y = height <= 1 ? (1 - height) / 2 : Math.max(1 - height, Math.min(0, anchorY + position.y + (delta.y || 0)));
    return {x, y, width, height, minZoom, position: {zoom, x: width > 1 ? x - anchorX : 0, y: height > 1 ? y - anchorY : 0}};
}

// Keep the photo point under the cursor fixed when zooming, including top-anchored brush slots.
export function zoomPhotoPosition(slot, photo, region, aspect, delta, point={x:.5,y:.5}) {
    const before = draftPhotoFrame(slot, photo, region, aspect);
    if (!before) return normalizePhotoPosition(slot.position);
    const previous = before.position;
    const step = delta * Math.min(1, previous.zoom);
    const candidate = normalizePhotoPosition({...previous, zoom: Math.max(before.minZoom, previous.zoom + step)});
    if (previous.zoom === candidate.zoom) return previous;
    const after = draftPhotoFrame({...slot, position: candidate}, photo, region, aspect);
    const scale = candidate.zoom / previous.zoom;
    return draftPhotoFrame({...slot, position: candidate}, photo, region, aspect, {
        x: point.x - (point.x - before.x) * scale - after.x,
        y: point.y - (point.y - before.y) * scale - after.y
    }).position;
}

export function editPreviewSlots(slots, id, change, target) {
    if (target != null && !slots.some(slot => String(slot.slotId) === String(id))) return slots;
    if (target != null && !slots.some(slot => String(slot.slotId) === String(target))) {
        return slots.map(slot => String(slot.slotId) === String(id) ? {...slot, slotId: target} : slot);
    }
    if (target != null) return slots.map(slot => String(slot.slotId) === String(id)
        ? {...slots.find(item => String(item.slotId) === String(target)), slotId: slot.slotId}
        : String(slot.slotId) === String(target) ? {...slots.find(item => String(item.slotId) === String(id)), slotId: slot.slotId} : slot);
    return slots.map(slot => String(slot.slotId) === String(id) ? {...slot, ...change} : slot);
}

// Same-slot drag pans; another occupied slot swaps. Wheel changes only the hovered photo.
export function bindPreviewSwap(root, {valid, onSwap, onPan, onLive = () => {}, onZoom = () => {}, mode = "auto", dragEnabled = true}, doc = document, host = window) {
    let start = null, dragging = false, suppressClick = false, disposed = false;
    let wheelFrame = null, wheelSlot = null, wheelDelta = 0, wheelPoint=null, wheelPointer=null;
    const requestFrame = typeof host.requestAnimationFrame === "function"
        ? callback => host.requestAnimationFrame(callback) : callback => setTimeout(callback, 0);
    const cancelFrame = typeof host.cancelAnimationFrame === "function"
        ? id => host.cancelAnimationFrame(id) : id => clearTimeout(id);
    const available = () => !disposed && valid();
    const nodes = () => Array.from(root.querySelectorAll("[data-preview-slot]"));
    const hit = event => {
        const all = nodes();
        const direct = event.target?.closest?.("[data-preview-slot]");
        if (direct && all.includes(direct) && direct.getAttribute("aria-disabled") !== "true") {
            const r = direct.getBoundingClientRect();
            if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return direct;
            if (event.clientX >= r.left && event.clientX < r.right && event.clientY >= r.top && event.clientY < r.bottom) return direct;
        }
        const matches = nodes().filter(node => {
            if (node.getAttribute("aria-disabled") === "true") return false;
            const r = node.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && event.clientX >= r.left && event.clientX < r.right &&
                event.clientY >= r.top && event.clientY < r.bottom;
        });
        // Border rounding can make adjacent UXP hit areas overlap by a pixel.
        // Prefer the smallest visible region instead of cancelling the gesture.
        return matches.sort((a, b) => {
            const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
            return ar.width * ar.height - br.width * br.height;
        })[0] || null;
    };
    const canPan = node => node?.getAttribute("data-pan-supported") !== "false";
    const clear = () => {
        nodes().forEach(node => node.removeAttribute("data-swap-state"));
        start = null; dragging = false; onLive(null);
    };
    const flushWheel = () => {
        wheelFrame = null;
        const id = wheelSlot, delta = wheelDelta;
        wheelSlot = null; wheelDelta = 0;
        if (id != null && delta && available()) onZoom(id, delta, wheelPoint);
    };
    const cancelWheel = () => {
        if (wheelFrame != null) cancelFrame(wheelFrame);
        wheelFrame = null; wheelSlot = null; wheelDelta = 0;
    };
    const down = event => {
        if (!dragEnabled) return;
        cancelWheel(); clear(); suppressClick = false;
        if ((event.button != null && event.button !== 0) || !available()) return;
        const node = hit(event);
        // Keep an ordinary click intact so the slot selects and Change photo
        // remains usable. Native behavior is suppressed only after a drag has
        // crossed the movement threshold in move().
        if (node) start = {node, x: event.clientX, y: event.clientY};
    };
    const move = event => {
        if(Number.isFinite(event.clientX)&&Number.isFinite(event.clientY))wheelPointer={clientX:event.clientX,clientY:event.clientY};
        if (!start) return;
        // UXP can report buttons=0 while the mouse is held. Mouseup, Escape
        // and window blur own cancellation, not this unreliable bitmask.
        if (!available()) { cancelWheel(); clear(); return; }
        if (!dragging && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
        dragging = true; suppressClick = true; event.preventDefault();
        const target = hit(event), r = start.node.getBoundingClientRect();
        nodes().forEach(node => node.removeAttribute("data-swap-state"));
        start.node.setAttribute("data-swap-state", "source");
        if (mode !== "move" && target && target !== start.node) target.setAttribute("data-swap-state", "target");
        onLive(target === start.node && mode !== "swap" && canPan(start.node) ? {id: start.node.getAttribute("data-preview-slot"),
            x: (event.clientX - start.x) / r.width, y: (event.clientY - start.y) / r.height} : null);
    };
    const up = event => {
        if (!start) return;
        const target = hit(event), source = start.node, r = source.getBoundingClientRect();
        const dx = (event.clientX - start.x) / r.width, dy = (event.clientY - start.y) / r.height;
        const commit = dragging && (event.button == null || event.button === 0) && target && available();
        if (commit) {
            if (target === source && mode !== "swap" && canPan(source)) onPan(source.getAttribute("data-preview-slot"), dx, dy);
            else if (target !== source && mode !== "move") onSwap(source.getAttribute("data-preview-slot"), target.getAttribute("data-preview-slot"));
        }
        clear();
    };
    const wheel = event => {
        if (event.target?.closest?.("[data-preview-text]")) return;
        const delta = Number.isFinite(event.deltaY) && event.deltaY !== 0 ? event.deltaY : -Number(event.wheelDeltaY || event.wheelDelta);
        if (start || !available() || !Number.isFinite(delta) || !delta) return;
        const location=Number.isFinite(event.clientX)&&Number.isFinite(event.clientY)?event:wheelPointer?{...wheelPointer,target:event.target}:event;
        const node = hit(location); if (!node) return;
        event.preventDefault(); event.stopPropagation();
        if (event.altKey) root.setAttribute?.("data-preview-zoom", delta < 0 ? "in" : "out");
        if (!canPan(node)) return;
        const id = node.getAttribute("data-preview-slot");
        if (wheelSlot != null && String(wheelSlot) !== String(id)) flushWheel();
        const rect=node.getBoundingClientRect();
        wheelPoint={x:Number.isFinite(location.clientX)?Math.max(0,Math.min(1,(location.clientX-rect.left)/rect.width)):.5,y:Number.isFinite(location.clientY)?Math.max(0,Math.min(1,(location.clientY-rect.top)/rect.height)):.5};
        wheelSlot = id;
        wheelDelta = Math.max(-.25, Math.min(.25,
            Math.round((wheelDelta + (delta < 0 ? .05 : -.05)) * 100) / 100));
        if (wheelFrame == null) wheelFrame = requestFrame(flushWheel);
    };
    const cancelInteraction = () => { cancelWheel(); clear(); root.removeAttribute?.("data-preview-zoom"); };
    const scroll = event => { if (root.contains?.(event.target)) cancelInteraction(); };
    const nativeDrag = event => { if (start) event.preventDefault(); };
    const key = event => {
        if (event.key === "Escape") cancelInteraction();
        if (event.key === "Alt") root.setAttribute?.("data-preview-zoom", "in");
    };
    const keyUp = event => { if (event.key === "Alt" || !event.altKey) root.removeAttribute?.("data-preview-zoom"); };
    const pointer = event => {
        if(Number.isFinite(event.clientX)&&Number.isFinite(event.clientY))wheelPointer={clientX:event.clientX,clientY:event.clientY};
        if (event.altKey) {
            if (!root.getAttribute?.("data-preview-zoom")) root.setAttribute?.("data-preview-zoom", "in");
        } else root.removeAttribute?.("data-preview-zoom");
    };
    const click = event => { if (suppressClick) { event.preventDefault(); event.stopPropagation(); } };
    const bindings = [[root, "mousedown", down], [doc, "mousemove", move], [doc, "mouseup", up],
        [root, "dragstart", nativeDrag], [doc, "keydown", key], [doc, "keyup", keyUp], [root, "mousemove", pointer], [doc, "scroll", scroll], [host, "blur", cancelInteraction], [host, "resize", cancelInteraction], [root, "click", click], [root, "wheel", wheel], [root, "mousewheel", wheel]];
    bindings.forEach(([node, type, fn]) => node.addEventListener(type, fn, {capture: true, passive: false}));
    return () => { disposed = true; cancelWheel(); clear(); bindings.forEach(([node, type, fn]) => node.removeEventListener(type, fn, true)); };
}

export function bindAssetDrop(root, {valid, onDrop}, doc = document) {
    let start = null, moved = false, suppress = false;
    const targets = () => {
        const canvas = root.querySelector(".design-canvas-scroll");
        return Array.from(root.querySelectorAll("[data-drop-slot]")).filter(node => !canvas?.contains || canvas.contains(node));
    };
    const hit = event => targets().filter(node => {
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && event.clientX >= r.left && event.clientX < r.right && event.clientY >= r.top && event.clientY < r.bottom;
    })[0];
    const clear = () => { targets().forEach(node => node.removeAttribute("data-asset-target")); start = null; moved = false; };
    const down = event => {
        clear(); suppress = false;
        const source = event.target?.closest?.("[data-asset-photo]");
        if (!valid() || !source || (event.button != null && event.button !== 0)) return;
        start = {id: source.getAttribute("data-asset-photo"), x: event.clientX, y: event.clientY};
    };
    const move = event => {
        if (!start) return;
        if (!valid()) { clear(); return; }
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
        moved = true; suppress = true; event.preventDefault();
        const target = hit(event);
        targets().forEach(node => node.removeAttribute("data-asset-target"));
        target?.setAttribute("data-asset-target", "true");
    };
    const up = event => {
        if (!start) return;
        const target = hit(event);
        if (moved && valid() && (event.button == null || event.button === 0)) {
            const canvas = root.querySelector(".design-canvas-scroll")?.getBoundingClientRect();
            const inside = canvas && event.clientX >= canvas.left && event.clientX < canvas.right && event.clientY >= canvas.top && event.clientY < canvas.bottom;
            if (target || inside) onDrop(start.id, target?.getAttribute("data-drop-slot") ?? null);
        }
        clear();
    };
    const click = event => { if (suppress) { event.preventDefault(); event.stopPropagation(); suppress = false; } };
    const key = event => { if (event.key === "Escape") clear(); };
    const bindings = [[root, "mousedown", down], [doc, "mousemove", move], [doc, "mouseup", up], [root, "click", click], [doc, "keydown", key]];
    bindings.forEach(([node, type, fn]) => node.addEventListener(type, fn, true));
    return () => { clear(); bindings.forEach(([node, type, fn]) => node.removeEventListener(type, fn, true)); };
}

export function spreadPreviewBackdrop(preview, sheetLayout, baseLayout, liveLayout = false, textPreview = null) {
    const layoutChanged = liveLayout || JSON.stringify(sheetLayout || []) !== JSON.stringify(baseLayout || []);
    if (layoutChanged) {
        // The flattened template still contains the old slot pixels. Until a
        // slot-free PSD preview is available, use the neutral canvas instead.
        return {layoutChanged, src: preview.layoutPreview?.src || null};
    }
    return {layoutChanged, src: textPreview?.src || preview.src};
}

const SLOT_PHOTO_STYLES = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([x, y]) => ({
    width: "100%", height: "100%", objectFit: "fill", pointerEvents: "none", transform: `scale(${x}, ${y})`
}));

function InteractiveSpreadPreview({preview, previewKey, layoutScope, view=FIT_VIEW,onView, sheet, base, photos, selectedSlotId, showOriginalSlots, disabled, onSwap, onSelect, onPan, onZoom, dragPreviewRef, readOnly = false, selectedTextId, onSelectText, onTextChange, directText = true, textTool, onAddText, onTextContext, editRequest, onEditText, onRestoreText, slotEditId, onEditSlot, onSlotFrame, onSlotFrames, slotSelection = [], onSlotSelection, slotDrawTool, onSlotTool, onHeldTool, slotSettings, onCreateSlot, onFinishSlot, onDeleteSlot, onSlotContext}) {
    const root = useRef(null), current = useRef(null), textState=useRef(null);
    useSheetViewport(root,slotEditId!=null&&!readOnly,view,onView,slotDrawTool,disabled,onHeldTool);
    const [live, setLive] = useState(null),[textLive,setTextLive]=useState(null),[slotLive,setSlotLive]=useState(null),[layoutCovers,setLayoutCovers]=useState({});
    const [fittedWidth, setFittedWidth] = useState(0);
    const liveSlotStyles = useRef(null);
    const cropGesture = useRef(null);
    const cropSource = useRef(null);
    useEffect(() => {
        if (!dragPreviewRef || readOnly) return;
        const restore = () => {
            const active = cropGesture.current;
            if (active?.node) {
                active.node.style.left = active.left;
                active.node.style.top = active.top;
            }
            cropGesture.current = null;
        };
        dragPreviewRef.current = gesture => {
            if (!gesture) {
                restore();
                setLive(null);
                return;
            }
            const {regions, slots, photos, aspect} = cropSource.current;
            const region = regions.find(item => String(item.id) === String(gesture.id));
            const slot = slots.find(item => String(item.slotId) === String(gesture.id));
            if (!region || !slot) return;
            let active = cropGesture.current;
            if (!active || active.id !== gesture.id) {
                restore();
                const hit = Array.from(root.current.querySelectorAll("[data-preview-slot]")).find(node =>
                    node.getAttribute("data-preview-slot") === String(gesture.id));
                const node = hit?.querySelector(".design-draft-photo");
                active = {id: gesture.id, node, left: node?.style.left, top: node?.style.top};
                cropGesture.current = active;
            }
            if (!active.node) {
                setLive(gesture);
                return;
            }
            const frame = draftPhotoFrame(slot, photos.get(String(slot.photoId)), region, aspect, gesture);
            if (!frame) return;
            active.node.style.left = frame.x * 100 + "%";
            active.node.style.top = frame.y * 100 + "%";
        };
        return () => {
            restore();
            dragPreviewRef.current = null;
        };
    }, [dragPreviewRef, readOnly, sheet.id]);
    useEffect(() => {
        if (readOnly || !root.current) return;
        const element = root.current;
        // Measure the fixed viewport, never the image: fitting must not resize its own parent.
        let previous = "";
        const fit = () => {
            const box = element.parentElement.getBoundingClientRect();
            const aspect = Number(preview.aspect) || 1;
            const width = Math.max(0, Math.floor(Math.min(box.width, box.height * aspect)));
            const height = Math.max(0, Math.floor(width / aspect));
            const size = width + ":" + height;
            if (size === previous) return;
            previous = size;
            setFittedWidth(width);
            element.style.width = width * view.zoom + "px";
            element.style.left = (box.width - width * view.zoom) / 2 + view.x + "px";
            element.style.top = (box.height - height * view.zoom) / 2 + view.y + "px";
            element.style.height = height * view.zoom + "px";
        };
        fit();
        window.addEventListener("resize", fit);
        // UXP panel/sidebar resizing does not always dispatch a window resize event.
        const timer = setInterval(fit, 150);
        return () => { clearInterval(timer); window.removeEventListener("resize", fit); };
    }, [readOnly, preview.aspect, view.zoom, view.x, view.y]);
    current.current = {disabled:disabled || textTool || slotEditId != null, previewKey, onSwap, onPan, onZoom};
    useEffect(() => {
        if (!root.current || disabled || readOnly) return;
        let active = true;
        const cleanup = bindPreviewSwap(root.current, {
            dragEnabled: false,
            valid: () => active && !current.current.disabled && current.current.previewKey === previewKey,
            onLive: setLive, onZoom: (id, delta, point) => current.current.onZoom(id, delta, point),
            onPan: (id, x, y) => current.current.onPan(id, x, y),
            onSwap: (a, b) => current.current.onSwap(sheet.id, a, b)
        });
        return () => { active = false; cleanup(); };
    }, [previewKey, disabled, sheet.id, readOnly]);
    const textPreview = directText ? preview.textPreview : null;
    const textLayers=directText ? previewTextLayers(preview,sheet.typographyAssignments || []) : [];
    textState.current={disabled:disabled||readOnly||slotEditId!=null,scope:sheet.id,regions:layoutRegions(preview.regions||[],sheet.slotLayout||[]),layers:textLayers,assignments:sheet.typographyAssignments||[],textTool,
        select:onSelectText,edit:onEditText,add:onAddText,change:onTextChange,context:onTextContext,live:setTextLive};
    useEffect(()=>{if(!readOnly&&root.current)return bindPreviewTextInteractions(root.current,()=>textState.current);},[readOnly]);
    const Hit = readOnly ? "div" : SidebarButton;
    const committedRegions = React.useMemo(() => layoutRegions(preview.regions || [], sheet.slotLayout || []),
        [preview.regions, sheet.slotLayout]);
    const committedById = React.useMemo(() => new Map(committedRegions.map(region => [String(region.id), region])),
        [committedRegions]);
    const regions = slotLive
        ? layoutRegions(preview.regions || [], slotLive.reduce((layout, frame) => setSlotFrame(layout, frame), sheet.slotLayout || []))
        : committedRegions;
    const backdrop = spreadPreviewBackdrop(preview, sheet.slotLayout,
        preview.template ? [] : base.slotLayout, !!slotLive, textPreview);
    const {layoutChanged} = backdrop;
    const composeLayout = layoutChanged && backdrop.src;
    const plate = preview.layoutPreview;
    useEffect(() => {
        if (!composeLayout || !plate) return;
        let active = true;
        const masked = committedRegions.filter(region => plate.masks?.[region.id] ||
            (region.added && ["ellipse", "freehand"].includes(region.shape)));
        Promise.all(masked.map(async region => [region.id, await layoutMaskCover(plate, region, () => {
            if (!active) throw new Error("Superseded slot preview");
        })])).then(values => {
            if (active) setLayoutCovers({plate, regions: committedRegions, values: Object.fromEntries(values)});
        }).catch(() => {});
        return () => { active = false; };
    }, [composeLayout, plate, committedRegions]);
    const stack=layerState(previewLayers(preview,null,regions),sheet.slotLayout);
    const previewPhotos = React.useMemo(() => new Map(photos.map(photo => [String(photo.id), photo])), [photos]);
    cropSource.current = {regions, slots: sheet.slots || [], photos: previewPhotos, aspect: preview.aspect};
    const stacked=!!composeLayout&&!!preview.layoutPreview?.layers?.length;
    const layerById=new Map(stack.map((l,i)=>[String(l.id),{...l,z:stack.length-i}]));
    const updateSlotPreview = frames => {
        if (!frames) {
            liveSlotStyles.current?.saved.forEach(({node, style}) => node.setAttribute("style", style));
            liveSlotStyles.current = null;
            setSlotLive(null);
            return;
        }
        const simple = !slotLive && plate?.src && backdrop.src === plate.src &&
            (stacked || !plate.layers?.length) && frames.every(frame =>
                !plate.masks?.[frame.id] && (!frame.shape || frame.shape === "rectangle"));
        if (!simple) {
            setSlotLive(frames);
            return;
        }
        if (!liveSlotStyles.current) {
            const hits = new Map(Array.from(root.current.querySelectorAll("[data-preview-slot]"), node =>
                [node.getAttribute("data-preview-slot"), node]));
            const entries = new Map(frames.map(frame => {
                const hit = hits.get(String(frame.id));
                const image = hit?.querySelector(".design-draft-photo");
                const slot = (sheet.slots || []).find(item => String(item.slotId) === String(frame.id));
                return [String(frame.id), {hit, image, slot}];
            }));
            const saved = Array.from(entries.values()).flatMap(({hit, image}) =>
                [hit, image].filter(Boolean).map(node => ({node, style: node.getAttribute("style")})));
            liveSlotStyles.current = {entries, saved};
        }
        for (const frame of frames) {
            const {hit, image, slot} = liveSlotStyles.current.entries.get(String(frame.id));
            if (hit) Object.assign(hit.style, {
                left: frame.x * 100 + "%", top: frame.y * 100 + "%",
                width: frame.width * 100 + "%", height: frame.height * 100 + "%"
            });
            if (!image || !slot) continue;
            const photoFrame = draftPhotoFrame(slot, previewPhotos.get(String(slot.photoId)), frame, preview.aspect);
            if (photoFrame) Object.assign(image.style, {
                left: photoFrame.x * 100 + "%", top: photoFrame.y * 100 + "%",
                width: photoFrame.width * 100 + "%", height: photoFrame.height * 100 + "%"
            });
        }
    };
    const editAtEvent=e=>{
        if(readOnly||disabled||e.target?.closest?.('[data-preview-text],[data-slot-editor],[data-text-create]'))return;
        const b=root.current?.getBoundingClientRect();if(!b?.width||!b?.height)return;
        const x=(e.clientX-b.left)/b.width,y=(e.clientY-b.top)/b.height;
        const r=[...regions].sort((a,b)=>a.width*a.height-b.width*b.height).find(r=>x>=r.x&&x<=r.x+r.width&&y>=r.y&&y<=r.y+r.height);
        if(r){e.preventDefault();onEditSlot?.(r.id,e.shiftKey);}
    };
    return <div className={"design-preview-image" + (readOnly ? " design-preview-mini" : "")} ref={root}
        style={!readOnly ? {position:"absolute", backgroundColor:"#efeeeb"} :
            !backdrop.src ? {aspectRatio: String(preview.aspect), width:"100%", backgroundColor:"#efeeeb"} : undefined}
        onContextMenu={e=>{if(readOnly||disabled||slotEditId!=null)return;const b=root.current.getBoundingClientRect(),x=(e.clientX-b.left)/b.width,y=(e.clientY-b.top)/b.height;const r=stack.map(l=>regions.find(r=>String(r.id)===l.id)).find(r=>r&&!r.hidden&&x>=r.x&&x<=r.x+r.width&&y>=r.y&&y<=r.y+r.height);if(r)onSlotContext?.(r.id,e);}} onDoubleClick={editAtEvent} onClick={e=>{if(e.detail===2)editAtEvent(e);}}>
        {backdrop.src && <img style={stacked?{visibility:"hidden"}:undefined}
            src={backdrop.src} alt="Rendered spread preview" draggable={false}/>}
        {stacked&&stack.filter(l=>l.src&&!l.hidden&&!l.ancestorHidden).map(l=><img key={"art-"+l.id} className="design-layer-art" draggable={false} src={l.src} alt="" style={{left:l.x*100+"%",top:l.y*100+"%",width:l.width*100+"%",height:l.height*100+"%",zIndex:layerById.get(l.id).z}}/>)}
        {regions.map(region => {
            const layer=layerById.get(String(region.id));
            if(region.hidden||layer?.hidden||layer?.ancestorHidden)return null;
            const slot = (sheet.slots || []).find(item => String(item.slotId) === String(region.id));
            const photo = previewPhotos.get(String(slot?.photoId));

            const initial = (preview.template ? [] : base.slots || []).find(item => String(item.slotId) === String(region.id));
            const gesture = live;
            const moving = String(gesture?.id) === String(region.id);
            const frame = region.supported === false ? null : draftPhotoFrame(slot, photo, region, preview.aspect, moving ? gesture : {});
            const committedRegion = committedById.get(String(region.id)) || region;
            const pixelRatio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
            const screenEdge = fittedWidth * view.zoom * pixelRatio *
                Math.max(committedRegion.width, committedRegion.height / preview.aspect);
            const photoProfile = !readOnly && screenEdge * (slot?.position?.zoom || 1) > 512 ? "preview" : "thumbnail";
            const changed = !!preview.lightweight || layoutChanged || moving || region.frameChanged || JSON.stringify(slot) !== JSON.stringify(initial);
            const templateFrame = preview.templateRegions?.find(item => String(item.id) === String(region.id));
            const restoredFrame = templateFrame && ["x", "y", "width", "height"].every(key =>
                Math.abs(templateFrame[key] - region[key]) < 0.0005) && (base.slotLayout || []).some(item =>
                String(item.id) === String(region.id) && ["x", "y", "width", "height"].some(key =>
                    Math.abs(item[key] - region[key]) > 0.0005));
            const cachedCover = layoutCovers.plate === plate && layoutCovers.regions === committedRegions &&
                !slotLive?.some(frame => String(frame.id) === String(region.id)) ? layoutCovers.values[region.id] : null;
            const coverSrc = restoredFrame ? templateFrame.coverSrc : layoutChanged ? (composeLayout ? cachedCover : null) :
                textPreview && !region.frameChanged ? textPreview.covers?.[region.id] : region.coverSrc;
            return <Hit key={region.id} className="design-preview-hit" data-preview-slot={region.id}
                data-drop-slot={region.id} data-pan-supported={photo && frame ? "true" : "false"}
                aria-pressed={String(selectedSlotId) === String(region.id)}
                disabled={disabled} aria-label={"Select photo slot " + region.id}
                onClick={event => onSelect(region.id, event)}
                onDoubleClick={event=>{event.preventDefault();event.stopPropagation();if(!readOnly&&!disabled)onEditSlot?.(region.id,event.shiftKey);}}
                style={{zIndex:stacked?layer?.z:undefined,left: region.x * 100 + "%", top: region.y * 100 + "%",
                    width: region.width * 100 + "%", height: region.height * 100 + "%"}}>
                {!photo && changed && (!preview.lightweight || !preview.src || layoutChanged) && <div className="design-draft-empty"/>}
                {photo && frame && changed && !preview.lightweight &&
                    (frame.width < 1 - 1e-9 || frame.height < 1 - 1e-9) && <div className="design-draft-fit-matte"/>}
                {photo && frame && changed && <div className="design-draft-photo" style={{left: frame.x * 100 + "%", top: frame.y * 100 + "%",
                    width: frame.width * 100 + "%", height: frame.height * 100 + "%"}}>
                    <PhotoImage key={photo.id} photo={photo} profile={photoProfile} initialProfile="thumbnail"
                        requestDelay={photoProfile === "preview" ? 180 : 0} role="design-draft"
                        style={SLOT_PHOTO_STYLES[Number(!!region.flipX) + 2 * Number(!!region.flipY)]}/>
                </div>}
                {coverSrc && <img src={coverSrc} className="design-draft-shape-cover" draggable={false}
                    style={{visibility: changed ? "visible" : "hidden"}} alt=""/>}
            </Hit>;
        })}
        {showOriginalSlots && preview.templateRegions?.map(region => <div key={region.id} className="design-original-slot"
            style={{left: region.x * 100 + "%", top: region.y * 100 + "%",
                width: region.width * 100 + "%", height: region.height * 100 + "%"}} />)}
        {slotEditId!=="unsupported" && !readOnly && slotSettings && <SlotEditingSurface navigationOnly={slotEditId==null}
            scope={layoutScope || sheet.id} regions={regions.map(r=>({...r,hidden:r.hidden||layerById.get(String(r.id))?.hidden||layerById.get(String(r.id))?.ancestorHidden,locked:r.locked||layerById.get(String(r.id))?.locked||layerById.get(String(r.id))?.ancestorLocked}))} selectedIds={slotSelection} onTool={onSlotTool} onSelection={onSlotSelection}
            onFrames={onSlotFrames} onLive={updateSlotPreview} onCreate={onCreateSlot} onDone={onFinishSlot} onDelete={onDeleteSlot}
            onContext={onSlotContext} view={view} onView={slotEditId!=null?onView:undefined} tool={slotDrawTool} settings={slotSettings} width={preview.width} height={preview.height} resolution={preview.resolution} onSettings={slotSettings.change}
            ready={!!preview.layoutPreview} disabled={disabled}/> }
        {textTool && !readOnly && <div data-text-create="true" className="design-text-create" role="button" aria-label="Click to add text"
            onClick={e=>{e.stopPropagation();if(disabled)return;const b=root.current.getBoundingClientRect();onAddText?.({x:(e.clientX-b.left)/b.width,y:(e.clientY-b.top)/b.height});}}/>}
        {(!stacked?textLayers:[]).map(layer => <PreviewTextLayer key={layer.layerId} layer={layer} metadata={textMetadata(preview)}
            assignments={sheet.typographyAssignments || []} selected={String(selectedTextId)===String(layer.layerId)}
            disabled={disabled} readOnly={readOnly} onSelect={onSelectText} onChange={onTextChange} onRestore={onRestoreText}
            textTool={textTool} onContext={onTextContext} editRequest={editRequest} managed livePosition={String(textLive?.id)===String(layer.layerId)?textLive:null}/>)}
    </div>;
}

const EMPTY_STORYBOARD_BASE = {slots: [], slotLayout: [], typographyAssignments: []};
const StoryboardPhotoPreview = React.memo(function StoryboardPhotoPreview({sheet, draft, image, base, photos}) {
    const editedSheet = draft ? {...sheet, slots: draft.slots, slotLayout: draft.slotLayout || sheet.slotLayout,
        typographyAssignments: draft.typographyAssignments || sheet.typographyAssignments} : sheet;
    return <InteractiveSpreadPreview readOnly preview={image} sheet={editedSheet} base={base} photos={photos}/>;
}, (a, b) => a.sheet === b.sheet && a.draft === b.draft && a.image === b.image && a.photos === b.photos &&
    JSON.stringify(a.base) === JSON.stringify(b.base));

const DESIGN_PHOTO_VIEW_KEY = "albumai.design.photoView";

const DESIGN_TEMPLATE_VIEW_KEY = "albumai.design.templateView";

function readDesignPhotoView(key = DESIGN_PHOTO_VIEW_KEY) {
    try {
        const saved = JSON.parse(localStorage.getItem(key));
        return {mode: ["details", "list"].includes(saved?.mode) ? saved.mode : "icons",
            size: Number.isFinite(saved?.size) ? Math.max(124, Math.min(172, saved.size)) : 132};
    } catch (_) {
        return {mode: "icons", size: 132};
    }
}

function useDesignThumbnailView(key) {
    const [view, setView] = useState(() => readDesignPhotoView(key));
    const update = useThumbnailZoomMotion(
        {viewMode: view.mode, thumbnailSize: view.size},
        next => setView({mode: next.viewMode, size: next.thumbnailSize}),
        next => {
            try {
                localStorage.setItem(key, JSON.stringify({mode: next.viewMode, size: next.thumbnailSize}));
            } catch (_) { /* View controls still work without local storage. */ }
        },
        key
    );
    return [view, update];
}

export function DesignWorkspace({
    drafts = {}, onDraftChange, onDraftBatchChange,
    projectId, onPreviewTemplate, onCancelPreview, previewPreparation,
    sheets = [], sheet, template, templates = [], photos = [], allPhotos = photos, photoDecisions, acceptsPhoto,
    eventByPhotoKey, sectionByPhotoId, reservedPhotoIds, selectedPhotoId, onSelectPhoto, templateId, onSelectTemplate, onSetSpecialTemplate, onReplaceTemplate, templateTools, onRefreshTemplates, importantPhotoIds,
    typographyTargetRef, onSelectSheet, onAddSheet, onMoveSheet, onSwapSpreadPositions, onDuplicateSheet,
    onRemoveSheet, onRemoveAllSheets, onRenameSheet, onArrange, onAssignSlot,
    onUnassignSlot, onSwapSlots, onPreviewSwap, onSetSlotCrop, onRenderSheet,
    disabled = false, renderBusy = false, error,
    ImageComponent = PhotoImage
}) {
    const workspaceRoot = useRef(null), dropHandler = useRef(null);
    const dragState = useRef(null);
    const [removeId, setRemoveId] = useState(null);
    const [removeAll, setRemoveAll] = useState(false);
    const dragPreviewRef = useRef(null);
    const [slotEditId,setSlotEditId]=useState(null),[slotDeleteId,setSlotDeleteId]=useState(null);
    const [slotSelection,setSlotSelection]=useState([]),[slotDrawTool,setSlotDrawTool]=useState('select'),[slotToolMenu,setSlotToolMenu]=useState(null);
    const [view,setView]=useState({...FIT_VIEW});
    const [slotHeldTool,setSlotHeldTool]=useState(null);
    const [layerSelection,setLayerSelection]=useState(null);
    const [slotContext,setSlotContext]=useState(null);
    useEffect(()=>{if(!slotContext)return;const close=e=>{if(e.type==="keydown"?e.key==="Escape":!e.target?.closest?.(".design-slot-context"))setSlotContext(null);};document.addEventListener("mousedown",close,true);document.addEventListener("keydown",close,true);return()=>{document.removeEventListener("mousedown",close,true);document.removeEventListener("keydown",close,true);};},[slotContext]);
    const [slotSettings,setSlotSettings]=useState({unit:"px",rulers:true,snap:true,page:true,edges:true,centres:false,guides:true,showGuides:true,lockGuides:false});
    useEffect(()=>{
        if(!slotToolMenu)return;
        const close=e=>{if(!e.target?.closest?.('.design-slot-tool-menu')&&!e.target?.closest?.('[aria-label="Rulers and snapping (Cmd/Ctrl+R)"]'))setSlotToolMenu(null);};
        document.addEventListener('mousedown',close,true);return()=>document.removeEventListener('mousedown',close,true);
    },[slotToolMenu]);
    useEffect(() => bindSpreadDrag(workspaceRoot.current, () => dragState.current), []);
    const effectiveSlots = id => drafts[id]?.slots || sheets.find(item => item.id === id)?.slots || [];
    dragState.current = {
        disabled: disabled || renderBusy || !!removeId || removeAll || slotEditId != null, photoTool: "move", sheetId: sheet?.id,
        canTransfer: (id, slot) => effectiveSlots(id).some(item => String(item.slotId) === String(slot)),
        select: id => {const target = sheets.find(item => item.id === id); if (target) onSelectSheet(target);},
        reorder: (id, target) => {if (id !== target) onMoveSheet(id, sheets.findIndex(item => item.id === target));},
        transfer: (from, fromSlot, to, toSlot) => {
            const source = sheets.find(item => item.id === from), target = sheets.find(item => item.id === to);
            if (!source || !target || !onDraftBatchChange) return;
            if (specialAlbumPage(from) || specialAlbumPage(to)) return;
            const changes = transferSpreadPhoto(effectiveSlots(from), effectiveSlots(to), fromSlot, toSlot);
            if (!changes) return;
            const moving = effectiveSlots(from).find(item => String(item.slotId) === String(fromSlot));
            const other = effectiveSlots(to).find(item => String(item.slotId) === String(toSlot));
            if ((moving && acceptsPhoto?.(target.templateId, moving.photoId) === false) ||
                (other && acceptsPhoto?.(source.templateId, other.photoId) === false)) return;
            const next = {};
            for (const [item, slots] of [[source, changes.source], [target, changes.target]]) {
                const old = drafts[item.id];
                if (old && JSON.stringify(old.base) !== JSON.stringify(item)) return;
                const t = templates.find(t => t.id === item.templateId);
                const resolved = PsdPreviews.resolve(projectId, item, t, allPhotos);
                const preview = old?.preview || resolved.image;
                next[item.id] = {base: old?.base || item, slots, preview, previewBase: old?.previewBase || resolved.imageBase, slotLayout:old?.slotLayout || item.slotLayout || [], typographyAssignments: old?.typographyAssignments || item.typographyAssignments || []};
            }
            onDraftBatchChange(next);
        }
    };
    useEffect(() => bindAssetDrop(workspaceRoot.current, {valid: () => !!dropHandler.current, onDrop: (photo, slot) => dropHandler.current?.(photo, slot)}), []);
    const [photoView, changePhotoView] = useDesignThumbnailView(DESIGN_PHOTO_VIEW_KEY);
    const [templateView, changeTemplateView] = useDesignThumbnailView(DESIGN_TEMPLATE_VIEW_KEY);
    const templateIconMode = templateView.mode === "icons";
    const templateThumbWidth = Math.round(58 + (templateView.size - 124) * 3);
    const photoListMode = photoView.mode !== "icons";
    const detailedPhotoList = photoView.mode === "details";
    const decisionForPhoto = React.useMemo(() => detailedPhotoList ? createPhotoDecisionLookup(photoDecisions) : null,
        [detailedPhotoList, photoDecisions]);
    const thumbnailWidth = Math.round(44 + (photoView.size - 124) * 2);
    const [showSlots, setShowSlots] = useState(false);
    const [showOriginalSlots, setShowOriginalSlots] = useState(false);
    const [storyboardDrafts, setStoryboardDrafts] = useState(drafts);
    useEffect(() => {
        const timer = setTimeout(() => setStoryboardDrafts(drafts), 220);
        return () => clearTimeout(timer);
    }, [drafts]);
    const [query, setQuery] = useState("");
    const [unused, setUnused] = useState(false);
    const [selectedSlotId, setSelectedSlotId] = useState(null);
    const [selectedTextId, setSelectedTextId] = useState(null);
    const [classicText, setClassicText] = useState(false);
    const [textTool,setTextTool]=useState(false),[textFonts,setTextFonts]=useState([]);
    const [textDefaults,setTextDefaults]=useState({}),[textMenu,setTextMenu]=useState(null);
    const [textClipboard,setTextClipboard]=useState(null),[textEditRequest,setTextEditRequest]=useState(0);
    const textActions=useRef(null);
    useEffect(()=>{
        const node=workspaceRoot.current;
        const key=e=>{
            if(!e.target?.closest?.("[data-sheet-keys]")&&e.target?.closest?.("input,textarea,select,[contenteditable]"))return;
            if(e.key==="Escape"){setSlotToolMenu(null);setSlotSelection([]);setLayerSelection(null);setTextTool(false);setTextMenu(null);return;}
            if(e.key?.toLowerCase()==="t"&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();textActions.current?.activate();}
        };
        node?.addEventListener("keydown",key);return()=>node?.removeEventListener("keydown",key);
    },[]);

    const [activePane,setActivePane]=useState("spread");
    const sheetSection = specialAlbumPage(sheet?.id)?.pick || designTemplateSection(template);
    const assignedSection = sectionByPhotoId?.get(String((drafts[sheet?.id]?.slots || sheet?.slots)?.[0]?.photoId));
    const preferredSection = specialAlbumPage(sheet?.id)?.pick || assignedSection || sheetSection;
    const [photoSection, setPhotoSection] = useState(preferredSection);
    const [templateGroup, setTemplateGroup] = useState(preferredSection);
    useEffect(() => {
        if (assignedSection || specialAlbumPage(sheet?.id)) setPhotoSection(preferredSection);
        setTemplateGroup(assignedSection || sheetSection);
        setPage(0);
    }, [sheet?.id, sheetSection, preferredSection, assignedSection]);
    const [photoSectionCollapsed, setPhotoSectionCollapsed] = useState(false);
    useEffect(() => { setPhotoSectionCollapsed(false); }, [sheet?.id, sheetSection]);
    const switchPhotoSection = pick => {
        if (pick === photoSection) {
            if (photoSectionCollapsed) setTemplateGroup(pick);
            setPhotoSectionCollapsed(value => !value);
            return;
        }
        setPhotoSectionCollapsed(false);
        setPhotoSection(pick);
        setTemplateGroup(pick);
        setPage(0);
        setRightOpen(true);
        setInspector("templates");
        setShowTemplateTools(false);
        onSelectTemplate("");
        onSelectPhoto("");
    };
    const [showTemplateTools, setShowTemplateTools] = useState(false);
    const activePaneRef=useRef("spread");
    useEffect(()=>bindDesignFocus(workspaceRoot.current,pane=>{activePaneRef.current=pane;setActivePane(pane);}),[]);
    const navigationState=useRef(null);
    navigationState.current={sheets,selectedId:sheet?.id,editing:slotEditId!=null||textTool||!!textEditRequest,disabled:disabled||renderBusy||!!removeId||removeAll||!!slotDeleteId,
        select:value=>{setTextTool(false);setShowSlots(false);onSelectSheet(value);}};
    useEffect(()=>bindSpreadNavigation(workspaceRoot.current,()=>({...navigationState.current,activePane:activePaneRef.current})),[]);

    const [name, setName] = useState(sheet?.label || sheet?.id || "");
    const [inspector, setInspector] = useState("templates");
    useEffect(()=>{if(textTool||inspector==="text")setTextFonts(installedTextFonts());},[textTool,inspector]);
    const [leftOpen, setLeftOpen] = useState(true);
    const [rightOpen, setRightOpen] = useState(true);
    const [page, setPage] = useState(0);
    useEffect(() => {
        setView({...FIT_VIEW});setLayerSelection(null);setSlotEditId(null);setSlotDeleteId(null);setSlotSelection([]);setSlotDrawTool("select");setSlotToolMenu(null);
        setSelectedSlotId(null); setSelectedTextId(null); setTextTool(false); setShowSlots(false); setShowOriginalSlots(false); setTextMenu(null); setTextEditRequest(null); setInspector("templates");
        setName(sheet?.label || sheet?.id || "");
    }, [sheet?.id, sheet?.label, sheet?.templateId]);
    useEffect(() => { setPage(0); }, [query, unused, photos.map(photo => photo.id).join("\n")]);
    const resolvedPreview = PsdPreviews.resolve(projectId, sheet, template, allPhotos);
    const previewKey = resolvedPreview.key;
    const draft = drafts[sheet?.id];
    const stale = draft && ["templateId", "slots", "slotLayout", "typographyAssignments"].some(
        field => JSON.stringify(draft.base?.[field]) !== JSON.stringify(sheet?.[field])
    );
    const templatePreview = PsdPreviews.get(PsdPreviews.key(projectId, null, template));
    // An empty spread uses the template pixels and the same interactive slot geometry.
    // Retain that base in its draft when the first photo is dropped.
    const savedPreview = (!sheet?.slots?.length && !sheet?.slotLayout?.length && templatePreview?.status === "ready" ? templatePreview : resolvedPreview.image || resolvedPreview.exact);
    const preferredPreview = draft?.preview || savedPreview;
    const selectedPreview = !preferredPreview?.textPreview && templatePreview?.textPreview ? templatePreview : preferredPreview;
    const preview = React.useMemo(() => {
        if (!selectedPreview) return selectedPreview;
        const width = templatePreview?.width || template?.width;
        const height = templatePreview?.height || template?.height;
        const originalRegions = templatePreview?.regions?.length ? templatePreview.regions :
            previewSlotRegions(template?.smartObjects?.map(slot => ({
                slotLayerId: slot.layerId, slotBounds: slot.bounds
            })), {left: 0, top: 0, right: width, bottom: height});
        return {
            ...selectedPreview,
            regions: canonicalPreviewRegions(selectedPreview.regions || [], originalRegions),
            templateRegions: originalRegions,
            ...((!selectedPreview.layoutPreview?.layers && templatePreview?.layoutPreview)
                ? {layoutPreview: templatePreview.layoutPreview} : {}),
            ...(!selectedPreview.width && templatePreview?.width
                ? {width, height, resolution: templatePreview.resolution} : {})
        };
    }, [selectedPreview, templatePreview, template]);
    const previewBase = preview?.template
        ? { slots: [], typographyAssignments: [], slotLayout: [] }
        : draft?.previewBase || resolvedPreview.imageBase;
    const textMetricsReady = !!(preview?.textPreview?.width || preview?.width);
    const editedSheet = draft ? {...sheet, slots: draft.slots, slotLayout:draft.slotLayout || sheet.slotLayout || [], typographyAssignments: draft.typographyAssignments || sheet.typographyAssignments || []} : sheet;
    const editingSlotLayout = slotEditId != null && slotEditId !== "unsupported";
    const needsCleanBackdrop = preview?.status === "ready" && !preview.layoutPreview?.src &&
        (editingSlotLayout || spreadPreviewBackdrop(preview, editedSheet?.slotLayout, previewBase?.slotLayout).layoutChanged);
    const preparedBackdrops = useRef(new Set());
    useEffect(() => {
        if (!needsCleanBackdrop || !template?.id || !onPreviewTemplate || renderBusy || disabled) return;
        const key = PsdPreviews.key(projectId, null, template);
        if (preparedBackdrops.current.has(key)) return;
        const timer = setTimeout(() => {
            preparedBackdrops.current.add(key);
            onPreviewTemplate(template.id);
        }, 150);
        return () => clearTimeout(timer);
    }, [needsCleanBackdrop, template, projectId, onPreviewTemplate, renderBusy, disabled]);
    const textScope = projectId + ":" + sheet?.id;
    const activeTextScope = useRef(textScope); activeTextScope.current = textScope;
    const workingSlots = useRef(editedSheet?.slots || []);
    useEffect(() => { workingSlots.current = editedSheet?.slots || []; }, [sheet?.id, sheet?.slots, draft?.slots]);
    const workingText = useRef(editedSheet?.typographyAssignments || []);
    useEffect(() => { workingText.current = editedSheet?.typographyAssignments || []; }, [sheet?.id, sheet?.typographyAssignments, draft?.typographyAssignments]);
    // Restored registries may omit smartObjects until validation. Captured PSD
    // regions carry the real layer IDs and remain valid drop targets.
    const slotTemplate = template?.smartObjects?.length ? template : {
        ...template, smartObjects: (preview?.regions || []).map(region => ({layerId: region.id}))
    };
    const effectiveRegions=layoutRegions(preview?.regions || [],editedSheet?.slotLayout || []);
    useEffect(()=>{if(slotEditId!=null && slotEditId!=="prepare" && slotEditId!=="unsupported" && slotEditId!=="layout" && !effectiveRegions.some(r=>String(r.id)===String(slotEditId)))setSlotEditId('layout');},[slotEditId,JSON.stringify(effectiveRegions.map(r=>r.id))]);
    const slots = designSlotOverview(editedSheet, editedSheet?.slotLayout?.length ? {...slotTemplate,smartObjects:effectiveRegions.map(r=>({layerId:r.id,layerName:r.added?"New slot":`Slot ${r.id}`}))} : slotTemplate);
    const groupCells = React.useMemo(() => designTemplateSection(template) === "group" && sheet && preview?.aspect
        ? groupSlotCells(sheet.slotLayout || [], sheet.slots || [], new Map(allPhotos.map(photo => [String(photo.id), photo])),
            preview.aspect, 1) : {}, [template, sheet, allPhotos, preview?.aspect]);
    const workingLayout=useRef(editedSheet?.slotLayout || []);
    useEffect(()=>{workingLayout.current=editedSheet?.slotLayout || [];},[sheet?.id,sheet?.slotLayout,draft?.slotLayout]);
    const stage = (nextSlots, nextText = workingText.current, nextLayout=workingLayout.current) => {
        if (disabled || stale || !onDraftChange || !sheet) return false;
        const base = draft?.base || sheet;
        workingLayout.current=nextLayout;
        workingSlots.current = nextSlots;
        workingText.current = nextText;
        onDraftChange(sheet.id, JSON.stringify(base.slots || []) === JSON.stringify(nextSlots || []) && JSON.stringify(base.typographyAssignments || []) === JSON.stringify(nextText) && JSON.stringify(base.slotLayout || [])===JSON.stringify(nextLayout) ? null : {
            base, preview: selectedPreview?.status === "ready" ? selectedPreview : null, previewBase, slots: nextSlots, typographyAssignments: nextText, slotLayout:nextLayout
        });
        return true;
    };
    const unsupportedLayout=preview?.regions?.some(r=>r.supported===false);
    const finishSlots=()=>{setSlotEditId(null);setSlotSelection([]);setSlotDrawTool('select');setSlotToolMenu(null);setView({...FIT_VIEW});setInspector('spread');};
    const editSlot=(id,extend=false)=>{if(disabled||stale)return;if(unsupportedLayout){setSlotEditId("unsupported");return;}setClassicText(false);setTextTool(false);setSelectedTextId(null);setSelectedSlotId(id);setSlotEditId(id);setSlotDrawTool('select');setRightOpen(true);setInspector('spread');setLayerSelection(String(id));
        setSlotSelection(extend?[...new Set([...slotSelection,String(id)])]:[String(id)]);};
    const selectSlots=ids=>{setSlotSelection(ids);setLayerSelection(ids[0]||null);setSlotEditId(ids[0]||'layout');};
    const beginDraw=shape=>{if(unsupportedLayout){setSlotEditId('unsupported');return;}setClassicText(false);setTextTool(false);setSelectedTextId(null);setShowSlots(false);setSlotSelection([]);setSlotEditId('layout');setRightOpen(true);setInspector('spread');setSlotDrawTool(shape);setSlotToolMenu(null);};
    const addSlot=()=>beginDraw('select');
    const createSlot=frame=>{if(!preview?.layoutPreview)return;const id="slot-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,6);
        if(stage(workingSlots.current,workingText.current,setSlotFrame(workingLayout.current,{...frame,id,added:true})))editSlot(id);};
    const deleteSlot=()=>{const ids=(Array.isArray(slotDeleteId)?slotDeleteId:[slotDeleteId]).map(String);
        const tombstones=ids.filter(id=>!workingLayout.current.find(r=>String(r.id)===id)?.added).map(id=>({id,deleted:true}));
        stage(workingSlots.current.filter(s=>!ids.includes(String(s.slotId))),workingText.current,[...workingLayout.current.filter(r=>!ids.includes(String(r.id))),...tombstones]);
        setSlotDeleteId(null);selectSlots([]);setSelectedSlotId(null);};
    const editingSlots=effectiveRegions.filter(r=>slotSelection.includes(String(r.id))&&!r.locked&&!r.hidden);
    const allLayers=layerState(previewLayers(preview,template,effectiveRegions),editedSheet?.slotLayout);
    const selectedLayer=allLayers.find(l=>String(l.id)===String(layerSelection));
    const changeLayer=(row,patch)=>{if(row.ancestorLocked)return;stage(workingSlots.current,workingText.current,layerPatch(workingLayout.current,row,patch,effectiveRegions));};
    const openSlotContext=(id,e)=>{
        e.preventDefault();e.stopPropagation();if(disabled||renderBusy||stale)return;
        const b=workspaceRoot.current?.querySelector('.design-preview-surface')?.getBoundingClientRect();if(!b)return;
        setSelectedSlotId(id);if(slotEditId!=null)selectSlots([String(id)]);
        setSlotContext({id:String(id),x:Math.max(0,Math.min(b.width-180,e.clientX-b.left)),y:Math.max(0,Math.min(b.height-230,e.clientY-b.top))});
    };
    const frameOverride = workingLayout.current.find(item => String(item.id) === slotContext?.id && !item.added && !item.deleted);
    const templateFrame = preview?.templateRegions?.find(region => String(region.id) === slotContext?.id);
    const resetSlotToTemplate = () => {
        if (!frameOverride || !templateFrame) return;
        const {x, y, width, height} = templateFrame;
        stage(workingSlots.current, workingText.current, setSlotFrame(workingLayout.current, {
            ...frameOverride, x, y, width, height, orientationEdited: false
        }));
        setSlotContext(null);
    };
    const orientSelectedSlot = (id, orientation) => {
        const region = effectiveRegions.find(item => String(item.id) === String(id));
        const layer = allLayers.find(item => item.id === String(id));
        if (!region || !preview || disabled || renderBusy || stale || region.supported === false ||
            layer?.locked || layer?.ancestorLocked) return;
        const original = groupCells[String(id)] || preview.templateRegions?.find(item => String(item.id) === String(id));
        const area = original && (region.orientationEdited || isPhotoFittedSlotFrame(region, original,
            region.width * preview.aspect / region.height, preview.aspect)) ? original : region;
        const frame = orientSlotFrame(region, area, preview.aspect, orientation);
        if (!frame) return;
        stage(editPreviewSlots(workingSlots.current, id, {fitMode: "fill", position: undefined}),
            workingText.current, setSlotFrame(workingLayout.current, frame));
        setSlotContext(null);
    };
    const slotOrientations = [["portrait", "Portrait"], ["landscape", "Landscape"], ["square", "Square"], ["rotate", "Rotate frame"]];
    const orientationControls = id => <div className="design-orientation-controls" aria-label="Slot orientation">
        {slotOrientations.map(([value, label]) => <SidebarButton key={value} title={label}
            disabled={disabled || renderBusy || stale} onClick={() => orientSelectedSlot(id, value)}>
            <span aria-hidden="true" className={"design-orientation-icon is-" + value}/><span>{label}</span>
        </SidebarButton>)}
    </div>;
    const arrangeSlot=action=>{const next=reorderLayer(allLayers,workingLayout.current,slotContext?.id,action,effectiveRegions);if(next!==workingLayout.current)stage(workingSlots.current,workingText.current,next);setSlotContext(null);};
    const deleteLayer=()=>{if(!selectedLayer||selectedLayer.locked||selectedLayer.ancestorLocked)return;if(effectiveRegions.some(r=>String(r.id)===selectedLayer.id))setSlotDeleteId([selectedLayer.id]);else changeLayer(selectedLayer,{deleted:true});};
    const stageText = scopedTextChange(textScope, activeTextScope, assignment => stage(workingSlots.current, [...workingText.current.filter(item => String(item.layerId)!==String(assignment.layerId)), assignment]));
    const selectText = id => {setSelectedTextId(id);setSelectedSlotId(null);setInspector("text");setRightOpen(true);};
    const textLayers=previewTextLayers(preview,editedSheet?.typographyAssignments || []);
    const selectedText=textLayers.find(layer=>String(layer.layerId)===String(selectedTextId));
    const activateText=()=>{setSlotToolMenu(null);setSlotSelection([]);setSlotEditId(null);if(!textDefaults.fontSize)setTextDefaults({fontSize:Math.min(1000,Math.max(24,textMetadata(preview).width*.035/textPointScale(textMetadata(preview)))),...(textFonts[0]?{fontFamily:textFonts[0].id}:{}),...textDefaults});setClassicText(false);setShowSlots(false);setTextTool(true);setInspector("text");setRightOpen(true);};
    textActions.current={activate:activateText};
    const addText=(point={x:.15,y:.15},copy=null)=>{
        if(!textMetricsReady || !preview || disabled || stale || renderBusy)return;
        const metadata=textMetadata(preview);
        const preset=copy?.preset || {fontSize:Math.min(1000,Math.max(24,metadata.width*.035/textPointScale(metadata))),
            ...(textFonts[0]?{fontFamily:textFonts[0].id}:{}),...textDefaults};
        const value=newTextAssignment(point,preset,copy?.text);
        if(stage(workingSlots.current,[...workingText.current,value])){
            activateText();selectText(value.layerId);setTextMenu(null);setTextEditRequest({scope:textScope,id:value.layerId,blank:!copy,nonce:Date.now()});
        }
    };
    const textCommand=(command,id=selectedTextId)=>{
        const layer=textLayers.find(layer=>String(layer.layerId)===String(id));
        const value=layer?textDraftValue(layer,workingText.current):null;
        if(disabled || stale || renderBusy)return;
        setTextMenu(null);
        if(command==="paste"){if(textClipboard)addText({x:.2,y:.2},textClipboard);return;}
        if(!layer)return;
        if(command==="edit"){activateText();selectText(id);setTextEditRequest({scope:textScope,id,nonce:Date.now()});return;}
        if(command==="copy"||command==="cut")setTextClipboard(copyTextValue(layer,value));
        if(command==="duplicate"){const p=textDraftPosition(layer,value);addText({x:p.x+.02,y:p.y+.02},copyTextValue(layer,value));}
        if(command==="remove"||command==="cut"){
            // Keep a tombstone so a cached rendered layer is hidden immediately and removed on the next render.
            stageText({...value,hidden:true});setSelectedTextId(null);
        }
    };
    const stageCrop = (sheetId, id, cropFocus, position) => stage(editPreviewSlots(workingSlots.current, id, {cropFocus, position}));
    const stageSwap = (sheetId, a, b) => {
        if (!slots.some(slot => String(slot.layerId) === String(b))) return false;
        setSelectedSlotId(b);
        return stage(editPreviewSlots(workingSlots.current, a, null, b));
    };
    dragState.current.live = value => dragPreviewRef.current?.(value);
    dragState.current.swap = stageSwap;
    dragState.current.pan = (id, x, y) => movePhoto(id, x, y);
    const selectedSlot = slots.find(slot => String(slot.layerId) === String(selectedSlotId));
    const photoById = React.useMemo(() => new Map(allPhotos.map(photo => [String(photo.id), photo])), [allPhotos]);
    const selectedPhoto = photos.find(photo => String(photo.id) === String(selectedPhotoId));
    const assignedPhoto = photoById.get(String(selectedSlot?.assignment?.photoId));
    const replacePhoto = (photoId = selectedPhotoId, slotId = selectedSlotId) => {
        if (specialAlbumPage(sheet?.id)) return false;
        const target = slots.find(slot => String(slot.layerId) === String(slotId));
        const replacement = photos.find(photo => String(photo.id) === String(photoId));
        if (!target || !replacement || (sectionByPhotoId && !sectionAllowsPhoto(photoSection, replacement)) ||
            acceptsPhoto?.(sheet.templateId, replacement.id) === false) return false;
        const assignment = {slotId: target.layerId, photoId: replacement.id, cropFocus: "center"};
        return stage([...workingSlots.current.filter(slot => String(slot.slotId) !== String(target.layerId)), assignment]);
    };
    dropHandler.current = disabled || stale ? null : (photoId, slotId) => {
        const target = slotId ?? selectedSlotId ?? slots.find(slot => !slot.assignment)?.layerId;
        if (target == null) { setShowSlots(true); return; }
        if (replacePhoto(photoId, target)) {
            setSelectedSlotId(target);
        }
    };
    const draftAwareSheets = sheets.map(item => drafts[item.id] ? {...item, slots: drafts[item.id].slots} : item);
    const sectionAllowsPhoto = (section, photo) => (sectionByPhotoId?.get(String(photo.id)) || "main") === section;
    const {photoCounts, sectionPhotos} = React.useMemo(() => {
        const photoCounts = new Map();
        const sectionPhotos = [];
        for (const photo of photos) {
            const section = sectionByPhotoId?.get(String(photo.id)) || "main";
            photoCounts.set(section, (photoCounts.get(section) || 0) + 1);
            if (section === photoSection) sectionPhotos.push(photo);
        }
        return {photoCounts, sectionPhotos};
    }, [photos, sectionByPhotoId, photoSection]);
    const usedPhotoIds = unused ? JSON.stringify(draftAwareSheets.flatMap(item =>
        (item.slots || []).map(slot => String(slot.photoId)))) : "";
    const filtered = React.useMemo(() => {
        const used = new Set(usedPhotoIds ? JSON.parse(usedPhotoIds) : []);
        const queryText = query.trim().toLowerCase();
        return sectionPhotos.filter(photo => !used.has(String(photo.id)) &&
            String(photo.name || photo.id).toLowerCase().includes(queryText));
    }, [sectionPhotos, usedPhotoIds, query]);
    const availableTemplates = templates.filter(item => designTemplateSection(item) === templateGroup);
    const canApplySectionTemplate = sheet && !specialAlbumPage(sheet.id);
    const addTemplate = availableTemplates.find(item => item.id === templateId) || availableTemplates[0];
    const activeCategory = DESIGN_SECTIONS.find(item => item.pick === templateGroup);
    const templateApplyPending = useRef(false);
    const applyTemplate = async item => {
        if (disabled || templateApplyPending.current || designTemplateSection(item) !== templateGroup) return;
        if (!activeCategory?.id && sheet && (!canApplySectionTemplate || sheet.templateId === item.id)) return;
        templateApplyPending.current = true;
        try {
            if (activeCategory?.id) await onSetSpecialTemplate(activeCategory, item.id);
            else if (sheet) await onReplaceTemplate(item.id);
            else await onAddSheet(item.id);
        } finally {
            templateApplyPending.current = false;
        }
    };
    const pickTemplate = (event, item) => {
        onSelectTemplate(item.id);
        if (event.detail === 2) applyTemplate(item);
    };
    const doubleClickTemplate = (event, item) => {
        // UXP builds that provide click.detail use the click handler above.
        if (event.detail !== 2 || !templateApplyPending.current) applyTemplate(item);
    };
    const selectedTemplate = availableTemplates.find(item => item.id === templateId);
    const assignedTemplateId = activeCategory?.id
        ? sheets.find(item => item.id === activeCategory.id)?.templateId : sheet?.templateId;
    const templateCard = item => {
        const image = PsdPreviews.get(PsdPreviews.key(projectId, null, item));
        const name = item.name || item.fileName || "PSD template";
        const slots = item.smartObjects?.length || item.slotCount || image?.regions?.length;
        const width = image?.width || item.width;
        const height = image?.height || item.height;
        const pressed = item.id === templateId;
        return <SidebarButton key={item.id} className="design-template-item"
            disabled={disabled} aria-label={name} title={name} aria-pressed={pressed}
            style={templateIconMode ? {width: `${templateThumbWidth}px`, height: `${Math.round(templateThumbWidth * .67)}px`} : undefined}
            onClick={event => pickTemplate(event, item)}
            onDoubleClick={event => doubleClickTemplate(event, item)}>
            <TemplateCardPreview image={image}/>
            {!templateIconMode && <div className="design-template-label">
                <strong>{name}</strong>
                {templateView.mode === "details" && <small>
                    {slots ? `${slots} ${slots === 1 ? "slot" : "slots"}` : "PSD"}
                    {width && height ? ` · ${width} × ${height} px` : ""}
                    {item.id === assignedTemplateId ? " · Assigned" : ""}
                </small>}
            </div>}
        </SidebarButton>;
    };
    const waitingPhotos = filterDesignPhotos(sectionPhotos, draftAwareSheets, "", true)
        .filter(photo => !reservedPhotoIds?.has(String(photo.id)));
    const start = waitingPhotos.findIndex(photo => String(photo.id) === String(selectedPhotoId));
    const nextPhotos = waitingPhotos.slice(Math.max(0, start));
    const event = nextPhotos.length && eventByPhotoKey?.get(photoDecisionKey(nextPhotos[0]));
    const boundary = nextPhotos.findIndex(photo => eventByPhotoKey?.get(photoDecisionKey(photo)) !== event);
    if (boundary >= 0) nextPhotos.length = boundary;
    const compatible = (item, photo) => acceptsPhoto?.(item?.id, photo.id) !== false;
    const rating = decisionForPhoto || createPhotoDecisionLookup(photoDecisions);
    const suggestions = inspector === "templates" && !activeCategory?.id
        ? availableTemplates.map(item => ({item, fit: fitTemplate(item.smartObjects, nextPhotos, photo => compatible(item, photo), photo => rating(photo).rating)}))
        .filter(entry => entry.fit)
        .sort((a, b) => a.fit.score - b.fit.score)
        .slice(0, 3) : [];
    const fill = sheet && !specialAlbumPage(sheet.id) && !workingSlots.current.length &&
        fitTemplate(effectiveRegions.map(region => ({layerId: region.id, bounds: {
            left: region.x * preview.width, right: (region.x + region.width) * preview.width,
            top: region.y * preview.height, bottom: (region.y + region.height) * preview.height
        }})), nextPhotos, photo => compatible(template, photo));
    const displayedLayout = editedSheet?.slotLayout || workingLayout.current;
    const restoredPsdLayout = inspector === "spread"
        ? restorePsdSlotFrames(displayedLayout, preview?.templateRegions || []) : displayedLayout;
    const restorePsdFrames = () => stage(workingSlots.current, workingText.current,
        restorePsdSlotFrames(workingLayout.current, preview?.templateRegions || []));
    const positionSwapTargets = sheet && !sheet.continuationOf && !specialAlbumPage(sheet.id) ? sheets
        .filter(item => item.id !== sheet.id && !specialAlbumPage(item.id) && !item.continuationOf) : [];
    const pageIndex = Math.min(page, Math.max(0, Math.ceil(filtered.length / 40) - 1));
    const filled = slots.filter(slot => slot.assignment).length;
    const act = (label, callback, blocked = false, extra = {}) =>
        <SidebarButton className="design-control" disabled={disabled || blocked} onClick={callback} {...extra}>{label}</SidebarButton>;
    const toolButton = (label, icon, callback, blocked = false, pressed) =>
        act(icon, callback, blocked, {key: label, className: "design-icon-tool", title: label, "aria-label": label, "aria-pressed": pressed});
    const selectSlot = slot => {
        if (disabled) return;
        setSelectedSlotId(slot.layerId);setSelectedTextId(null);
    };
    const selectedRegion = effectiveRegions.find(region => String(region.id) === String(selectedSlot?.layerId));
    const displayedPosition = selectedRegion && assignedPhoto &&
        draftPhotoFrame(selectedSlot.assignment, assignedPhoto, selectedRegion, preview.aspect)?.position;
    const position = displayedPosition || normalizePhotoPosition(selectedSlot?.assignment?.position);
    const movePhoto = (id, x, y) => {
        const slot = slots.find(item => String(item.layerId) === String(id));
        const assignment = workingSlots.current.find(item => String(item.slotId) === String(id));
        if (!slot?.assignment || !assignment || disabled) return;
        setSelectedSlotId(slot.layerId);
        const region = effectiveRegions.find(item => String(item.id) === String(id));
        const frame = region && draftPhotoFrame(assignment, photoById.get(String(assignment.photoId)), region, preview.aspect, {x, y});
        if (frame && region.supported !== false) stageCrop(sheet.id, id, assignment.cropFocus || "center", frame.position);
    };
    const wheelPhoto = (id, delta, point) => unstable_batchedUpdates(() => {
        const assignment = workingSlots.current.find(item => String(item.slotId) === String(id));
        let region = effectiveRegions.find(item => String(item.id) === String(id));
        if (!assignment || !region || region.supported === false || region.locked) return;
        setSelectedSlotId(id);
        const photo = photoById.get(String(assignment.photoId));
        if (!photo) return;
        const canvasAspect = preview.aspect;
        const photoAspect = Number(photo.width || photo.metadata?.width) / Number(photo.height || photo.metadata?.height);
        const templateFrame = groupCells[String(id)] || preview.templateRegions?.find(item => String(item.id) === String(id));
        let layout = workingLayout.current;
        const override = layout.find(item => String(item.id) === String(id));
        const restoreFrame = isPhotoFittedSlotFrame(override, templateFrame, photoAspect, canvasAspect);
        if (restoreFrame) {
            const {x, y, width, height} = templateFrame;
            region = {...region, x, y, width, height};
            layout = setSlotFrame(layout, {...override, x, y, width, height});
        }
        const crop = restoreFrame ? {...assignment, fitMode: "fit", cropFocus: "center", position: null} : assignment;
        const frame = draftPhotoFrame(crop, photo, region, preview.aspect);
        if (!frame) return;
        const position = zoomPhotoPosition(crop, photo, region, preview.aspect, delta, point);
        if (!restoreFrame && position.zoom === frame.position.zoom) return;
        stage(editPreviewSlots(workingSlots.current, id, {
            fitMode: crop.fitMode, cropFocus: crop.cropFocus || "center", position
        }), workingText.current, layout);
    });
    const photoRail = React.useMemo(() => (
        <aside className="design-assets" style={{display: leftOpen ? "flex" : "none"}} aria-label="Photos">
                <div className="design-tabs design-asset-tabs"><strong>Photos</strong></div>
                <div className="design-asset-body">
                    <div className="album-search">
                        <ToolbarIcon kind="Search"/>
                        <input aria-label="Search final photos" placeholder="Search photos…" value={query}
                            onChange={event => setQuery(event.target.value)} disabled={disabled}/>
                    </div>
                    <div className="design-tabs design-asset-tabs">
                        {act("All photos", () => setUnused(false), false, {"aria-pressed": !unused})}
                        {act("Unused", () => setUnused(true), false, {"aria-pressed": unused})}
                        <span className="design-muted">{filtered.length}</span>
                    </div>
                    <div className="design-photo-view-bar" role="group" aria-label="Photo view">
                        <ThumbnailZoom detailedList label="Design photo view and thumbnail size"
                            viewMode={photoView.mode} size={photoView.size}
                            wheelZoom onChange={changePhotoView}/>
                    </div>
                    <div className="design-photo-sections" aria-label="Photo sections">
                        {DESIGN_SECTIONS.map(category => {
                            const expanded = photoSection === category.pick && !photoSectionCollapsed;
                            return <section key={category.pick} className="design-photo-section">
                                <SidebarButton className="design-template-category" disabled={disabled}
                                    aria-pressed={expanded} aria-expanded={expanded}
                                    aria-controls={`design-photos-${category.pick}`}
                                    onClick={() => switchPhotoSection(category.pick)}>
                                    <span className="design-template-chevron" aria-hidden="true">{expanded ? "▾" : "▸"}</span>
                                    <span>{category.label}</span>
                                    <span className="design-template-count">{photoCounts.get(category.pick) || 0}</span>
                                </SidebarButton>
                                <div id={`design-photos-${category.pick}`} hidden={!expanded}>
                                    {expanded && <>
                                        <div className={"design-photo-list" + (photoListMode ? " is-list" : "")}>
                                            {filtered.slice(pageIndex * 40, pageIndex * 40 + 40).map(photo => {
                                                const decision = decisionForPhoto?.(photo);
                                                return <SidebarButton key={photo.id}
                                                data-asset-photo={photo.id} className={"design-photo" + (activePane === "assets" && String(photo.id) === String(selectedPhotoId) ? " is-selected" : "")}
                                                disabled={disabled} aria-label={"Select " + (photo.name || photo.id) + (importantPhotoIds?.has(String(photo.id)) ? ", Important" : "")}
                                                title={photo.name || photo.id}
                                                style={photoListMode ? undefined : {
                                                    width: `${thumbnailWidth}px`, height: `${thumbnailWidth + 15}px`
                                                }}
                                                aria-pressed={activePane === "assets" && String(photo.id) === String(selectedPhotoId)} onClick={() => {
                                                    onSelectPhoto(photo.id);
                                                }}>
                                                <div className="design-photo-image" style={photoListMode ? undefined : {
                                                    height: `${thumbnailWidth - 6}px`, minHeight: `${thumbnailWidth - 6}px`
                                                }}>
                                                    <ImageComponent photo={photo} alt={photo.name || "Photo"} role="design-assets"/>
                                                </div>
                                                <div className="design-photo-label">
                                                    <span>{photo.name || photo.id}</span>
                                                    {decision && <small className="design-photo-rating">
                                                        <span aria-label={`${decision.rating} out of 5 stars`}>
                                                            {"★".repeat(decision.rating)}{"☆".repeat(5 - decision.rating)}
                                                        </span>
                                                        <span className={decision.favorite ? "is-favorite" : undefined}
                                                            aria-label={decision.favorite ? "Favorite" : "Not favorited"}>
                                                            {decision.favorite ? "♥" : "♡"}
                                                        </span>
                                                    </small>}
                                                </div>
                                                {(!photoListMode || detailedPhotoList) && importantPhotoIds?.has(String(photo.id)) &&
                                                    <small className="design-important-label" title="Important" aria-hidden="true">★</small>}
                                            </SidebarButton>;
                                            })}
                                            {!filtered.length && <p className="design-muted">{unused && !query ? "No unused photos in this section." : "No matching photos."}</p>}
                                        </div>
                                        {filtered.length > 40 && <div className="design-tabs design-asset-tabs">
                                            {act("Previous", () => setPage(pageIndex - 1), pageIndex === 0)}
                                            <span>{pageIndex + 1}/{Math.ceil(filtered.length / 40)}</span>
                                            {act("Next", () => setPage(pageIndex + 1), (pageIndex + 1) * 40 >= filtered.length)}
                                        </div>}
                                    </>}
                                </div>
                            </section>;
                        })}
                    </div>
                    <p className="design-help">Drag a photo into a preview slot to place or replace it.</p>
                </div>
            </aside>
    ), [leftOpen, query, disabled, unused, filtered, photoView.mode, photoView.size, changePhotoView,
        photoSection, photoSectionCollapsed, photoCounts, pageIndex, decisionForPhoto, activePane,
        selectedPhotoId, importantPhotoIds, photoListMode, thumbnailWidth, onSelectPhoto,
        ImageComponent, detailedPhotoList]);
    return <section ref={workspaceRoot} className="design-workspace" aria-label="Album design workspace">
        {slotDeleteId!=null && <div className="autoflow-modal-backdrop" role="dialog" aria-modal="true" aria-label="Delete slot?">
            <div className="autoflow-modal-container design-flow-dialog"><div className="autoflow-modal-header"><h3>Delete slot?</h3></div>
            <div className="autoflow-modal-body"><p>{Array.isArray(slotDeleteId)&&slotDeleteId.length>1?`Remove ${slotDeleteId.length} slots from this spread? Their photos stay in the library.`:"Remove this slot from this spread? Its photo stays in the library."}</p></div>
            <div className="autoflow-modal-footer">{act("Cancel",()=>setSlotDeleteId(null))}{act("Delete slot",deleteSlot)}</div></div></div>}
        {(removeId || removeAll) && <div className="autoflow-modal-backdrop" role="dialog" aria-modal="true" aria-label={removeAll ? "Remove all spreads?" : "Remove spread?"}>
            <div className="autoflow-modal-container design-flow-dialog">
                <div className="autoflow-modal-header"><h3>{removeAll ? "Remove all spreads?" : "Remove spread?"}</h3></div>
                <div className="autoflow-modal-body"><p>Remove {removeAll ? `all ${sheets.length} spreads` : sheets.find(item => item.id === removeId)?.label || removeId} and their pending edits? Original photos stay in the library.</p></div>
                <div className="autoflow-modal-footer">
                    {act("Cancel", () => {setRemoveId(null); setRemoveAll(false);})}
                    {act(removeAll ? "Remove all spreads" : "Remove", () => {if (removeAll) onRemoveAllSheets(); else onRemoveSheet(removeId); setRemoveId(null); setRemoveAll(false);})}
                </div>
            </div>
        </div>}
        <header className="design-toolbar">
            {act(leftOpen ? "Hide photos" : "Show photos", () => setLeftOpen(!leftOpen))}
            <strong>Design</strong><span className="design-muted">{sheets.length} spreads · {photos.length} final photos</span>
            <div className="design-toolbar-actions">
                {act("Auto Arrange", onArrange, !templates.length || !photos.length)}
                {act(rightOpen ? "Hide sidebar" : "Show sidebar", () => setRightOpen(!rightOpen))}
            </div>
        </header>
        <div className="design-notice" role="status" title={error || ""}>
            {error || (disabled || renderBusy ? "Processing…" :
                stale ? "Spread changed. Undo the affected edit before continuing." : Object.keys(drafts).length ? `Unsaved edits in ${Object.keys(drafts).length} spread(s).` : "")}
        </div>
        <div className="design-columns">
            {photoRail}
            <main className="design-center" aria-label="Spread workspace">
                <div className={"design-canvas-heading"+(slotEditId!=null?" is-slot-editing":"")}>
                    <div><strong>{sheet?.label || sheet?.id || "Create your first spread"}</strong>
                        {sheet && <span className="design-muted">{filled ? `${filled}/${slots.length} photos` : "Template preview"} · {template?.name || sheet.templateId}</span>}</div>
                    <div data-design-toolbar="true" className="design-fixed-tools" role="toolbar" aria-label={slotEditId!=null ? "Slot editing tools" : "Spread editing tools"}>
                        {slotEditId!=null ? <>
                            {[["select","Select / move slots (V)","moveSlot"],["rectangle","Rectangle (R)","rectangle"],["ellipse","Ellipse / circle (E)","ellipse"],["freehand","Freehand (F)","freehand"],["zoom","Zoom (Z / Cmd+Space)","zoom"]].map(([tool,label,icon])=>toolButton(tool==="select"&&slotHeldTool==="hand"?"Hand · Release Space to return to Move":label,<DesignToolIcon kind={tool==="select"&&slotHeldTool==="hand"?"hand":icon}/>,()=>{releaseSheetNavigation(workspaceRoot.current?.querySelector(".design-canvas-scroll"));setSlotDrawTool(tool);},renderBusy,(tool==="select"&&slotHeldTool==="hand")||(slotHeldTool||slotDrawTool)===tool))}

                            {toolButton("Delete selected layer",<DesignToolIcon kind="remove"/>,deleteLayer,!selectedLayer||selectedLayer.locked||selectedLayer.ancestorLocked||renderBusy)}
                        </> : <>
                        {toolButton("Type tool (T)", <strong className="design-type-icon">T</strong>, ()=>textTool?setTextTool(false):activateText(), !sheet || renderBusy, textTool)}
                        {toolButton("Slot Edit", <DesignToolIcon kind="slots"/>, addSlot, !sheet || renderBusy || Boolean(specialAlbumPage(sheet?.id)))}
                        <span className="design-tool-zoom" title="Photo zoom · Option/Alt + scroll">{assignedPhoto ? Math.round(position.zoom * 100) + "%" : "—"}</span>
                        {toolButton("Reset position and zoom", <DesignToolIcon kind="reset"/>, () => stageCrop(sheet.id, selectedSlot.layerId, "center"), !assignedPhoto || renderBusy)}
                        {toolButton("Remove photo", <DesignToolIcon kind="remove"/>, () => stage(workingSlots.current.filter(item => String(item.slotId) !== String(selectedSlot.layerId))), !assignedPhoto || renderBusy || Boolean(specialAlbumPage(sheet?.id)))}
                        <span className="design-tool-divider"/>
                        {toolButton(showSlots ? "Show preview" : "Edit photos", <DesignToolIcon kind="slots"/>, () => setShowSlots(!showSlots), !sheet, showSlots)}
                        </>}
                        <RulerToggle disabled={disabled||renderBusy} visible={slotSettings.rulers} onToggle={()=>{setSlotToolMenu(null);setSlotSettings({...slotSettings,rulers:!slotSettings.rulers});}} onHold={()=>setSlotToolMenu('view')}><DesignToolIcon kind="ruler"/></RulerToggle>
                    </div>
                    {slotToolMenu && <div className="design-slot-tool-menu" data-design-toolbar="true" role="menu" aria-label={slotToolMenu==='shape'?'Slot shapes':'Rulers and snapping'}>
                        <label className="design-help">Ruler units<select aria-label="Ruler units" value={slotSettings.unit} onChange={e=>setSlotSettings({...slotSettings,unit:e.target.value})}><option value="px">Pixels</option><option value="in">Inches</option><option value="cm">Centimetres</option></select></label>
                        {[["rulers","Rulers · Cmd/Ctrl+R"],["snap","Snap"],["page","Snap to page"],["edges","Snap to slot edges"],["centres","Snap to slot centres"],["guides","Snap to guides"],["showGuides","Show guides"],["lockGuides","Lock guides"]].map(([key,label])=>act((slotSettings[key]?"✓ ":"   ")+label,()=>setSlotSettings({...slotSettings,[key]:!slotSettings[key]}),false,{role:"menuitemcheckbox","aria-checked":slotSettings[key]}))}
                        <span className="design-help">Drag along a ruler to zoom. Drag into the sheet for a guide. Right-click for units.</span>
                    </div>}
                    <div className="design-commit-actions">
                        {renderBusy && onCancelPreview && toolButton("Cancel rendering", <DesignToolIcon kind="discard"/>, onCancelPreview)}
                    </div>
                </div>
                <div className="design-preview-surface">
                {slotContext&&<div className="design-ruler-menu design-slot-context" data-slot-action="true" role="menu" aria-label="Slot actions" style={{left:slotContext.x,top:slotContext.y,width:176}}>
                    {effectiveRegions.some(region => String(region.id) === slotContext.id) && orientationControls(slotContext.id)}
                    {frameOverride && templateFrame && <SidebarButton className="design-menu-item" role="menuitem"
                        disabled={disabled || renderBusy || selectedLayer?.locked || selectedLayer?.ancestorLocked}
                        onClick={resetSlotToTemplate}>Restore PSD slot frame</SidebarButton>}
                    {[["forward","Bring forward"],["backward","Send backward"],["front","Bring to front"],["back","Send to back"]].map(([action,label])=><SidebarButton className="design-menu-item" key={action} role="menuitem" disabled={disabled||renderBusy||allLayers.find(l=>l.id===slotContext.id)?.locked||allLayers.find(l=>l.id===slotContext.id)?.ancestorLocked} onClick={()=>arrangeSlot(action)}>{label}</SidebarButton>)}
                </div>}
                <div className="design-text-toolbar-reserved" aria-hidden="true"/>
                {textMenu!=null&&<div data-design-toolbar="true" className="design-text-context" role="menu" aria-label="Text actions">
                    {[["edit","Edit text"],["duplicate","Duplicate"],["copy","Copy text layer"],["cut","Cut text layer"],["paste","Paste text layer"],["remove","Remove text"]].map(([command,label])=>
                        <button key={command} role="menuitem" disabled={disabled||renderBusy||(command==="paste"&&!textClipboard)} onClick={()=>textCommand(command,textMenu)}>{label}</button>)}
                    <button role="menuitem" onClick={()=>setTextMenu(null)}>Close</button>
                </div>}
                <div data-photo-tool="move" tabIndex="0" onMouseUp={e=>{if(slotEditId==null&&!e.target?.closest?.('input,textarea,select,[contenteditable],[data-preview-text]'))focusSheetKeys(e.currentTarget);}} onDoubleClick={e=>{
                    if(disabled||renderBusy||!sheet||e.target?.closest?.('input,textarea,select,[contenteditable],[data-preview-text],[data-ruler],[data-guide],[data-slot-action]'))return;
                    e.preventDefault();e.stopPropagation();slotEditId!=null?finishSlots():addSlot();
                }} className={"design-canvas-scroll" + (showSlots ? "" : " design-canvas-fit")}>

                    <div style={{position:"absolute",left:-10000,top:0,width:28,height:28,overflow:"hidden",pointerEvents:"none"}}><textarea tabIndex={1} data-sheet-keys="true" aria-label="Sheet keyboard controls" defaultValue="" onInput={e=>{const value=e.target.value;e.target.value="";if(slotEditId==null)return;const tool=sheetInputTool(value);if(tool)setSlotDrawTool(tool);if(value==="0")setView({...FIT_VIEW});}} style={{width:28,height:28,minWidth:28,minHeight:28,padding:0,margin:0}}/></div>

                    {!sheet ? <div className="design-start"><h3>Your album starts here</h3><p>Choose a template or arrange your final photos into spreads.</p>
                        {act(templates.length ? "Auto Arrange" : "Choose templates", () => templates.length ? onArrange() : (setInspector("templates"), setRightOpen(true)), templates.length > 0 && !photos.length)}</div> :
                        <div className={showSlots ? "" : "design-preview-viewport"}>
                        {!showSlots && <div className="design-exact-preview">
                            {preview?.status === "ready" ? <InteractiveSpreadPreview key={textScope} view={view} onView={setView} layoutScope={textScope} dragPreviewRef={dragPreviewRef} preview={preview} previewKey={previewKey} showOriginalSlots={showOriginalSlots} sheet={editedSheet} base={previewBase} photos={allPhotos} selectedSlotId={activePane === "spread" ? selectedSlotId : null}
                                onSlotContext={openSlotContext} slotEditId={slotEditId} onEditSlot={editSlot} onFinishSlot={finishSlots} onDeleteSlot={setSlotDeleteId}
                                slotSelection={slotSelection} onSlotSelection={selectSlots} slotDrawTool={slotDrawTool} onSlotTool={setSlotDrawTool} onHeldTool={setSlotHeldTool} slotSettings={{...slotSettings,change:setSlotSettings}} onCreateSlot={createSlot}
                                onSlotFrames={frames=>{if(preview?.layoutPreview)stage(workingSlots.current,workingText.current,frames.reduce((layout,frame)=>setSlotFrame(layout,frame),workingLayout.current));}}
                                onSlotFrame={frame=>{if(preview?.layoutPreview)stage(workingSlots.current,workingText.current,setSlotFrame(workingLayout.current,frame));}}
                                selectedTextId={selectedTextId} onSelectText={selectText} onTextChange={stageText} onRestoreText={(id,value)=>stage(workingSlots.current,[...workingText.current.filter(a=>String(a.layerId)!==String(id)),...(value?[value]:[])])} directText={!classicText}
                                textTool={textTool} onAddText={addText} editRequest={textEditRequest?.scope===textScope?textEditRequest:null} onTextContext={id=>setTextMenu(id)} onEditText={(id,point)=>{selectText(id);setTextEditRequest({scope:textScope,id,point,nonce:Date.now()});}}
                                disabled={disabled || renderBusy || slotDeleteId!=null || stale || !onDraftChange} onSwap={stageSwap} onPan={movePhoto} onZoom={wheelPhoto}
                                onSelect={(id, event) => { const slot = slots.find(item => String(item.layerId) === String(id)); if (slot) selectSlot(slot); }}/> :
                                <div className="design-preview-missing"><p role="status">{renderBusy || preview?.status === "rendering" ? "Rendering preview…" :
                                    preview?.status === "error" ? "Preview unavailable. Update to retry." :
                                        "Generate the template preview to see this layout."}</p>
                                    <span className="design-muted">{previewPreparation?.phase === "ready"
                                        ? previewPreparation.message === "Reading PSD previews" ? "Preview unavailable" : previewPreparation.message
                                        : "Reading the template preview…"}</span>
                                </div>}
                        </div>}
                        <div className="design-slot-overview" style={{display: showSlots ? "flex" : "none"}}>
                            {slots.map((slot, index) => {
                                const photo = photoById.get(String(slot.assignment?.photoId));
                                return <SidebarButton key={slot.layerId} className={"design-canvas-slot" + (String(selectedSlotId) === String(slot.layerId) ? " is-selected" : "")}
                                    data-drop-slot={slot.layerId} aria-label={"Select photo slot " + (index + 1)} aria-pressed={String(selectedSlotId) === String(slot.layerId)}
                                    disabled={disabled} onClick={() => selectSlot(slot)}>
                                    {photo ? <ImageComponent photo={photo} alt={photo.name || "Assigned photo"} profile="preview" initialProfile="thumbnail" role="design-canvas"/> : <div className="design-empty-slot">+<span>Empty slot</span></div>}
                                    <span className="design-slot-caption">{index + 1} · {photo?.name || slot.layerName || "Photo slot"}</span>
                                </SidebarButton>;
                            })}
                            {!slots.length && <p>No photo slots available. Open and register the PSD template.</p>}
                        </div></div>}
                </div>

                </div>
                <div className="design-canvas-note">{slotEditId==="unsupported" ? "This template has rotated slots. Edit its layout in Photoshop; press Esc to return." : slotEditId!=null ? <>{slotDrawTool!=="select" ? "Space: pan · Cmd/Ctrl+Space: zoom · Esc: deselect" : "Shift-click: select more · Arrows: nudge · Enter / Esc: deselect"}{!preview?.layoutPreview && act("Prepare slot editing",()=>onPreviewTemplate?.(template.id),renderBusy)}</> : showSlots ? "Photo slots · Drag photos here to replace them." : "Drag to position · Drop on another slot to swap · Option/Alt + scroll to zoom"}</div>
                <SheetStoryboardStrip compact projectId={projectId} photos={allPhotos}
                    automaticPreview renderBusy={renderBusy}
                    renderDraft={(target, resolved) => {
                        const item = storyboardDrafts[target.id];
                        const image = item?.preview || resolved.image;
                        const base = image?.template ? EMPTY_STORYBOARD_BASE : item?.previewBase || resolved.imageBase;
                        return image?.status === "ready" && (item || image.template || resolved.dirty) ? <StoryboardPhotoPreview
                            image={image} sheet={target} draft={item} base={base} photos={allPhotos}/> : null;
                    }}
                    refreshDisabled={disabled || stale}
                    sheets={sheets} selectedSheetId={sheet?.id} templates={templates}
                    onSelectSheet={value => {
                        if (disabled) return;
                        setSlotEditId(null); setTextTool(false); setShowSlots(false);
                        onSelectSheet(value);
                    }} onMoveSheet={onMoveSheet}
                    onDuplicateSheet={onDuplicateSheet} onRemoveSheet={setRemoveId}
                    onRemoveAllSheets={() => setRemoveAll(true)}
                    onAddSheet={addTemplate && !activeCategory?.id
                        ? () => onAddSheet(addTemplate.id) : null} disabled={disabled}/>
            </main>
            <aside className="design-inspector design-template-sidebar" style={{display: rightOpen ? "flex" : "none"}} aria-label="Selected item settings">
                <div className="design-tabs">
                    {act("Templates", () => setInspector("templates"), false, {"aria-pressed": inspector === "templates"})}
                    {act("Spread", () => setInspector("spread"), false, {"aria-pressed": inspector === "spread"})}
                    {act("Text", () => setInspector("text"), false, {"aria-pressed": inspector === "text"})}
                </div>
                <div className="design-template-body" style={{display: inspector === "templates" ? "block" : "none"}}>
                    <div className="design-template-actions design-template-toolbar" role="group" aria-label="Template controls">
                        {onRefreshTemplates && <SidebarButton disabled={disabled || renderBusy}
                            onClick={onRefreshTemplates} title="Refresh templates" aria-label="Refresh templates">↻ Refresh</SidebarButton>}
                        {templateTools && <SidebarButton aria-label="Template tools" aria-expanded={showTemplateTools}
                            onClick={() => setShowTemplateTools(value => !value)}>
                            Tools <span aria-hidden="true">{showTemplateTools ? "▴" : "▾"}</span>
                        </SidebarButton>}
                    </div>
                    <UxpDropdown ariaLabel="Template group" value={templateGroup} disabled={disabled}
                        options={DESIGN_SECTIONS.map(group => ({value:group.pick, label:group.label}))}
                        onValueChange={group => {setTemplateGroup(group); onSelectTemplate("");}} />
                    <div className="design-photo-view-bar" role="group" aria-label="Template view">
                        <ThumbnailZoom detailedList label="Template view and thumbnail size"
                            viewMode={templateView.mode} size={templateView.size}
                            wheelZoom onChange={changeTemplateView}/>
                    </div>
                    {selectedTemplate && <div className="design-template-actions design-selected-template-actions">
                        {!activeCategory?.id && <SidebarButton disabled={disabled}
                            onClick={() => onAddSheet(selectedTemplate.id)}>Add spread</SidebarButton>}
                        {selectedTemplate.id !== assignedTemplateId && (activeCategory?.id || canApplySectionTemplate) &&
                            <SidebarButton disabled={disabled} onClick={() => applyTemplate(selectedTemplate)}>
                                {activeCategory?.id ? `Apply to ${activeCategory.label}` : "Apply to current spread"}
                            </SidebarButton>}
                    </div>}
                    {suggestions.length > 0 && <section className="design-special-pages">
                        <strong>Suggested for next photos</strong>
                        <div className={`design-template-cards is-${templateView.mode}`}>
                            {suggestions.map(({item}) => templateCard(item))}
                        </div>
                    </section>}
                    {activeCategory && <section className="design-special-pages" key={activeCategory.pick}>
                        <div className="design-template-category is-active-section">
                            <span>{activeCategory.label}</span>
                            <span className="design-template-count">{availableTemplates.length}</span>
                        </div>
                        {!availableTemplates.length && <p className="design-help">No PSDs in this section. Add a matching template and refresh.</p>}
                        <div className={`design-template-cards is-${templateView.mode}`}>
                            {availableTemplates.map(templateCard)}
                        </div>
                    </section>}
                    {showTemplateTools && templateTools}
                </div>
                <div className="design-settings-scroll" style={{display: inspector === "templates" ? "none" : undefined}}>
                    {inspector === "spread" && (sheet ? <div className="design-setting-group">
                        {slotEditId != null && editingSlots.length === 1 && orientationControls(editingSlots[0].id)}
                        {act(showOriginalSlots ? "Hide PSD slot guides" : "Show PSD slot guides",
                            () => setShowOriginalSlots(value => !value), !preview?.templateRegions?.length,
                            {"aria-pressed": showOriginalSlots})}
                        <label>Spread name<input aria-label="Spread name" value={name} disabled={disabled} onChange={event => setName(event.target.value)}/></label>
                        {act("Save name", () => onRenameSheet(sheet.id, name.trim()), !!draft || !name.trim() || name.trim() === (sheet.label || sheet.id))}
                        <label>Template<span>{template?.name || sheet.templateId}</span></label>
                        <label>Photos<span>{filled} of {slots.length} slots filled</span></label>
                        {!!positionSwapTargets.length && <label>Swap spread positions
                            <UxpDropdown ariaLabel="Swap spread positions" value="" disabled={disabled}
                                options={[{value: "", label: "Choose spread"}, ...positionSwapTargets.map(item => ({
                                    value: item.id, label: item.label || item.id
                                }))]}
                                onValueChange={id => id && onSwapSpreadPositions(sheet.id, id)}/>
                        </label>}
                        <div className="design-tabs">
                            {!specialAlbumPage(sheet?.id) && act("Duplicate", () => onDuplicateSheet(sheet.id), !!draft)}
                        </div>
                        {act("Fill with next photos", () => stage(fill.assignments), !fill || stale)}
                        {restoredPsdLayout !== displayedLayout &&
                            act("Restore PSD slot layout", restorePsdFrames, !preview?.layoutPreview || stale)}
                        {act("Remove spread", () => setRemoveId(sheet.id))}
                    </div> : <p className="design-help">Select or add a spread.</p>)}
                    <div style={{display: inspector === "text" ? "block" : "none"}}>
                        {!classicText && <>
                            <p className="design-help">Click text to edit. Drag the box handles to wrap and arrange text. Change font size in the toolbar above the preview. ✓ keeps this edit; × discards it.</p>
                            {act("Add text",activateText,disabled||renderBusy)}
                            {!textMetricsReady && <div className="design-help"><p>Update this template preview once to load its text dimensions.</p>
                                {act("Load text preview",()=>onPreviewTemplate?.(template.id),renderBusy || !template)}</div>}
                            {!preview?.textPreview && <p className="design-help">Existing flattened or grouped text cannot be selected here. Generate a text preview or use the classic editor.</p>}
                        </>}
                        {act(classicText ? "Use preview text editing" : "Use classic text editor",()=>setClassicText(!classicText))}
                        <div style={{display:classicText?"block":"none"}}><p className="design-help">Templates → Open PSD loads the classic text controls.</p><div ref={typographyTargetRef}/></div>
                    </div>
                </div>
            </aside>
        </div>
    </section>;
}
