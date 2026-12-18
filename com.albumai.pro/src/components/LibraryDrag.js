// UXP does not reliably provide native drag images or CSS animation. Keep this
// gesture local to the Library and animate numeric geometry on a short timer.
// The controller owns only feedback; the caller owns membership and persistence.
export function libraryDragPhotos(photos, selectedIds, id) {
    const photo = photos.find(item => String(item.id) === String(id));
    return !photo ? [] : selectedIds.has(photo.id)
        ? photos.filter(item => selectedIds.has(item.id)) : [photo];
}

const inside = (point, rect) => rect.width > 0 && rect.height > 0 &&
    point.x >= rect.left && point.x <= rect.right &&
    point.y >= rect.top && point.y <= rect.bottom;
const ease = value => 1 - Math.pow(1 - Math.min(1, Math.max(0, value)), 3);
const stop = event => { event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation?.(); };

export function bindLibraryDrag(root, options, {
    doc = document, host = window, clock = Date.now,
    later = setTimeout, cancelTimer = clearTimeout
} = {}) {
    let gesture = null, timer = null, hold = null, suppressClick = false;
    let disposed = false;
    const resetTarget = target => {
        if (!target) return;
        target.node.removeAttribute("data-drag-over");
        if (options.sequence) {
            for (const { node, original } of target.moves || []) Object.assign(node.style, original);
            for (const { node, visibility } of target.lifted || []) node.style.visibility = visibility;
            target.placeholders?.forEach(node => node.remove());
        } else {
            target.node.style.left = "";
        }
    };
    const clear = () => {
        cancelTimer(timer); cancelTimer(hold); timer = hold = null;
        const previous = gesture;
        gesture = null;
        if (!previous) return;
        resetTarget(previous.target);
        previous.nodes?.forEach(node => node.classList.remove("is-library-drag-source"));
        previous.sources?.forEach(source => options.releaseSource(source));
        previous.ghost?.remove();
        root.classList.remove("is-library-dragging");
    };
    const targets = () => Array.from(root.querySelectorAll(options.sequence ? "[data-pid]" : options.albumSlots ? "[data-album-slot]" : "[data-library-event]"));
    const targetId = node => node.getAttribute(options.sequence ? "data-pid" : options.albumSlots ? "data-album-slot" : "data-library-event");
    const scrollArea = () => root.querySelector(options.sequence ? ".photo-browser-viewport" : ".photo-library-sidebar");
    const findTarget = state => {
        if (options.eventTargets) {
            for (const node of root.querySelectorAll("[data-library-event]")) {
                const id = node.getAttribute("data-library-event");
                const rect = node.getBoundingClientRect();
                if (node.getAttribute("data-drop-ready") !== "true" || !inside(state.point, rect)) continue;
                if (state.kind === "event" && id === state.id) return null;
                return {node, id, eventTarget: true, mode: state.kind === "photos" ? "photos"
                    : state.point.y > rect.top + rect.height / 2 ? "after" : "before"};
            }
            if (state.kind === "event") return null;
        }
        if (options.albumSlots) {
            for (const node of root.querySelectorAll("[data-album-slot]")) {
                const id = node.getAttribute("data-album-slot");
                const visible = node.closest(".album-selects-slots");
                if (visible && !inside(state.point, visible.getBoundingClientRect())) continue;
                if ((id === "important" || id === "couplePortraits" || state.photos.length === 1) &&
                    inside(state.point, node.getBoundingClientRect())) {
                    return { node, id, mode: "photos", albumSlot: true };
                }
            }
        }
        if (options.reorderEnabled && !options.reorderEnabled()) return null;
        const sidebar = scrollArea();
        if (!sidebar || !inside(state.point, sidebar.getBoundingClientRect())) return null;
        if (options.sequence) {
            const scrollTop = sidebar.scrollTop;
            if (!state.slots || state.slotScroll !== scrollTop ||
                state.slotWidth !== sidebar.clientWidth || state.slotHeight !== sidebar.clientHeight) {
                // Measure the original positions, not the animated cards.
                resetTarget(state.target);
                state.target = null;
                state.slots = targets().map(node => ({node, id: targetId(node), rect: node.getBoundingClientRect(),
                    left: node.style.left || "0px", top: node.style.top || "0px",
                    width: node.style.width || "100%", height: node.style.height || "0px"}))
                    .filter(slot => !options.acceptSequenceTarget || options.acceptSequenceTarget(state, slot.id));
                state.slotScroll = scrollTop;
                state.slotWidth = sidebar.clientWidth;
                state.slotHeight = sidebar.clientHeight;
            }
            // Keep the insertion point stable when the pointer enters the visible gap.
            if (state.target?.slots === state.slots && state.target.gapRects?.some(rect => inside(state.point, rect))) {
                return state.target;
            }
            let closest = null;
            let distance = Infinity;
            for (const slot of state.slots) {
                if (state.dragIds.has(slot.id) || !root.contains(slot.node)) continue;
                const {rect} = slot;
                const dx = Math.max(rect.left - state.point.x, state.point.x - rect.right, 0);
                const dy = Math.max(rect.top - state.point.y, state.point.y - rect.bottom, 0);
                const score = dx + dy * 2;
                if (dx > 12 || dy > 9 || score >= distance) continue;
                closest = slot;
                distance = score;
            }
            if (!closest) return null;
            const {node, id, rect} = closest;
            const before = node.closest?.(".photo-list-row")
                ? state.point.y < rect.top + rect.height / 2 : state.point.x < rect.left + rect.width / 2;
            const mode = before ? "before" : "after";
            const retained = state.slots.filter(slot => !state.dragIds.has(slot.id));
            const insertion = retained.indexOf(closest) + Number(!before);
            if (state.target?.slots === state.slots && state.target.insertion === insertion) return state.target;
            return {node, id, mode, slots: state.slots, insertion};
        }
        for (const node of targets()) {
            const id = targetId(node);
            const rect = node.getBoundingClientRect();
            if (node.getAttribute("data-drop-ready") !== "true" || !inside(state.point, rect)) continue;
            if (state.kind === "event" && (state.id === id || id === "new-event")) continue;
            return { node, id, mode: state.kind === "photos" ? "photos"
                : state.point.y > rect.top + rect.height / 2 ? "after" : "before" };
        }
        return null;
    };
    const openSequenceSlot = (state, target, previousPositions) => {
        const slots = target.slots;
        const targetIndex = slots.findIndex(slot => slot.node === target.node);
        if (targetIndex < 0) return;
        const lifted = slots.filter(slot => state.dragIds.has(slot.id));
        if (!lifted.length) {
            target.node.setAttribute("data-drag-over", target.mode);
            return;
        }
        const retained = slots.filter(slot => !state.dragIds.has(slot.id));
        const insertion = target.insertion;
        const arranged = [...retained.slice(0, insertion), ...lifted, ...retained.slice(insertion)];
        target.moves = [];
        target.lifted = [];
        target.placeholders = [];
        target.gapRects = [];
        arranged.forEach((from, index) => {
            const to = slots[index];
            const node = from.node;
            if (state.dragIds.has(from.id)) {
                target.lifted.push({node, visibility: node.style.visibility || ""});
                node.style.visibility = "hidden";
                const canvas = to.node.parentNode || to.node.parent;
                if (!canvas) return;
                const placeholder = doc.createElement("div");
                placeholder.className = "photo-sequence-drop-slot";
                placeholder.setAttribute("aria-hidden", "true");
                Object.assign(placeholder.style, {
                    left: to.left, top: to.top, width: to.width, height: to.height, right: "auto", bottom: "auto"
                });
                canvas.appendChild(placeholder);
                target.placeholders.push(placeholder);
                target.gapRects.push(to.rect);
            } else if (from !== to || previousPositions.has(node)) {
                const original = {left: node.style.left || "", top: node.style.top || "", zIndex: node.style.zIndex || ""};
                node.style.zIndex = "1";
                const left = parseFloat(original.left) || 0, top = parseFloat(original.top) || 0;
                const previous = previousPositions.get(node) || {left, top};
                node.style.left = `${previous.left}px`;
                node.style.top = `${previous.top}px`;
                target.moves.push({node, original, left: previous.left, top: previous.top,
                    dx: left + to.rect.left - from.rect.left - previous.left,
                    dy: top + to.rect.top - from.rect.top - previous.top});
            }
        });
    };

    const tick = () => {
        const state = gesture;
        if (!state?.ghost) return;
        const elapsed = clock() - state.started;
        if (state.phase === "dragging") {
            // Scroll the actual sidebar, including when the pointer is held at an edge.
            const sidebar = scrollArea();
            const rect = sidebar?.getBoundingClientRect();
            if (rect && inside(state.point, rect)) {
                const step = state.point.y < rect.top + 26 ? -7 : state.point.y > rect.bottom - 26 ? 7 : 0;
                if (step) sidebar.scrollTop += step;
            }
            const target = findTarget(state);
            if (target?.id !== state.target?.id || target?.mode !== state.target?.mode || target?.node !== state.target?.node || target?.slots !== state.target?.slots) {
                const previousPositions = new Map((state.target?.moves || []).map(({node}) => [node, {
                    left: parseFloat(node.style.left) || 0, top: parseFloat(node.style.top) || 0
                }]));
                resetTarget(state.target); state.target = target; state.targetAt = clock();
                state.gapComplete = false;
                if (target?.albumSlot || target?.eventTarget) target.node.setAttribute("data-drag-over", target.mode);
                else if (options.sequence && target) openSequenceSlot(state, target, previousPositions);
            }
            if (target) {
                const age = clock() - state.targetAt;
                const gapDuration = options.sequence ? 190 : 130;
                const progress = ease(age / gapDuration);
                if (options.sequence) {
                    // Move the cards, keeping the hit rectangles stationary.
                    if (!state.gapComplete) {
                        for (const { node, left, top, dx, dy } of state.target?.moves || []) {
                            node.style.left = `${left + dx * progress}px`;
                            node.style.top = `${top + dy * progress}px`;
                        }
                        state.gapComplete = age >= gapDuration;
                    }
                } else {
                    target.node.setAttribute("data-drag-over", target.mode);
                    if (!options.albumSlots) target.node.style.left = `${-3 * progress}px`;
                }
                // Reorder markers must not change row height or sidebar scroll extent.
            }
            const label = state.kind === "event" ? state.title
                : target?.slots ? `Drop here · ${state.title}`
                    : target ? `+ Move ${state.photos.length} here` : state.title;
            if (state.label.textContent !== label) state.label.textContent = label;
        }
        const progress = state.phase === "landing" ? ease(elapsed / 180) : 0;
        const lift = ease(elapsed / (options.sequence ? 75 : 140));
        const centered = options.sequence && state.kind === "photos";
        const width = state.kind === "event" ? 170 : centered ? 72 : 100;
        const height = state.kind === "event" ? 36 : 80;
        const body = state.bodyRect || doc.body.getBoundingClientRect();
        const x = centered ? state.point.x : Math.max(body.left, Math.min(state.point.x + 14, body.right - width - 16));
        const y = centered ? state.point.y : Math.max(body.top, Math.min(state.point.y - 12 - lift * 5, body.bottom - height - 24));
        const ghostWidth = width * (0.94 + 0.06 * lift) * (1 - 0.65 * progress);
        const ghostHeight = height * (1 - 0.65 * progress);
        const left = x + ((state.destination?.x ?? x) - x) * progress - (centered ? ghostWidth / 2 : 0);
        const top = y + ((state.destination?.y ?? y) - y) * progress - (centered ? ghostHeight / 2 : 0);
        const ghostStyle = state.ghost.style;
        if (left !== state.lastLeft) ghostStyle.left = `${left}px`;
        if (top !== state.lastTop) ghostStyle.top = `${top}px`;
        state.lastLeft = left;
        state.lastTop = top;
        if (lift !== state.lastLift || progress !== state.lastProgress) {
            ghostStyle.width = `${ghostWidth}px`;
            ghostStyle.height = `${ghostHeight}px`;
            ghostStyle.opacity = String(1 - progress);
        }
        if (lift !== state.lastLift) {
            state.cards.forEach((card, index) => Object.assign(card.style, {
                left: `${index * (centered ? 9 - 3 * lift : 12 - 7 * lift)}px`, top: `${index * (centered ? 7 - 2 * lift : 10 - 6 * lift)}px`
            }));
        }
        state.lastLift = lift;
        state.lastProgress = progress;
        if (state.phase === "landing" && elapsed >= 180) { clear(); return; }
        timer = later(tick, 16);
    };
    const activate = () => {
        const state = gesture;
        if (!state || state.ghost) return;
        cancelTimer(hold);
        suppressClick = true;
        state.phase = "dragging"; state.started = clock();
        state.cards = []; state.sources = [];
        if (options.sequence) {
            state.bodyRect = doc.body.getBoundingClientRect();
            state.dragIds = new Set(state.photos.map(photo => String(photo.id)));
        }
        state.nodes = state.kind === "event" ? [state.node]
            : Array.from(root.querySelectorAll("[data-pid]")).filter(node => state.photos.some(photo => String(photo.id) === node.getAttribute("data-pid")));
        state.nodes.forEach(node => node.classList.add("is-library-drag-source"));
        root.classList.add("is-library-dragging");
        const ghost = doc.createElement("div");
        ghost.className = `library-drag-ghost is-${state.kind}${options.sequence && state.kind === "photos" ? " is-sequence" : ""}`;
        ghost.setAttribute("aria-hidden", "true");
        state.ghost = ghost;
        if (state.kind === "photos") {
            // Reuse at most three loaded thumbnails; never request a decode for dragging.
            const samples = [state.photos.find(photo => String(photo.id) === state.id), ...state.photos.filter(photo => String(photo.id) !== state.id)].slice(0, 3);
            samples.reverse().forEach(photo => {
                const card = doc.createElement("div"); card.className = "library-drag-card";
                const node = state.nodes.find(item => item.getAttribute("data-pid") === String(photo.id));
                const source = node?.querySelector("img")?.getAttribute("src") || photo.thumbnail;
                if (source) {
                    options.retainSource(source); state.sources.push(source);
                    const img = doc.createElement("img"); img.setAttribute("src", source); card.appendChild(img);
                }
                ghost.appendChild(card); state.cards.unshift(card);
            });
        }
        const label = doc.createElement("div"); label.className = "library-drag-label";
        label.textContent = state.title; state.label = label; ghost.appendChild(label);
        doc.body.appendChild(ghost);
        tick();
    };
    const down = event => {
        if (gesture?.phase === "saving") return;
        clear(); suppressClick = false;
        if ((event.button != null && event.button !== 0) || !options.enabled() || event.target?.closest?.('input, button, select, [contenteditable="true"]')) return;
        const handle = event.target?.closest?.("[data-event-handle]");
        const node = handle?.closest("[data-library-event]") || event.target?.closest?.("[data-pid]");
        if (!node || !root.contains(node)) return;
        if (!handle && (!event.target?.closest?.(".photo-thumbnail-media, .photo-list-thumbnail") || event.target?.closest?.('[role="button"]'))) return;
        if (handle && node.getAttribute("data-drop-ready") !== "true") return;
        const id = node.getAttribute(handle ? "data-library-event" : "data-pid");
        const photos = handle ? [] : options.photos(id);
        if (!handle && !photos.length) return;
        gesture = { id, photos, node, kind: handle ? "event" : "photos", phase: "armed", sawButtons: event.buttons > 0,
            point: { x: event.clientX, y: event.clientY }, start: { x: event.clientX, y: event.clientY },
            title: handle ? node.getAttribute("data-event-name") : `${photos.length} photo${photos.length === 1 ? "" : "s"}` };
        if (handle) stop(event);
        hold = later(activate, 160);
    };
    const move = event => {
        const state = gesture;
        if (!state || !["armed", "dragging"].includes(state.phase)) return;
        // A lost mouseup must not leave a lifted item attached to the cursor.
        if (state.sawButtons && event.buttons === 0) { clear(); return; }
        if (event.buttons > 0) state.sawButtons = true;
        state.point = { x: event.clientX, y: event.clientY };
        if (Math.hypot(state.point.x - state.start.x, state.point.y - state.start.y) >= 5) activate();
        if (state.ghost) stop(event);
    };
    const up = event => {
        const state = gesture;
        if (!state || state.phase === "saving" || state.phase === "landing") return;
        if (!state.ghost) { clear(); return; }
        stop(event);
        state.point = { x: event.clientX, y: event.clientY };
        const target = findTarget(state);
        if (!target || !options.enabled()) { clear(); return; }
        resetTarget(state.target); state.target = target;
        state.phase = "saving";
        if (state.kind === "photos") state.label.textContent = "Saving…";
        Promise.resolve().then(() => {
            if (disposed || gesture !== state) return;
            return options.commit(state, target);
        }).then(result => {
            if (disposed || gesture !== state) return;
            if (result === false) { clear(); return; }
            // Locate by stable ID again: saving may have reordered or replaced rows.
            const attribute = target.albumSlot ? "data-album-slot" : target.eventTarget ? "data-library-event" : null;
            const node = attribute
                ? Array.from(root.querySelectorAll(`[${attribute}]`)).find(item => item.getAttribute(attribute) === target.id)
                : targets().find(item => targetId(item) === (options.sequence ? state.id : target.id));
            const rect = node?.getBoundingClientRect();
            state.destination = rect ? { x: rect.left + rect.width / 2,
                y: rect.top + (options.sequence && state.kind === "photos" ? rect.height / 2 : 0) } : null;
            state.phase = "landing"; state.started = clock();
            state.label.textContent = state.kind === "event" ? state.title : target.albumSlot ? "Assigned" : options.sequence ? "Moved" : "Added";
            if (node) { state.target = { node }; node.setAttribute("data-drag-over", "added"); }
        }).catch(error => {
            if (disposed || gesture !== state) return;
            clear(); options.onError(error);
        });
    };
    const key = event => {
        if (!gesture) return;
        if (event.key === "Escape" || event.key === "Esc" || event.keyCode === 27) {
            stop(event);
            if (gesture.phase !== "saving") clear();
        } else if (gesture.ghost) stop(event);
    };
    const click = event => { if (suppressClick) { stop(event); if (!gesture) suppressClick = false; } };
    const nativeDrag = event => { if (gesture) { stop(event); activate(); } };
    const blur = () => { if (gesture?.phase !== "saving") clear(); };
    const bindings = [[root, "mousedown", down], [doc, "mousemove", move], [doc, "mouseup", up],
        [doc, "keydown", key], [root, "click", click], [root, "dragstart", nativeDrag], [root, "drop", event => { if (gesture) { stop(event); up(event); } }], [host, "blur", blur]];
    bindings.forEach(([node, type, listener]) => node.addEventListener(type, listener, true));
    return () => {
        disposed = true; clear();
        bindings.forEach(([node, type, listener]) => node.removeEventListener(type, listener, true));
    };
}
