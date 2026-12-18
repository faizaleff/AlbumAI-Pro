import { EVENT_TEMPLATE_GROUPS } from "../services/DesignSections";
import { ALBUM_PHOTO_SLOTS, importantPhotoKeys } from "../services/AlbumPhotoSelects";
import SidebarButton from "./SidebarButton";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {createPortal} from "react-dom";
import PhotoContextMenu, {ContextMenuRow, photoContextPosition} from "./PhotoContextMenu";
import {focusWithoutMovingLibrary} from "./PopupScrollbars";
import WeddingPresetDialog from "./WeddingPresetDialog";
import App from "../app/AppController";
import ThumbnailService from "../services/ThumbnailService";
import { applyPhotoStoryOrder, photoDecisionKey } from "../services/PhotoBrowserModel";
import { CullingStatus } from "../services/PhotoCullingService";
import { bindLibraryDrag, libraryDragPhotos } from "./LibraryDrag";
import ThumbnailGrid from "./ThumbnailGrid";
import {ToolbarIcon} from "./LibraryToolbar";
import ThumbnailZoom, {thumbnailZoomState, thumbnailZoomValue, useThumbnailZoomMotion} from "./ThumbnailZoom";
import AlbumSelects from "./AlbumSelects";
import UxpDropdown from "./UxpDropdown";
import EventNameEditor from "./EventNameEditor";
import { eventStartRange, orderAlbumPhotosByEvent, WEDDING_EVENT_ORDER } from "../services/EventWorkspace";
import { photoEventCaptureTime } from "../services/PhotoAutoEvents";

const TEMPLATE_GROUP_OPTIONS = [{value:"", label:"Template group · Auto"}, ...EVENT_TEMPLATE_GROUPS.map(group => ({value:group.pick, label:group.label}))];

const ARRANGE_MAX_THUMBNAIL_SIZE = 248;
const DEFAULT_SORT = {field: "", direction: "asc"};
const SORT_OPTIONS = [
    {value: "", label: "Sort by"}, {value: "taken", label: "Capture time"},
    {value: "created", label: "Date created"}, {value: "camera", label: "Camera"},
    {value: "name", label: "Filename"}, {value: "size", label: "File size"},
    {value: "type", label: "File type"}, {value: "rating", label: "Rating"}
];

export default function PhotoSequence({ projectId, photos, decisionForPhoto,
    cameraIdentityForPhoto, thumbnailSize, eventChapters, eventsReady, eventNotice, onEditEvent, onWeddingPreset, onAutoEvents, eventToReview, onPhotoDecisionChange, onContextDecision, onPhotoPreview, storyOrderHistoryRevision, onStoryOrderChange, previewSelectionRef }) {
    const [assignments, setAssignments] = useState(() => App.getAlbumPhotoSelects());
    const [important, setImportant] = useState(() => new Set(
        importantPhotoKeys(App.project.getProject()?.metadata?.importantAlbumPhotos)
    ));
    const [coupleKeys, setCoupleKeys] = useState(() => new Set(
        importantPhotoKeys(App.project.getProject()?.metadata?.couplePortraitPhotos)
    ));
    const [importantOnly, setImportantOnly] = useState(false);
    const [selectedEventId, setSelectedEventId] = useState("");
    const [grouped, setGrouped] = useState(true);
    const [showEmptyEvents, setShowEmptyEvents] = useState(() => Boolean(
        App.project.getProject()?.metadata?.weddingPresetSettings
    ));
    const [presetOpen, setPresetOpen] = useState(false);
    const [presetSaving, setPresetSaving] = useState(false);
    const [showEventSettings, setShowEventSettings] = useState(false);
    const [editingEvent, setEditingEvent] = useState(null);
    const [removal, setRemoval] = useState(null);
    const [startDraft, setStartDraft] = useState(null);
    const [zoom, setZoom] = useState(() => thumbnailZoomState(thumbnailZoomValue("icons", thumbnailSize)));
    const [sortByScope, setSortByScope] = useState({});
    const [sortMenu, setSortMenu] = useState(null);
    const sortMenuRef = useRef(null);
    useLayoutEffect(() => {
        if (sortMenu) focusWithoutMovingLibrary(sortMenuRef.current);
    }, [sortMenu]);
    const previewZoom = useThumbnailZoomMotion(zoom, setZoom, undefined, projectId);
    const [contextMenu, setContextMenu] = useState(null);
    const contextMenuRef = useRef(null);
    const [showSlots, setShowSlots] = useState(false);
    const [order, setOrder] = useState(() => App.getPhotoStoryOrder());
    useEffect(() => {
        if (storyOrderHistoryRevision) {
            setOrder(App.getPhotoStoryOrder());
            setSortByScope({});
        }
    }, [storyOrderHistoryRevision]);
    const [selected, setSelected] = useState(() => new Set());
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState("");
    const root = useRef(null);
    const anchor = useRef(null);
    const photoNavigation = useRef(null);
    const pending = useRef(false);
    const dragOptions = useRef(null);
    const included = useMemo(() => applyPhotoStoryOrder(photos, order)
        .filter(photo => decisionForPhoto(photo).culling !== CullingStatus.REJECT),
    [photos, order, decisionForPhoto]);

    const assignedKeys = useMemo(() => new Set(Object.values(assignments)), [assignments]);
    const sequencePhotos = useMemo(() => included.filter(photo => !assignedKeys.has(photoDecisionKey(photo))), [included, assignedKeys]);
    const chapters = useMemo(() => (eventChapters?.items || []).filter(chapter => chapter.photoKeys.length || chapter.keepEmpty), [eventChapters]);
    const eventByKey = useMemo(() => new Map(chapters.flatMap(chapter =>
        chapter.photoKeys.map(key => [key, chapter.chapterId]))), [chapters]);
    const eventForPhoto = useCallback(photo => eventByKey.get(photoDecisionKey(photo)) || "unassigned", [eventByKey]);
    const eventCounts = useMemo(() => {
        const counts = new Map();
        for (const photo of sequencePhotos) {
            const id = eventForPhoto(photo);
            counts.set(id, (counts.get(id) || 0) + 1);
        }
        return counts;
    }, [sequencePhotos, eventForPhoto]);
    const eventOptions = chapters;
    const activeEventIndex = eventOptions.findIndex(chapter => chapter.chapterId === selectedEventId);
    const activeEventId = activeEventIndex >= 0 || (selectedEventId === "unassigned" && eventCounts.has("unassigned"))
        ? selectedEventId : "";
    const eventPhotos = useMemo(() => activeEventId
        ? sequencePhotos.filter(photo => eventForPhoto(photo) === activeEventId)
        : grouped ? orderAlbumPhotosByEvent(sequencePhotos, eventChapters) : sequencePhotos,
    [activeEventId, sequencePhotos, eventForPhoto, grouped, eventChapters]);
    const groupedOverview = grouped && !activeEventId;
    const activeSort = sortByScope[activeEventId] || DEFAULT_SORT;
    const assignedSlots = ALBUM_PHOTO_SLOTS.filter(slot => assignments[slot.id]).length;
    const isImportant = useCallback(photo => important.has(photoDecisionKey(photo)) || decisionForPhoto(photo).rating >= 4,
        [important, decisionForPhoto]);
    const importantPhotos = useMemo(() => eventPhotos.filter(isImportant), [eventPhotos, isImportant]);
    const importantCount = importantPhotos.length;
    const visiblePhotos = importantOnly ? importantPhotos : eventPhotos;
    const sequenceNumbers = useMemo(() => new Map(eventPhotos.map((photo, index) => [photo.id, index + 1])), [eventPhotos]);
    const photosByKey = useMemo(() => new Map(included.map(photo => [photoDecisionKey(photo), photo])), [included]);
    const selectedPhotos = visiblePhotos.filter(photo => selected.has(photo.id));
    const activeChapter = eventOptions[activeEventIndex];
    const chaptersById = useMemo(() => new Map(chapters.map(chapter => [chapter.chapterId, chapter])), [chapters]);
    const groupLabelForPhoto = useCallback(photo => chaptersById.get(eventForPhoto(photo))?.name || "Unassigned",
        [chaptersById, eventForPhoto]);
    const title = activeChapter?.name || (activeEventId ? "Unassigned" : "All Images");

    function sequenceNeighbor(step, targets) {
        if (!targets.length) return null;
        const event = eventForPhoto(targets[0]);
        if (!targets.every(photo => eventForPhoto(photo) === event)) return null;
        const edge = step < 0 ? targets[0] : targets.at(-1);
        const candidate = visiblePhotos[visiblePhotos.indexOf(edge) + step];
        return candidate && eventForPhoto(candidate) === event ? candidate : null;
    }

    function switchEvent(id) {
        setSelectedEventId(id);
        setShowEventSettings(false);
        setRemoval(null);
        setStartDraft(null);
        setSelected(new Set());
        anchor.current = null;
        setNotice("");
    }

    useEffect(() => {
        if (eventToReview) {
            setImportantOnly(false);
            switchEvent(eventToReview.id);
        }
    }, [eventToReview]);

    async function runEventEdit(operation, message) {
        if (pending.current || !eventsReady) return false;
        pending.current = true;
        setSaving(true);
        setNotice("");
        try {
            await operation();
            setNotice(message);
            return true;
        } catch (error) {
            setNotice(error?.message || "Could not save events.");
            return false;
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }

    function moveEvent(direction) {
        const target = eventOptions[activeEventIndex + direction];
        if (activeEventIndex < 0 || !target) return;
        return runEventEdit(() => onEditEvent(direction < 0 ? "before" : "after",
            activeEventId, target.chapterId, []), "Event order saved.");
    }

    async function moveToEvent(id, moving = selectedPhotos) {
        if (!id || !moving.length) return false;
        const ok = await runEventEdit(() => onEditEvent("move", id, "", moving), "Photos moved to event.");
        if (ok) setSelected(new Set());
        return ok;
    }

    useLayoutEffect(() => {
        if (!contextMenu) return;
        focusWithoutMovingLibrary(contextMenuRef.current);
        return () => focusWithoutMovingLibrary(root.current?.querySelector(".photo-browser-viewport"));
    }, [contextMenu]);

    function openPhotoContext(event, photo) {
        if (!photo || pending.current) return;
        event.preventDefault();
        event.stopPropagation();
        const targets = libraryDragPhotos(visiblePhotos, selected, photo.id);
        if (!selected.has(photo.id)) {
            anchor.current = photo.id;
            setSelected(new Set([photo.id]));
        }
        setContextMenu({...photoContextPosition(event), kind: "photos", photos: targets});
    }

    async function sortPhotos(field, direction, eventId = activeEventId) {
        if (!field || pending.current) return;
        const scope = eventId ? eventPhotos.filter(photo => eventForPhoto(photo) === eventId) : eventPhotos;
        if (scope.length < 2) return;
        const targets = field === "rating" ? scope.map(photo => ({...photo, rating: decisionForPhoto(photo).rating})) : scope;
        pending.current = true;
        setSaving(true);
        try {
            const next = await App.photoWorkspace.sortAlbumStoryOrder([targets], {field, direction}, projectId);
            if (JSON.stringify(next) !== JSON.stringify(order)) onStoryOrderChange(order);
            setOrder(next);
            setSortByScope(current => ({...current, [eventId]: {field, direction}}));
            setNotice("Photo sequence sorted and saved.");
        } catch (error) {
            setNotice(error?.message || "Could not save the sorted sequence.");
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }

    function renderSort(eventId, label, count) {
        const {field, direction} = sortByScope[eventId] || DEFAULT_SORT;
        const nextDirection = direction === "asc" ? "desc" : "asc";
        const disabled = saving || count < 2;
        return <div className="arrange-sort-tools" role="group" aria-label={`Sort ${label}`}>
            <SidebarButton className="album-pick-action arrange-sort-trigger" disabled={disabled}
                aria-label={`Sort ${label} by`} aria-haspopup="menu" aria-expanded={sortMenu?.eventId === eventId}
                onClick={event => {
                    const anchor = event.currentTarget.getBoundingClientRect();
                    const bounds = document.body.getBoundingClientRect();
                    const width = 156;
                    const height = 226;
                    setSortMenu({eventId, label, field, direction, width,
                        left: Math.max(bounds.left + 6, Math.min(anchor.left, bounds.right - width - 6)),
                        top: anchor.bottom + height + 6 <= bounds.bottom ? anchor.bottom + 2
                            : Math.max(bounds.top + 6, anchor.top - height - 2)});
                }}>
                <span>{SORT_OPTIONS.find(option => option.value === field)?.label || "Sort by"}</span>
                <span aria-hidden="true">▾</span>
            </SidebarButton>
            <SidebarButton className="album-pick-action arrange-icon-action" disabled={disabled}
                aria-label={`Sort ${label} ${nextDirection === "asc" ? "ascending" : "descending"}`}
                onClick={() => sortPhotos(field || "taken", nextDirection, eventId)}>{direction === "asc" ? "↑" : "↓"}</SidebarButton>
        </div>;
    }

    async function assign(slot, photo) {
        if (pending.current || (photo && !included.includes(photo))) return false;
        const photoKey = photo ? photoDecisionKey(photo) : null;
        if (photo && !photoKey) return false;
        pending.current = true;
        setSaving(true);
        setNotice("");
        try {
            setAssignments(await App.saveAlbumPhotoSelects(slot, photoKey, projectId));
            setNotice("Album selection saved.");
            return true;
        } catch (error) {
            setNotice(error?.message || "Could not save the album selection.");
            return false;
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }

    async function markImportant(items, add) {
        const eligible = items.filter(photo => decisionForPhoto(photo).rating < 4 &&
            important.has(photoDecisionKey(photo)) !== add);
        if (pending.current || !eligible.length) return false;
        pending.current = true;
        setSaving(true);
        setNotice("");
        try {
            setImportant(new Set(await App.photoWorkspace.updateImportantPhotos(
                eligible.map(photoDecisionKey), add, projectId
            )));
            setNotice(add ? "Important photos saved." : "Removed from Important Photos.");
            return true;
        } catch (error) {
            setNotice(error?.message || "Could not save Important Photos.");
            return false;
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }

    async function markCouplePortraits(items, add) {
        const keys = items.map(photoDecisionKey).filter(key => key &&
            (add ? !assignedKeys.has(key) && !coupleKeys.has(key) : coupleKeys.has(key)));
        if (pending.current || !keys.length) return false;
        pending.current = true;
        setSaving(true);
        setNotice("");
        try {
            setCoupleKeys(new Set(await App.photoWorkspace.updateCouplePortraits(keys, add, projectId)));
            setSelected(new Set());
            anchor.current = null;
            setNotice(add ? "Portrait Spreads selection saved." : "Removed from Portrait Spreads.");
            return true;
        } catch (error) {
            setNotice(error?.message || "Could not save Portrait Spreads.");
            return false;
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }

    function selectPhoto(photo, event) {
        if (pending.current) return;
        const additive = event.metaKey || event.ctrlKey;
        const from = visiblePhotos.findIndex(item => item.id === anchor.current);
        const to = visiblePhotos.indexOf(photo);
        if (event.shiftKey && from >= 0 && to >= 0) {
            const range = visiblePhotos.slice(Math.min(from, to), Math.max(from, to) + 1);
            setSelected(previous => new Set([
                ...(additive ? previous : []), ...range.map(item => item.id)
            ]));
            return;
        }
        anchor.current = photo.id;
        setSelected(previous => {
            const next = additive ? new Set(previous) : new Set();
            if (next.has(photo.id)) next.delete(photo.id);
            else next.add(photo.id);
            return next;
        });
    }

    async function movePhotos(source, destination, moving, position) {
        if (pending.current || !source || !destination) return false;
        const sourceEvent = eventForPhoto(source);
        if (eventForPhoto(destination) !== sourceEvent ||
            moving.some(photo => !visiblePhotos.includes(photo) || eventForPhoto(photo) !== sourceEvent)) {
            setNotice("Choose photos from one event to move them together.");
            return false;
        }
        pending.current = true;
        setSaving(true);
        setNotice("");
        try {
            const next = await App.movePhotoInStoryOrder(source, destination, moving, position);
            if (JSON.stringify(next) !== JSON.stringify(order)) onStoryOrderChange(order);
            setOrder(next);
            setSelected(new Set(moving.map(photo => photo.id)));
            setNotice("Sequence saved.");
            return true;
        } catch (error) {
            setNotice(error?.message || "Could not save the sequence.");
            return false;
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }

    function contextPhotoActions(targets) {
        const single = targets.length === 1 ? targets[0] : null;
        const earlier = sequenceNeighbor(-1, targets);
        const later = sequenceNeighbor(1, targets);
        return [
            {label: "Move earlier", disabled: !earlier, run: () => movePhotos(targets[0], earlier, targets, "before")},
            {label: "Move later", disabled: !later, run: () => movePhotos(targets[0], later, targets, "after")},
            ...(targets.some(photo => !isImportant(photo)) ?
                [{label: "Mark important", run: () => markImportant(targets, true)}] : []),
            ...(targets.some(photo => important.has(photoDecisionKey(photo)) && decisionForPhoto(photo).rating < 4) ?
                [{label: "Remove important mark", run: () => markImportant(targets, false)}] : []),
            ...(targets.some(photo => !coupleKeys.has(photoDecisionKey(photo))) ?
                [{label: "Move to Portraits", run: () => markCouplePortraits(targets, true)}] : []),
            ...(targets.some(photo => coupleKeys.has(photoDecisionKey(photo))) ?
                [{label: "Move to Main", run: () => markCouplePortraits(targets, false)}] : []),
            ...(single ? [
                {label: "Start event here", run: () => setStartDraft({
                    photo: single, target: activeChapter?.name !== "Unassigned" ? activeChapter?.chapterId || "" : "", name: ""
                })},
                ...(onPhotoPreview ? [{label: "Preview", run: () => onPhotoPreview(single, visiblePhotos)}] : [])
            ] : [])
        ];
    }

    dragOptions.current = {
        enabled: () => !pending.current && !editingEvent,
        photos: id => libraryDragPhotos(visiblePhotos, selected, id),
        acceptSequenceTarget: (drag, id) => {
            const target = visiblePhotos.find(photo => String(photo.id) === id);
            return target && drag.photos.every(photo => eventForPhoto(photo) === eventForPhoto(target));
        },
        commit: async (drag, target) => {
            if (target.eventTarget) {
                return drag.kind === "event"
                    ? runEventEdit(() => onEditEvent(target.mode, drag.id, target.id, []), "Event order saved.")
                    : moveToEvent(target.id, drag.photos);
            }
            const source = visiblePhotos.find(photo => String(photo.id) === drag.id);
            if (target.id === "important") return markImportant(drag.photos, true);
            if (target.albumSlot) return source ? assign(target.id, source) : false;
            const destination = visiblePhotos.find(photo => String(photo.id) === target.id);
            return movePhotos(source, destination, drag.photos, target.mode);
        }
    };

    useLayoutEffect(() => bindLibraryDrag(root.current, {
        sequence: true,
        albumSlots: true,
        eventTargets: true,
        enabled: () => dragOptions.current.enabled(),
        photos: id => dragOptions.current.photos(id),
        acceptSequenceTarget: (drag, id) => dragOptions.current.acceptSequenceTarget(drag, id),
        commit: (drag, target) => dragOptions.current.commit(drag, target),
        retainSource: source => ThumbnailService.retainSource(source),
        releaseSource: source => ThumbnailService.releaseSource(source),
        onError: error => setNotice(error?.message || "Could not save the sequence.")
    }), []);

    const eventRows = [
        {id:"", name:"All Images", count:sequencePhotos.length},
        ...eventOptions.map(chapter => ({
            id:chapter.chapterId, name:chapter.name, count:eventCounts.get(chapter.chapterId) || 0
        })),
        ...(eventCounts.has("unassigned")
            ? [{id:"unassigned", name:"Unassigned", count:eventCounts.get("unassigned")}] : [])
    ];
    const selectedPhoto = selectedPhotos.length === 1 ? selectedPhotos[0] : null;
    const previewTarget = selectedPhotos.find(photo => photo.id === anchor.current) || selectedPhotos[0];
    const previewTargets = selectedPhotos.length > 1 ? selectedPhotos : visiblePhotos;
    useLayoutEffect(() => {
        previewSelectionRef.current = key => {
            if (!previewTarget || contextMenu || sortMenu || presetOpen || editingEvent || removal || startDraft) return false;
            if (key === " ") {
                onPhotoPreview?.(previewTarget, previewTargets);
                return true;
            }
            const next = photoNavigation.current?.(previewTarget.id, key);
            if (!next) return false;
            anchor.current = next.id;
            setSelected(new Set([next.id]));
            return true;
        };
        return () => { previewSelectionRef.current = null; };
    }, [previewTarget, previewTargets, contextMenu, sortMenu, presetOpen, editingEvent, removal, startDraft,
        onPhotoPreview, previewSelectionRef]);

    const assignableEvents = eventOptions.filter(item => item.name !== "Unassigned");
    const startRange = startDraft ? eventStartRange(
        included.filter(photo => !assignedKeys.has(photoDecisionKey(photo))).sort((left, right) =>
            (photoEventCaptureTime(left) ?? Infinity) - (photoEventCaptureTime(right) ?? Infinity)),
        eventChapters, startDraft.photo, startDraft.target
    ) : [];
    const startKeys = new Set(startRange.map(photoDecisionKey));
    const outsideRangeCount = (chaptersById.get(startDraft?.target)?.photoKeys || [])
        .filter(key => !startKeys.has(key)).length;
    const removeTargets = eventOptions.filter(item => item.chapterId !== removal?.id && item.name !== "Unassigned");

    return (
        <section ref={root} className="photo-sequence arrange-workspace" aria-label="Arrange Album">
            {presetOpen && createPortal(<WeddingPresetDialog saving={presetSaving}
                onClose={() => setPresetOpen(false)}
                onCreate={async entries => {
                    if (pending.current) return;
                    pending.current = true;
                    setPresetSaving(true);
                    try {
                        await onWeddingPreset(entries);
                        setShowEmptyEvents(true);
                        setNotice("Wedding preset saved.");
                        setPresetOpen(false);
                    } finally {
                        pending.current = false;
                        setPresetSaving(false);
                    }
                }} />, document.body)}
            <aside className="arrange-events-panel" aria-label="Album events">
                <div className="arrange-events-head">
                    <strong>Events</strong>
                    <SidebarButton className="album-pick-action arrange-button-outline" disabled={!eventsReady || saving}
                        onClick={() => setEditingEvent({name:""})}>+ Add</SidebarButton>
                    <SidebarButton className="album-pick-action arrange-icon-action" title="Event settings"
                        aria-label="Event settings" aria-expanded={showEventSettings}
                        onClick={() => setShowEventSettings(value => !value)}>⋯</SidebarButton>
                </div>
                {showEventSettings && <div className="arrange-toolbar arrange-event-tools" role="group" aria-label="Event settings">
                    {activeChapter && <>
                        <SidebarButton className="album-pick-action arrange-icon-action" disabled={saving || activeEventIndex <= 0}
                            title="Move event earlier" aria-label="Move event earlier" onClick={() => moveEvent(-1)}>↑</SidebarButton>
                        <SidebarButton className="album-pick-action arrange-icon-action" disabled={saving || activeEventIndex >= eventOptions.length - 1}
                            title="Move event later" aria-label="Move event later" onClick={() => moveEvent(1)}>↓</SidebarButton>
                        <SidebarButton className="album-pick-action" disabled={!eventsReady || saving}
                            onClick={() => setEditingEvent(activeChapter)}>Rename</SidebarButton>
                        <SidebarButton className="album-pick-action" disabled={!eventsReady || saving || activeChapter.name === "Unassigned"}
                            onClick={() => setRemoval({id:activeEventId, target:""})}>Remove</SidebarButton>
                    </>}
                    <SidebarButton className="album-pick-action" disabled={!eventsReady || saving}
                        onClick={() => setPresetOpen(true)}>Wedding preset</SidebarButton>
                    <SidebarButton className="album-pick-action" disabled={!eventsReady || saving || !photos.length}
                        onClick={onAutoEvents}>Auto Events</SidebarButton>
                    {eventRows.some(event => event.id && !event.count) &&
                        <SidebarButton className="album-pick-action" aria-pressed={showEmptyEvents}
                            onClick={() => setShowEmptyEvents(value => !value)}>Show empty events</SidebarButton>}
                </div>}
                {editingEvent && <EventNameEditor key={editingEvent.chapterId || "new"} inline creating={!editingEvent.chapterId}
                    initialName={editingEvent.name} templateGroupOptions={!editingEvent.chapterId ? TEMPLATE_GROUP_OPTIONS : undefined} onCancel={() => setEditingEvent(null)}
                    onSave={async (name, group) => {
                        const ok = await runEventEdit(() => onEditEvent(editingEvent.chapterId ? "rename" : "new",
                            editingEvent.chapterId || "", name, [], group), "Event saved.");
                        if (!ok) throw new Error("Could not save the event.");
                        setEditingEvent(null);
                    }} />}
                {showEventSettings && activeChapter && activeChapter.name !== "Unassigned" && <div className="arrange-toolbar">
                    <UxpDropdown ariaLabel="Event category" value={activeChapter.category || ""}
                        disabled={!eventsReady || saving}
                        options={[{value:"", label:"Event category"}, ...WEDDING_EVENT_ORDER.map(category => ({value:category,label:category}))]}
                        onValueChange={category => runEventEdit(() => onEditEvent("category", activeEventId, category, []), "Event category saved.")} />
                </div>}
                {removal && <div className="arrange-toolbar" role="group" aria-label="Remove event">
                    <UxpDropdown ariaLabel="Destination for photos" value={removal.target} disabled={saving}
                        options={[{value:"",label:"Move photos to Unassigned"}, ...removeTargets.map(item => ({value:item.chapterId,label:item.name}))]}
                        onValueChange={target => setRemoval({...removal,target})} />
                    <SidebarButton disabled={saving} onClick={() => setRemoval(null)}>Cancel</SidebarButton>
                    <SidebarButton disabled={saving || !eventsReady} onClick={async () => {
                        if (await runEventEdit(() => onEditEvent("remove", removal.id, removal.target, []), "Event removed.")) {
                            switchEvent(removal.target);
                        }
                    }}>Confirm removal</SidebarButton>
                </div>}
                <div className="arrange-event-list">
                    {eventRows.filter(event => !event.id || event.count || showEmptyEvents || event.id === activeEventId).map(event => (
                        <div key={event.id} className="arrange-event-row"
                            data-library-event={event.id && event.id !== "unassigned" ? event.id : undefined}
                            data-event-name={event.name}
                            data-drop-ready={eventsReady && !saving && !editingEvent ? "true" : "false"}>
                            {event.id && event.id !== "unassigned" && <div data-event-handle="true"
                                className="arrange-event-handle" title="Drag to reorder event" aria-hidden="true">⠿</div>}
                            <SidebarButton className="arrange-event" title={event.name}
                                aria-pressed={activeEventId === event.id} disabled={saving}
                                onClick={() => {
                                    switchEvent(event.id);
                                }}>
                                <span className="arrange-event-name">{event.name}</span>
                                <span className="arrange-count">{event.count}</span>
                            </SidebarButton>
                        </div>
                    ))}
                </div>
            </aside>

            <main className="arrange-sequence-panel" aria-label="Photo sequence">
                <div className="arrange-topbar">
                    <div className="arrange-heading">
                        <strong className="arrange-current-event" title={title}>{title}</strong>
                    </div>
                </div>
                <div className="arrange-page-slots">
                    <SidebarButton className="album-pick-action arrange-page-slots-toggle" aria-expanded={showSlots}
                        onClick={() => setShowSlots(value => !value)}>
                        <span>{showSlots ? "▾" : "▸"} Page slots</span>
                        <span className="arrange-count">{assignedSlots} of {ALBUM_PHOTO_SLOTS.length} assigned</span>
                    </SidebarButton>
                    {showSlots && <AlbumSelects assignments={assignments} photosByKey={photosByKey}
                        selected={selectedPhoto} saving={saving} onAssign={assign} />}
                </div>
                <div className="arrange-toolbar arrange-filterbar" role="group" aria-label="Sequence filters">
                    <div className="arrange-filter-actions">
                        {!activeEventId && <SidebarButton className="album-pick-action" aria-pressed={grouped}
                            onClick={() => setGrouped(value => !value)}>Group by event</SidebarButton>}
                        <SidebarButton className="album-pick-action" aria-pressed={importantOnly}
                            data-album-slot="important" disabled={saving}
                            onClick={() => {setImportantOnly(value => !value); switchEvent(activeEventId);}}>
                            Important only <span className="arrange-count">{importantCount}</span>
                        </SidebarButton>
                    </div>
                    {!groupedOverview && renderSort(activeEventId, activeEventId ? title : "all images", eventPhotos.length)}
                    <div className="arrange-zoom">
                        <ThumbnailZoom viewMode={zoom.viewMode} size={zoom.thumbnailSize}
                            label="Arrange Album thumbnail zoom" maxSize={ARRANGE_MAX_THUMBNAIL_SIZE} wheelZoom onChange={previewZoom} />
                        <SidebarButton className="photo-footer-view" aria-label="Grid view" title="Grid view"
                            aria-pressed={zoom.viewMode === "icons"} onClick={() => previewZoom({...zoom, viewMode: "icons"})}>
                            <ToolbarIcon kind="Grid" />
                        </SidebarButton>
                        <SidebarButton className="photo-footer-view" aria-label="List view" title="List view"
                            aria-pressed={zoom.viewMode === "list"} onClick={() => previewZoom({...zoom, viewMode: "list"})}>
                            <ToolbarIcon kind="List" />
                        </SidebarButton>
                    </div>
                </div>
                {startDraft && <div className="arrange-toolbar arrange-start-editor" role="group" aria-label="Start event here">
                    <span>{startDraft.photo.name}</span>
                    <UxpDropdown ariaLabel="Event to start" value={startDraft.target} disabled={saving}
                        options={[{value:"",label:"New event"}, ...assignableEvents.map(item => ({value:item.chapterId,label:item.name}))]}
                        onValueChange={target => setStartDraft({...startDraft,target})} />
                    {!startDraft.target && <input aria-label="New event name" maxLength={80}
                        placeholder="Event name" value={startDraft.name} disabled={saving}
                        onChange={event => setStartDraft({...startDraft,name:event.target.value})} />}
                    <span>{startRange.length ? `${startRange.length} photos through ${startRange.at(-1).name}` : "Choose a photo without an existing event marker."}</span>
                    {startRange.length > 0 && outsideRangeCount > 0 &&
                        <span>{outsideRangeCount} photos outside this range move to Unassigned.</span>}
                    <SidebarButton className="album-pick-action arrange-button-outline" disabled={saving} onClick={() => setStartDraft(null)}>Cancel</SidebarButton>
                    <SidebarButton className="album-pick-action arrange-button-primary" disabled={saving || !eventsReady || !startRange.length || (!startDraft.target && !startDraft.name.trim())}
                        onClick={async () => {
                            const ok = await runEventEdit(() => onEditEvent("start", startDraft.target, startDraft.name.trim(), startRange), "Event start saved.");
                            if (ok) {
                                setStartDraft(null);
                                setSelected(new Set());
                            }
                        }}>Set event start</SidebarButton>
                </div>}
                {visiblePhotos.length ? <div className={`photo-browser-content photo-browser-content--${zoom.viewMode} arrange-photo-content`}>
                    <ThumbnailGrid key={`${activeEventId}:${importantOnly}`}
                    photos={visiblePhotos} navigationRef={photoNavigation} focusedPhotoId={previewTarget?.id} selectedIds={selected} sequenceNumbers={sequenceNumbers}
                    groupMode={groupedOverview ? "event" : "none"}
                    renderGroupActions={groupedOverview ? entry => {
                        const id = entry.groupKey.slice("event:".length);
                        return renderSort(id, entry.label, eventCounts.get(id));
                    } : undefined}
                    groupKeyForPhoto={eventForPhoto} groupLabelForPhoto={groupLabelForPhoto}
                    onPhotoInteraction={selectPhoto} onContextMenu={openPhotoContext} thumbnailSize={zoom.thumbnailSize} viewMode={zoom.viewMode}
                    sort={groupedOverview ? DEFAULT_SORT : activeSort}
                    onSortChange={groupedOverview ? undefined : field =>
                        sortPhotos(field, activeSort.field === field && activeSort.direction === "asc" ? "desc" : "asc")}
                    onPhotoPreview={photo => onPhotoPreview?.(photo, selected.size > 1 && selected.has(photo.id) ? previewTargets : visiblePhotos)}
                    onPhotoDecisionChange={onPhotoDecisionChange}
                    decisionForPhoto={decisionForPhoto} cameraIdentityForPhoto={cameraIdentityForPhoto}
                    eventLabelForPhoto={photo => isImportant(photo) ? "Important" : !activeEventId && !grouped ? groupLabelForPhoto(photo) : ""} />
                    </div>
                    : <p className="arrange-empty">{importantOnly ? "No important photos in this section." : "No photos in this section."}</p>}
                <div className="photo-browser-statusbar arrange-results" role="status">
                    <span><strong>Results</strong> {visiblePhotos.length} / {eventPhotos.length}</span>
                    <span><strong>Selected</strong> {selectedPhotos.length}</span>
                    <span><strong>View</strong> {zoom.viewMode === "icons" ? "Grid" : "List"}</span>
                    <span className="arrange-results-notice">{saving ? "Saving…" : notice || eventNotice ||
                        (photosByKey.has(activeChapter?.startPhotoKey) ? `Event starts at ${photosByKey.get(activeChapter.startPhotoKey).name}` : "")}</span>
                </div>
            </main>
            {sortMenu && createPortal(<div className="photo-context-backdrop" onMouseDown={() => setSortMenu(null)}
                onKeyDown={event => {if (event.key === "Escape") setSortMenu(null);}}>
                <div ref={sortMenuRef} tabIndex={0} className="library-toolbar-menu arrange-sort-menu" role="menu" aria-label={`Sort ${sortMenu.label}`}
                    style={{left: sortMenu.left, top: sortMenu.top, width: sortMenu.width}}
                    onMouseDown={event => event.stopPropagation()}>
                    {SORT_OPTIONS.filter(option => option.value).map(option =>
                        <ContextMenuRow key={option.value} role="menuitemradio" aria-checked={sortMenu.field === option.value}
                            onClick={() => {
                                sortPhotos(option.value, sortMenu.direction, sortMenu.eventId);
                                setSortMenu(null);
                            }}>{option.label}</ContextMenuRow>)}
                </div>
            </div>, document.body)}
            {contextMenu && <PhotoContextMenu menu={contextMenu} menuRef={contextMenuRef}
                tallMenu events={eventOptions} photoActions={contextPhotoActions(contextMenu.photos)} ready={eventsReady && !saving} decisionForPhoto={decisionForPhoto}
                onClose={() => setContextMenu(null)}
                onMove={id => moveToEvent(id, contextMenu.photos)}
                onNew={async name => {
                    const ok = await runEventEdit(() => onEditEvent("new", "", name, contextMenu.photos), "Photos moved to new event.");
                    if (!ok) throw new Error("Could not create the event.");
                    setSelected(new Set());
                }}
                onDecision={changes => onContextDecision(contextMenu.photos, changes)} />}
        </section>
    );
}
