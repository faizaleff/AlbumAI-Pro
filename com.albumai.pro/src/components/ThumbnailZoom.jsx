import React, { useCallback, useEffect, useRef } from "react";

export function thumbnailZoomState(value, maxSize = 172) {
    const step = Math.max(0, Math.min(maxSize - 123, Math.round(Number(value) || 0)));
    return {viewMode:step === 0 ? "list" : "icons", thumbnailSize:124 + Math.max(0, step - 1)};
}
export function thumbnailZoomValue(viewMode, size, maxSize = 172) {
    return viewMode === "list" ? 0 : Math.max(1, Math.min(maxSize - 123, Number(size) - 123));
}

export function useThumbnailZoomMotion(view, onFrame, onSettled, scope) {
    const rendered = useRef(view), target = useRef(null), timer = useRef(null);
    const publish = useRef(onFrame), settled = useRef(onSettled);
    rendered.current = view;
    publish.current = onFrame;
    settled.current = onSettled;
    useEffect(() => () => {
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = null;
        target.current = null;
    }, [scope]);

    return useCallback((next, persist = false) => {
        target.current = {view: next, persist};
        if (timer.current !== null) return;
        const frame = () => {
            timer.current = null;
            const {view: desired, persist: shouldPersist} = target.current;
            const current = rendered.current;
            const delta = desired.thumbnailSize - current.thumbnailSize;
            const size = desired.viewMode !== "icons" ? current.thumbnailSize :
                current.viewMode !== "icons" || Math.abs(delta) <= 2 ? desired.thumbnailSize :
                    current.thumbnailSize + Math.sign(delta) * Math.ceil(Math.abs(delta) * .36);
            const applied = {viewMode: desired.viewMode, thumbnailSize: size};
            if (applied.viewMode !== current.viewMode || size !== current.thumbnailSize) {
                rendered.current = applied;
                publish.current(applied);
            }
            if (desired.viewMode === "icons" && size !== desired.thumbnailSize) {
                timer.current = setTimeout(frame, 24);
            } else if (shouldPersist) {
                settled.current?.(applied);
            }
        };
        timer.current = setTimeout(frame, 16);
    }, []);
}

export default function ThumbnailZoom({viewMode, size, onChange, detailedList = false, label = "Library zoom", maxSize = 172, wheelZoom = false}) {
    const track = useRef(null), cleanup = useRef(null), callback = useRef(onChange);
    callback.current = onChange;
    const maximum = maxSize - 123 + Number(detailedList);
    const value = detailedList && viewMode === "details" ? 0 :
        thumbnailZoomValue(viewMode, size, maxSize) + Number(detailedList);
    const percentage = value / maximum * 100;
    const stateAt = step => detailedList && step === 0
        ? {viewMode: "details", thumbnailSize: 124}
        : thumbnailZoomState(step - Number(detailedList), maxSize);
    useEffect(() => () => cleanup.current?.(), []);
    const start = event => {
        if (event.button != null && event.button !== 0) return;
        event.preventDefault(); event.stopPropagation(); track.current.focus();
        cleanup.current?.();
        const rect = track.current.getBoundingClientRect();
        let last = stateAt(value);
        const update = (pointer, persist) => {
            const ratio = Math.max(0, Math.min(1, (pointer.clientX - rect.left) / Math.max(1, rect.width)));
            const step = Math.round(ratio * maximum);
            last = stateAt(step);
            callback.current(last, persist);
        };
        const move = pointer => { pointer.preventDefault(); update(pointer, false); };
        const finish = pointer => { update(pointer, true); cleanup.current?.(); };
        const blur = () => {
            callback.current(last, true);
            cleanup.current?.();
        };
        cleanup.current = () => {
            document.removeEventListener("mousemove", move, true);
            document.removeEventListener("mouseup", finish, true);
            window.removeEventListener("blur", blur);
            cleanup.current = null;
        };
        document.addEventListener("mousemove", move, true);
        document.addEventListener("mouseup", finish, true);
        window.addEventListener("blur", blur);
        update(event, false);
    };
    return <div className="photo-thumbnail-zoom">
        <span aria-hidden="true">−</span>
        <div ref={track} className="photo-thumbnail-zoom-track" role="slider" tabIndex={0}
            aria-label={label} aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={value}
            aria-valuetext={detailedList && value === 0 ? "Detailed list" : stateAt(value).viewMode === "list" ? "List view" :
                detailedList ? `Thumbnail size ${Math.round(percentage)}%` : `Thumbnails ${stateAt(value).thumbnailSize} pixels`}
            onMouseDown={start} onWheel={wheelZoom ? event => {
                if (!event.deltaY) return;
                event.preventDefault();
                event.stopPropagation();
                callback.current(stateAt(Math.max(0, Math.min(maximum, value + (event.deltaY < 0 ? 8 : -8)))), true);
            } : undefined} onKeyDown={event => {
                const steps = {ArrowLeft:-1, ArrowDown:-1, ArrowRight:1, ArrowUp:1, PageDown:-8, PageUp:8};
                if (!(event.key in steps) && !["Home", "End"].includes(event.key)) return;
                event.preventDefault(); event.stopPropagation();
                callback.current(stateAt(Math.max(0, Math.min(maximum, event.key === "Home" ? 0 : event.key === "End" ? maximum : value + steps[event.key]))), true);
            }}>
            <div className="photo-thumbnail-zoom-rail" />
            <div className="photo-thumbnail-zoom-fill" style={{width:`${percentage}%`}} />
            <div className="photo-thumbnail-zoom-thumb" style={{left:`${percentage}%`}} />
        </div>
        <span aria-hidden="true">+</span>
    </div>;
}
