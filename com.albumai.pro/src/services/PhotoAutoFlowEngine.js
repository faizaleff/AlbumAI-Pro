import {
    groupPhotosByBurst,
    groupPhotosByEvent
} from "./PhotoGroupingEngine";
import { computeOptimalCropFocus } from "./PhotoFaceDetectionEngine";
import { CullingStatus } from "./PhotoCullingService";

export const AutoFlowStrategy = Object.freeze({
    LIBRARY_ORDER: "LIBRARY_ORDER",
    CHRONOLOGICAL_BURST: "CHRONOLOGICAL_BURST",
    HERO_DYNAMIC: "HERO_DYNAMIC",
    BALANCED: "BALANCED"
});

export const PhotoSourceMode = Object.freeze({
    KEPT_ONLY: "KEPT_ONLY",
    SELECTED_ONLY: "SELECTED_ONLY",
    ALL_PHOTOS: "ALL_PHOTOS"
});

function getPhotoTimestamp(photo) {
    if (!photo) return 0;
    const candidates = [
        photo.metadata?.dateTaken,
        photo.metadata?.dateTimeOriginal,
        photo.dateTaken,
        photo.dateModified,
        photo.modified,
        photo.created,
        photo.lastModified
    ];
    for (const val of candidates) {
        if (typeof val === "number" && Number.isFinite(val) && val > 0) {
            return val;
        }
        if (typeof val === "string" && val.trim().length > 0) {
            const parsed = new Date(val).getTime();
            if (Number.isFinite(parsed) && parsed > 0) {
                return parsed;
            }
        }
    }
    return 0;
}

function getPhotoQualityScore(photo) {
    if (!photo) return 0;
    return photo.aiAnalysis?.aggregate?.rankScore || photo.quality?.rankScore || photo.rating || 0;
}

function isPortraitPhoto(photo) {
    const width = photo.metadata?.width || photo.width;
    const height = photo.metadata?.height || photo.height;
    if (width && height) {
        return height > width;
    }
    return false;
}

function isPhotoKept(photo) {
    const status = photo?.culling?.status;
    return status === CullingStatus.KEEP || status === "KEPT" || status === "KEEP";
}

function isPhotoRejected(photo) {
    const status = photo?.culling?.status;
    return status === CullingStatus.REJECT || status === "REJECT" || status === "REJECTED";
}

/**
 * Filter photos according to source mode
 */
export function filterPhotosForAutoFlow(photos = [], mode = PhotoSourceMode.KEPT_ONLY, selectedPhotoIds = new Set()) {
    if (!Array.isArray(photos) || photos.length === 0) return [];

    switch (mode) {
        case PhotoSourceMode.SELECTED_ONLY: {
            const idSet = selectedPhotoIds instanceof Set ? selectedPhotoIds : new Set(selectedPhotoIds);
            return photos.filter(p => idSet.has(p.id));
        }

        case PhotoSourceMode.KEPT_ONLY: {
            const kept = photos.filter(isPhotoKept);
            if (kept.length > 0) return kept;
            // Fallback to non-rejected if no photos explicitly marked kept
            return photos.filter(p => !isPhotoRejected(p));
        }

        case PhotoSourceMode.ALL_PHOTOS:
        default:
            return photos.filter(p => !isPhotoRejected(p));
    }
}

/**
 * Compute the actual usable smart object slot capacity for a template
 */
export function getTemplateSlotCapacity(template) {
    if (!template) return 0;
    if (Array.isArray(template.smartObjects) && template.smartObjects.length > 0) {
        return template.smartObjects.filter(slot => slot && (slot.layerId != null || slot.id != null)).length;
    }
    if (Number.isInteger(template.slotCount) && template.slotCount > 0) {
        return template.slotCount;
    }
    return 0;
}

/**
 * Select best available template matching target slot count with visual diversity
 */
export function selectBestTemplate(templates = [], targetSlotCount = 2, previousTemplateId = null) {
    if (!Array.isArray(templates) || templates.length === 0) return null;

    // Filter templates with valid IDs
    const valid = templates.filter(t => t && t.id);
    if (valid.length === 0) return null;

    // Exact matches
    const exactMatches = valid.filter(t => getTemplateSlotCapacity(t) === targetSlotCount);
    if (exactMatches.length > 0) {
        if (exactMatches.length === 1 || !previousTemplateId) {
            return exactMatches[0];
        }
        // Pick one different from previous for visual variety
        const different = exactMatches.find(t => t.id !== previousTemplateId);
        return different || exactMatches[0];
    }

    // Closest match
    let closest = valid[0];
    let minDiff = Math.abs(getTemplateSlotCapacity(closest) - targetSlotCount);

    for (let i = 1; i < valid.length; i++) {
        const diff = Math.abs(getTemplateSlotCapacity(valid[i]) - targetSlotCount);
        if (diff < minDiff) {
            minDiff = diff;
            closest = valid[i];
        }
    }

    return closest;
}

/**
 * Assign a chunk of photos to template slots
 */
export function assignPhotosToTemplateSlots(photos = [], template = null, preserveOrder = false) {
    if (!template || !Array.isArray(photos) || photos.length === 0) {
        return [];
    }

    const smartObjects = Array.isArray(template.smartObjects) && template.smartObjects.length > 0
        ? template.smartObjects.filter(slot => slot && (slot.layerId != null || slot.id != null))
        : [];

    if (smartObjects.length === 0) {
        return [];
    }

    // Sort photos: prioritize highest quality photo for the first/hero slot
    const sortedPhotos = preserveOrder ? photos : [...photos].sort((a, b) => getPhotoQualityScore(b) - getPhotoQualityScore(a));

    const assignments = [];
    const count = Math.min(sortedPhotos.length, smartObjects.length);

    for (let i = 0; i < count; i++) {
        const photo = sortedPhotos[i];
        const slot = smartObjects[i];
        const slotId = slot.layerId ?? slot.id ?? (i + 1);
        const isPortrait = isPortraitPhoto(photo);
        const photoWidth = photo.metadata?.width || photo.width || (isPortrait ? 3000 : 4000);
        const photoHeight = photo.metadata?.height || photo.height || (isPortrait ? 4000 : 3000);
        const faceFocus = computeOptimalCropFocus(
            photo.faces || photo.aiAnalysis?.faces || [],
            photoWidth,
            photoHeight
        );
        const cropFocus = faceFocus.cropFocus || (isPortrait ? "top" : "center");

        assignments.push(Object.freeze({
            slotId,
            photoId: photo.id,
            cropFocus
        }));
    }

    return Object.freeze(assignments);
}

function orderedImportantPlan(photos, templates, importantIds, limit) {
    const available = templates.map(template => {
        const slots = template.smartObjects.filter(slot => slot && (slot.layerId != null || slot.id != null));
        const areas = slots.map(({ bounds }) => {
            const width = Number(bounds?.right) - Number(bounds?.left);
            const height = Number(bounds?.bottom) - Number(bounds?.top);
            return width > 0 && height > 0 ? width * height : 0;
        });
        const total = areas.reduce((sum, area) => sum + area, 0);
        return { template, capacity: slots.length, weights: areas.map(area =>
            total ? area / total : 1 / slots.length) };
    });
    const bounded = available.filter(item => item.capacity <= limit);
    const candidates = bounded.length ? bounded : available;
    const plans = new Array(photos.length + 1);
    plans[photos.length] = { empty: 0, weight: 0, sheets: 0 };
    for (let i = photos.length - 1; i >= 0; i--) {
        for (const item of candidates) {
            const count = Math.min(item.capacity, photos.length - i);
            const suffix = plans[i + count];
            let weight = suffix.weight;
            for (let j = 0; j < count; j++) {
                if (importantIds.has(String(photos[i + j].id))) weight += item.weights[j];
            }
            const next = { template: item.template, count, weight,
                empty: suffix.empty + item.capacity - count, sheets: suffix.sheets + 1 };
            const best = plans[i];
            if (!best || next.empty < best.empty || (next.empty === best.empty &&
                (next.weight > best.weight + 1e-8 ||
                    (Math.abs(next.weight - best.weight) < 1e-8 && next.sheets < best.sheets)))) {
                plans[i] = next;
            }
        }
    }
    return plans;
}

export const ARRANGE_TRIAL_RULES = Object.freeze([
    "Keep the saved photo sequence and keep Box, Cover, First Half and Last Half in their own pages.",
    "Fill every main spread. Single-photo and panoramic spreads are off in this trial.",
    "Use 2–5 photos on a portrait spread, aiming for 4. Combine 5 plus a leftover photo into 6 when a suitable PSD is available.",
    "Give 5★ a half-sheet slot and marked 4★ group photos a quarter-sheet slot.",
    "Below a quarter-sheet group photo, prefer two landscape slots or three to four portrait slots for photos rated 3★ or lower.",
    "Match photo orientation and use a dedicated Couple Portraits PSD when it fits. Read the current PSD slot sizes."
]);

function photoAspect(photo) {
    const width = Number(photo?.metadata?.width || photo?.width);
    const height = Number(photo?.metadata?.height || photo?.height);
    return width > 0 && height > 0 ? width / height : 0;
}

function orientationMismatch(photo, slot) {
    return (photo < 0.9 && slot > 1.1 && photo > 0) ||
        (photo > 1.1 && slot < 0.9 && slot > 0);
}

export function selectSpecialPageTemplate(photo, templates, preferredId) {
    const candidates = templates.filter(template => template.smartObjects?.length === 1);
    const preferred = candidates.find(template => template.id === preferredId);
    if (preferred) return preferred;
    const aspect = photoAspect(photo);
    const score = template => {
        const {left, right, top, bottom} = template.smartObjects[0].bounds || {};
        const slot = (right - left) / (bottom - top);
        if (!aspect || !Number.isFinite(slot) || slot <= 0) return Infinity;
        return Number(orientationMismatch(aspect, slot)) * 1000 + Math.abs(Math.log(slot / aspect));
    };
    return candidates.reduce((best, candidate) => !best || score(candidate) < score(best) ? candidate : best, null);
}

function layoutSignature(slots, layout, template) {
    if (!(template.width > 0 && template.height > 0)) return template.id;
    const overrides = new Map(layout.map(item => [item.id, item]));
    return slots.map(({slot}) => {
        const override = overrides.get(String(slot.layerId ?? slot.id));
        const {left, top, right, bottom} = slot.bounds || {};
        const bounds = override || {
            x: left / template.width, y: top / template.height,
            width: (right - left) / template.width, height: (bottom - top) / template.height
        };
        return [bounds.x, bounds.y, bounds.width, bounds.height]
            .map(value => Math.round(value * 50)).join(",");
    }).sort().join(";") || template.id;
}

function compareSpreadPlans(left, right, adaptTemplates, trial, precedingLayout = null) {
    const repeatCost = plan => 2 * (plan.repetitions + Number(plan.signature === precedingLayout)) +
        (trial ? plan.shortRepeats + Number(plan.suffix?.signature === precedingLayout) : 0);
    return (left.fallbackCost || 0) - (right.fallbackCost || 0) ||
        left.orientationMismatches - right.orientationMismatches ||
        left.eventCrossings - right.eventCrossings ||
        (trial ? left.groupCost - right.groupCost ||
            left.portraitCost - right.portraitCost : 0) ||
        (adaptTemplates ? left.count - right.count ||
            (trial ? right.heroPairs - left.heroPairs : 0) ||
            right.ratedPairs - left.ratedPairs : 0) ||
        repeatCost(left) - repeatCost(right) ||
        (trial ? left.compactCost - right.compactCost : 0) ||
        left.cropCost - right.cropCost ||
        (adaptTemplates ? left.changes - right.changes : 0) ||
        left.compromises - right.compromises || right.pairs - left.pairs ||
        Math.round((right.weight - left.weight) * 1e8) ||
        Math.round((right.ratingWeight - left.ratingWeight) * 1e8) ||
        left.count - right.count;
}

function groupSlotCost(slots, ratings, groupKinds, template, preferQuarter = false) {
    const canvasArea = template.width * template.height;
    if (!(canvasArea > 0)) return 0;
    return slots.reduce((cost, hero, index) => {
        if (ratings[index] !== 4 || groupKinds[index] !== "group") return cost;
        const quarter = hero.area / canvasArea;
        if (!preferQuarter && (quarter < 0.20 || quarter > 0.30)) return Infinity;
        const underneath = slots.filter((slot, offset) => {
            if (ratings[offset] > 3) return false;
            const top = slot.frame?.y ?? slot.slot.bounds?.top / template.height;
            const bottom = hero.frame
                ? hero.frame.y + hero.frame.height : hero.slot.bounds?.bottom / template.height;
            const onSameSide = (slot.x < template.width / 2) === (hero.x < template.width / 2);
            return onSameSide && top >= bottom - 0.015;
        });
        const portraitStack = (underneath.length === 3 || underneath.length === 4) &&
            underneath.every(slot => slot.aspect < 1);
        const landscapeStack = underneath.length === 2 &&
            underneath.every(slot => slot.aspect >= 1);
        return cost + Math.round(100 * Math.abs(quarter - 0.25)) +
            Number(!portraitStack && !landscapeStack) * 10;
    }, 0);
}

function spreadOrientationMismatch(photo, slot) {
    return (photo > 0 && photo < 0.9 && slot >= 1) || (photo > 1.1 && slot > 0 && slot <= 1);
}

function slotInFrame(slot, frame, template) {
    const {x, y, width, height} = frame;
    const midpoint = x + width / 2;
    return {...slot, frame: {...frame, id: String(slot.slot.layerId ?? slot.slot.id)},
        x: midpoint * template.width, y: y * template.height,
        area: width * template.width * height * template.height,
        aspect: width * template.width / (height * template.height),
        halfSheet: width >= 0.425 && height >= 0.85 && (x + width <= 0.525 || x >= 0.475)};
}

function matchSlotOrientation(slot, aspect, template) {
    if (!spreadOrientationMismatch(aspect, slot.aspect)) return slot;
    if (!(template.width > 0 && template.height > 0)) return slot;
    const {left, right, top, bottom} = slot.slot.bounds;
    const {x, y, width, height} = slot.frame || {
        x: left / template.width, y: top / template.height,
        width: (right - left) / template.width, height: (bottom - top) / template.height
    };
    // Reframe within the same cell, keeping nearby slots and the fold clear.
    const canvasAspect = template.width / template.height;
    const leftEdge = Math.max(0, x);
    const topEdge = Math.max(0, y);
    const usableWidth = Math.min(1, x + width) - leftEdge;
    const usableHeight = Math.min(1, y + height) - topEdge;
    const fittedWidth = Math.min(usableWidth, usableHeight * aspect / canvasAspect);
    const fittedHeight = Math.min(usableHeight, usableWidth * canvasAspect / aspect);
    if (fittedWidth < 0.005 || fittedHeight < 0.005) return slot;
    return slotInFrame(slot, {x: leftEdge + (usableWidth - fittedWidth) / 2,
        y: topEdge + (usableHeight - fittedHeight) / 2, width: fittedWidth, height: fittedHeight}, template);
}

function legacyGroupSpreadVariants(slots, aspects, size, template) {
    const capacity = slots.length;
    if (![7, 8].includes(capacity) || !(template.width > 0 && template.height > 0)) return [];
    if (size < capacity && capacity !== 8) return [];
    const photos = aspects.slice(0, size);
    const splits = capacity === 8 ? [4] : [3, 4].filter(left => {
        const side = left === 3 ? photos.slice(0, left) : photos.slice(left);
        return side.some(aspect => aspect > 0 && aspect < 0.9);
    });
    return splits.flatMap(left => [0, 1, 2].map(style => {
        const frames = [left, capacity - left].flatMap((count, side) => {
            const margin = style === 2 ? 0.03 : 0.015;
            const gap = 0.014;
            const area = 0.5 - 2 * margin;
            const topCount = count === 4 ? 2 : style === 1 ? 2 : 1;
            const rowHeight = style === 0 ? 0.45 : (style === 1 ? 0.53 : 0.37);
            return [topCount, count - topCount].flatMap((columns, row) => {
                const height = row === 0 ? rowHeight : 0.90 - rowHeight;
                const lead = (area - gap) * (style === 1 ? 0.56 : style === 2 ? 0.44 : 0.5);
                return Array.from({length: columns}, (_, col) => ({
                    x: side * 0.5 + margin + (col ? lead + gap : 0),
                    y: 0.04 + (row ? rowHeight + 0.02 : 0),
                    width: columns === 1 ? area : col ? area - gap - lead : lead,
                    height
                }));
            });
        });
        const filled = size === capacity ? frames : [
            ...frames.slice(0, Math.ceil(size / 2)), ...frames.slice(left, left + Math.floor(size / 2))
        ];
        const adjusted = slots.slice(0, size).map((slot, index) => matchSlotOrientation(
            slotInFrame(slot, filled[index], template), photos[index], template));
        const empty = frames.filter(frame => !filled.includes(frame));
        const layout = slots.map((slot, index) => adjusted[index]?.frame || {
            ...slotInFrame(slot, empty[index - size], template).frame, hidden: true
        });
        return {slots: adjusted, layout, cells: filled, emptySlots: capacity - size};
    }));
}

// Recover the larger cell behind a fitted photo in earlier Group Auto Arrange
// layouts, using the same layout variants that created those frames.
export function groupSlotCells(layout, assignments, photos, width, height) {
    if (![7, 8].includes(layout.length) || !(width > 0 && height > 0)) return {};
    const placed = new Map(assignments.map(slot => [String(slot.slotId), slot]));
    const slots = layout.map(frame => ({slot: {layerId: frame.id, bounds: {}}}));
    const aspects = layout.filter(frame => !frame.hidden).map(frame =>
        photoAspect(photos.get(String(placed.get(String(frame.id))?.photoId))));
    const matches = (a, b) => a && b && ["x", "y", "width", "height"].every(key => Math.abs(a[key] - b[key]) < .0005);
    const variant = legacyGroupSpreadVariants(slots, aspects, aspects.length, {width, height}).find(candidate =>
        candidate.layout.every((frame, index) =>
            layout[index].orientationEdited || matches(frame, layout[index]) || matches(candidate.cells[index], layout[index])));
    if (!variant) return {};
    return Object.fromEntries(variant.cells.map((cell, index) => [layout[index].id, cell]));
}

function fitsPortraitSpread(slots, ratings, aspects, width, allowShort) {
    if (slots.length < 2) return false;
    if (slots.some((slot, index) => !slot.area || orientationMismatch(aspects[index], slot.aspect))) return false;
    const pairedHeroes = slots.length === 2 && ratings.every(rating => rating === 5) &&
        aspects.every(aspect => aspect > 1.1) && slots.every(slot => slot.halfSheet && slot.aspect > 1.1) &&
        slots[0].x < width / 2 && slots[1].x > width / 2;
    if (pairedHeroes) return true;
    if (!allowShort && slots.length < 4) return false;
    return slots.every((slot, index) => {
        if (slots.some((other, offset) => ratings[index] >= 4 && ratings[index] > ratings[offset] &&
            slot.area <= other.area)) return false;
        if (ratings[index] !== 5) return true;
        if (aspects[index] >= 0.9 || !aspects[index]) return slot.halfSheet;
        const supporting = ratings.filter((rating, offset) => offset !== index &&
            (slots[offset].x < width / 2) === (slot.x < width / 2));
        return slot.aspect < 0.9 && (supporting.length === 2 && supporting.every(rating => rating === 3) ||
            supporting.length === 3 && supporting.every(rating => rating <= 2));
    });
}

// Use contiguous photo runs and finish every spread with all effective slots filled.
function findCompleteSpreadPlans(photos, templates, importantIds, ratings = new Map(), adaptTemplates = false,
    trial = false, photoKinds = new Map(), eventIds = new Map(), maximumSpreadCount = null, preferMinimum = false, review = null) {
    const countLimited = maximumSpreadCount !== null;
    const comparePlans = (left, right, precedingLayout) =>
        (preferMinimum ? left.count - right.count : 0) ||
        compareSpreadPlans(left, right, adaptTemplates, trial, precedingLayout);
    const candidates = templates.map(template => {
        const slots = (template.smartObjects || []).filter(slot => slot && (slot.layerId != null || slot.id != null))
            .map(slot => {
                const {left, right, top, bottom} = slot.bounds || {};
                const half = template.width / 2;
                const halfSheet = half > 0 && template.height > 0 &&
                    right - left >= half * 0.85 && right - left <= half * 1.05 &&
                    bottom - top >= template.height * 0.85 &&
                    left >= -half * 0.05 && right <= template.width + half * 0.05 &&
                    (right <= half * 1.05 || left >= half * 0.95);
                const usable = right > left && bottom > top;
                return {slot, halfSheet: halfSheet || (review && usable &&
                    (right - left) * (bottom - top) >= half * template.height), x: (left + right) / 2, y: top,
                    area: usable ? (right - left) * (bottom - top) : 0,
                    aspect: usable ? (right - left) / (bottom - top) : 0};
            });
        slots.sort((a, b) => (a.x - b.x) || (a.y - b.y));
        const middle = (Math.min(...slots.map(item => item.slot.bounds?.left)) +
            Math.max(...slots.map(item => item.slot.bounds?.right))) / 2;
        return {template: {...template, smartObjects: slots.map(item => item.slot)}, slots, middle};
    }).filter(candidate => candidate.slots.length);
    const plans = new Array(photos.length + 1);
    const emptyPlan = {
        count: 0, changes: 0, ratedPairs: 0, heroPairs: 0,
        compromises: 0, pairs: 0, weight: 0, ratingWeight: 0,
        orientationMismatches: 0, repetitions: 0, cropCost: 0, compactCost: 0,
        groupCost: 0, portraitCost: 0, shortRepeats: 0, eventCrossings: 0, fallbackCost: 0, signature: ""
    };
    plans[photos.length] = new Map([[0, [emptyPlan]]]);
    const aspects = photos.map(photoAspect);
    const events = photos.map(photo => eventIds.get(String(photo.id)) || "unassigned");
    const kinds = photos.map((photo, index) => photoKinds.get(String(photo.id)) ||
        (aspects[index] > 0 && aspects[index] < 0.9 ? "portrait" : ""));
    const portraitKinds = new Set(["portrait", "bride", "groom", "couple"]);
    const portraitRun = [];
    for (let index = photos.length - 1; index >= 0; index--) {
        portraitRun[index] = portraitKinds.has(kinds[index])
            ? 1 + (kinds[index] === kinds[index + 1] ? portraitRun[index + 1] : 0)
            : 0;
    }
    const locks = review?.locks || [];
    const couple = review?.portrait;
    const startsLandscapePair = new Set();
    if (couple) {
        for (let index = 0; index + 1 < photos.length; index++) {
            if (aspects[index] > 1.1 && aspects[index + 1] > 1.1 &&
                ratings.get(String(photos[index].id)) === 5 && ratings.get(String(photos[index + 1].id)) === 5) {
                startsLandscapePair.add(index);
                index++;
            }
        }
    }
    for (let index = photos.length - 1; index >= 0; index--) {
        const nextLock = locks.find(lock => lock.start + lock.size > index);
        if (nextLock && nextLock.start < index) continue;
        const byCount = new Map();
        const nextPair = couple ? [...startsLandscapePair].find(start => start >= index) : undefined;
        if (couple && !review.fallback && startsLandscapePair.has(index - 1)) continue;
        for (const candidate of candidates) {
            const {template, middle} = candidate;
            const sourceSlots = candidate.slots;
            if (trial && sourceSlots.length < 2) continue;
            if (nextLock?.start === index && template.id !== nextLock.templateId) continue;
            const remaining = photos.length - index;
            let variants = [{slots: sourceSlots, layout: []}];
            if (review?.group) {
                const capacity = sourceSlots.length;
                if (![7, 8].includes(capacity)) continue;
                const sizes = remaining >= capacity ? [capacity] : [];
                if (review.allowEmpty && capacity === 8) {
                    if (remaining < capacity) sizes.push(remaining);
                    // Balance the last two spreads if a full grid would strand a small tail.
                    for (let size = 4; size < capacity; size++) {
                        if (remaining - size >= 4 && remaining - size < capacity) sizes.push(size);
                    }
                }
                variants = sizes.map(size => {
                    const left = sourceSlots.filter(slot => slot.x < template.width / 2);
                    const right = sourceSlots.filter(slot => slot.x >= template.width / 2);
                    const slots = size === capacity ? sourceSlots :
                        [...left.slice(0, Math.ceil(size / 2)), ...right.slice(0, Math.floor(size / 2))];
                    return {slots: slots.length === size ? slots : sourceSlots.slice(0, size),
                        layout: [], emptySlots: capacity - size};
                });
            }
            if (!review?.group && review?.allowEmpty && !nextLock && remaining < sourceSlots.length) {
                for (let offset = 0; offset <= sourceSlots.length - remaining; offset++) {
                    variants.push({slots: sourceSlots.slice(offset, offset + remaining), layout: [],
                        emptySlots: sourceSlots.length - remaining});
                }
            }
            if (!review?.group && trial && template.width > 0 && (couple || kinds.slice(index, index + sourceSlots.length).includes("group"))) {
                const side = slot => Number(slot.x >= template.width / 2);
                const rowOrder = sourceSlots.slice().sort((a, b) => side(a) - side(b) ||
                    (Math.abs(a.y - b.y) > template.height * 0.03 ? a.y - b.y : a.x - b.x));
                variants.push({slots: rowOrder, layout: []});
            }
            if (adaptTemplates && !review && template.width > 0 && template.height > 0) {
                const largest = sourceSlots.reduce((best, slot) => slot.area > best.area ? slot : best);
                const id = item => String(item.slot.layerId ?? item.slot.id);
                const resize = (slot, x, inset) => ({id: id(slot), x: x + inset, y: inset,
                    width: 0.5 - inset * 2, height: 1 - inset * 2});
                const soloHero = ratings.get(String(photos[index].id)) === 5;
                if (!trial && (sourceSlots.length > 1 || (soloHero && !largest.halfSheet))) {
                    const fit = soloHero && !largest.halfSheet;
                    const layout = sourceSlots.filter(slot => slot !== largest).map(slot => ({id: id(slot), deleted: true}));
                    if (fit) layout.push(resize(largest, 0, 0));
                    variants.push({slots: [fit ? {...largest, halfSheet: true, area: template.width * template.height / 2,
                        aspect: template.width / (2 * template.height)} : largest], layout});
                }
                if (sourceSlots.length === 2 && index + 1 < photos.length) {
                    const pairRatings = photos.slice(index, index + 2).map(photo => ratings.get(String(photo.id)) || 0);
                    if (Math.max(...pairRatings) >= 4) {
                        const layout = sourceSlots.map((slot, offset) => resize(slot, offset / 2,
                            pairRatings[offset] < pairRatings[1 - offset] ? 0.04 : 0));
                        variants.push({layout, slots: sourceSlots.map((slot, offset) => ({
                            ...slot, frame: layout[offset], x: (offset + 0.5) * template.width / 2,
                            halfSheet: layout[offset].width === 0.5,
                            area: layout[offset].width * layout[offset].height * template.width * template.height,
                            aspect: layout[offset].width * template.width / (layout[offset].height * template.height)
                        }))});
                    }
                }
            }
            for (const variant of variants) {
                const {slots, layout, emptySlots = 0} = variant;
                const end = index + slots.length;
                if (!review?.fallback && nextPair < end && (nextPair !== index || slots.length !== 2)) continue;
                if (nextLock && (nextLock.start === index ? slots.length !== nextLock.size : end > nextLock.start)) continue;
                const spreadKinds = kinds.slice(index, end);
                const portraitSpread = spreadKinds.length === slots.length &&
                    spreadKinds.every(kind => portraitKinds.has(kind));
                if (trial && !review && portraitSpread && slots.length > 5 &&
                    (slots.length !== 6 || portraitRun[index] !== 6)) continue;
                const nextByCount = plans[index + slots.length];
                if (!nextByCount?.size) continue;
                if (review && (!review.fallback || nextLock?.start === index) &&
                    slots.some((slot, offset) => spreadOrientationMismatch(aspects[index + offset], slot.aspect))) continue;
                const signature = layoutSignature(emptySlots ? sourceSlots : slots, layout, template);
                const slotRatings = slots.map((_, offset) => ratings.get(String(photos[index + offset].id)) || 0);
                if (end > photos.length) continue;
                const groupCost = trial && !review?.group ? groupSlotCost(slots, slotRatings, spreadKinds, template, Boolean(review)) : 0;
                if (!Number.isFinite(groupCost)) continue;
                const invalidPortraitLayout = couple && !fitsPortraitSpread(slots, slotRatings, aspects.slice(index, end),
                    template.width, review.allowShort || (review.reviewedTail?.start === index && end === photos.length &&
                        review.reviewedTail.templateId === template.id));
                const missedHeroes = slots.filter((slot, offset) =>
                    slotRatings[offset] === 5 && (!couple || aspects[index + offset] >= 0.9) && !slot.halfSheet).length;
                const ratingSizeMisses = adaptTemplates && slots.filter((slot, offset) => slotRatings[offset] >= 4 &&
                    slots.some((other, otherOffset) => slotRatings[offset] > slotRatings[otherOffset] &&
                        (review ? slot.area < other.area : slot.area <= other.area))).length;
                if (!review?.fallback && (invalidPortraitLayout || (!couple && missedHeroes) || ratingSizeMisses)) continue;
                const emptyCost = review?.group ? emptySlots ** 2 * 5 : emptySlots ? 60 + emptySlots * 5 : 0;
                const spreadFallbackCost = emptyCost + missedHeroes * 12 +
                    ratingSizeMisses * 5 + Number(invalidPortraitLayout) * 3;
                const important = slots.filter((_, offset) => slotRatings[offset] === 5 ||
                    importantIds.has(String(photos[index + offset].id)));
                const ordinary = slots.filter(item => !important.includes(item));
                const largestOrdinary = Math.max(0, ...ordinary.map(item => item.area));
                const oppositeSides = important.length === 2 && important[0].x < (layout.length ? template.width / 2 : middle) && important[1].x > (layout.length ? template.width / 2 : middle);
                const compromises = important.filter(item => !item.area || item.area < largestOrdinary).length +
                    Math.max(0, important.length - 2) + Number(important.length === 2 && !oppositeSides);
                const totalArea = slots.reduce((sum, item) => sum + item.area, 0);
                const weight = important.length && totalArea
                    ? Math.min(...important.map(item => item.area)) * important.length / totalArea : 0;
                const ratingWeight = slots.reduce((sum, slot, offset) => {
                    const priority = Math.max(0, slotRatings[offset] - 1);
                    return sum + (totalArea ? priority * slot.area / totalArea : 0);
                }, 0);
                let orientationMismatches = 0;
                let cropCost = 0;
                let coveredArea = 0;
                const comparableAreas = new Map();
                slots.forEach((slot, offset) => {
                    const aspect = aspects[index + offset];
                    const mismatch = orientationMismatch(aspect, slot.aspect);
                    coveredArea += mismatch ? slot.area * Math.min(aspect / slot.aspect, slot.aspect / aspect) : slot.area;
                    if (!aspect || !slot.aspect) return;
                    if (mismatch) orientationMismatches++;
                    cropCost += Math.round(100 * Math.abs(Math.log(aspect / slot.aspect)));
                    if (trial && slotRatings[offset] > 0 && slot.area) {
                        const orientation = aspect < 0.9 ? "portrait" : aspect > 1.1 ? "landscape" : "square";
                        const group = `${slotRatings[offset]}:${orientation}`;
                        const areas = comparableAreas.get(group) || [];
                        areas.push(slot.area);
                        comparableAreas.set(group, areas);
                    }
                });
                let compactCost = 0;
                if (trial && template.width > 0 && template.height > 0) {
                    const uncovered = Math.max(0, 1 - coveredArea / (template.width * template.height));
                    const variation = [...comparableAreas.values()].reduce((total, areas) =>
                        total + Math.log(Math.max(...areas) / Math.min(...areas)), 0);
                    compactCost += Math.round(100 * (uncovered ** 2 + 0.45 * variation));
                }
                const arrangedTemplate = {...template, smartObjects: slots.map(item => item.slot)};
                const slotAspects = slots.map(slot => slot.aspect);
                const crossings = new Set(events.slice(index, index + slots.length)).size - 1;
                for (const [suffixCount, suffixPlans] of nextByCount) {
                    if (countLimited && suffixCount >= maximumSpreadCount) continue;
                    const eligibleSuffixes = couple && !review.fallback ? suffixPlans.filter(plan => plan.signature !== signature) : suffixPlans;
                    if (!eligibleSuffixes.length) continue;
                    const suffix = eligibleSuffixes.reduce((best, candidate) =>
                        comparePlans(candidate, best, signature) < 0 ? candidate : best);
                    const next = {
                        template: arrangedTemplate, layout, size: slots.length, slotAspects,
                        fallbackCost: suffix.fallbackCost + (review?.fallback ? spreadFallbackCost : 0),
                        notice: review?.fallback ? [
                            emptySlots && (emptySlots + (emptySlots === 1 ? " slot left empty" : " slots left empty")),
                            missedHeroes && "5-star photo uses the best available slot",
                            ratingSizeMisses && "slot sizes differ from rating priority",
                            invalidPortraitLayout && "Couple Portrait layout adjusted to fit the sequence",
                            orientationMismatches && "Mixed photo orientation",
                            signature === suffix.signature && "layout repeated"
                        ].filter(Boolean).join(" · ") : "",
                        count: suffix.count + 1, changes: suffix.changes + layout.length,
                        ratedPairs: suffix.ratedPairs + Number(slotRatings.includes(5) && slotRatings.includes(4)),
                        heroPairs: suffix.heroPairs + Number(oppositeSides && slotRatings.filter(rating => rating === 5).length === 2),
                        groupCost: suffix.groupCost + groupCost,
                        portraitCost: suffix.portraitCost + (trial && (!review || review.portrait) && portraitSpread
                            ? (slots.length === 6 ? 0 : Math.abs(slots.length - 4)) : 0),
                        compromises: suffix.compromises + compromises,
                        pairs: suffix.pairs + Number(oppositeSides), weight: suffix.weight + weight,
                        ratingWeight: suffix.ratingWeight + ratingWeight,
                        orientationMismatches: suffix.orientationMismatches + orientationMismatches,
                        cropCost: suffix.cropCost + cropCost, compactCost: suffix.compactCost + compactCost, signature,
                        eventCrossings: suffix.eventCrossings + crossings,
                        repetitions: suffix.repetitions + Number(signature === suffix.signature),
                        shortRepeats: suffix.shortRepeats + Number(signature === suffix.suffix?.signature),
                        suffix
                    };
                    const countKey = countLimited ? next.count : 0;
                    if (!byCount.has(countKey)) byCount.set(countKey, new Map());
                    const byLayout = byCount.get(countKey);
                    const prefix = trial ? JSON.stringify([signature, suffix.signature]) : signature;
                    const best = byLayout.get(prefix);
                    if (!best || comparePlans(next, best) < 0) byLayout.set(prefix, next);
                }
            }
        }
        // Retain several first layouts for each feasible count to discourage repetitions.
        plans[index] = new Map([...byCount].map(([count, byLayout]) => [count, [...byLayout.values()]
            .sort((left, right) => comparePlans(left, right))
            .slice(0, trial ? 5 : 2)]));
    }
    if (!plans[0]?.size && !countLimited) {
        const capacities = [...new Set(candidates.map(item => item.slots.length))].sort((a, b) => a - b);
        const needsHalf = photos.some(photo => ratings.get(String(photo.id)) === 5);
        const layoutHint = needsHalf ? " and a half-spread slot at each 5-star photo’s sequence position" : "";
        const noSingleHint = trial ? " This trial needs at least two photos per main spread." : "";
        const groupHint = trial && kinds.some((kind, i) => kind === "group" && ratings.get(String(photos[i].id)) === 4)
            ? " Marked 4-star group photos also need a quarter-sheet slot." : "";
        throw new Error(`Cannot fully arrange ${photos.length} main photos with the current PSDs (${capacities.join(", ") || "no usable"} slots). Add Main Spreads templates with compatible slot counts${layoutHint}.${noSingleHint}${groupHint}`);
    }
    function makeSheets(plan) {
        const sheets = [];
        for (let index = 0; index < photos.length;) {
            const {template, size, layout, slotAspects, notice} = plan;
            const number = sheets.length + 1;
            const assignments = assignPhotosToTemplateSlots(photos.slice(index, index + size), template, true);
            const slots = assignments.map((slot, offset) =>
                !review?.fallback && orientationMismatch(aspects[index + offset], slotAspects[offset])
                    ? {...slot, fitMode: "fit"}
                    : slot);
            sheets.push({id: `Spread_${number}`, label: `Spread ${number}`, templateId: template.id, slots,
                ...(layout.length ? {slotLayout: layout} : {}), ...(notice ? {notice} : {})});
            index += size;
            plan = plan.suffix;
        }
        return sheets;
    }
    return {plans: plans[0], makeSheets};
}

export function arrangeCompleteSpreads(photos, templates, importantIds, ratings, adaptTemplates, trial, photoKinds, eventIds) {
    const {plans, makeSheets} = findCompleteSpreadPlans(photos, templates, importantIds, ratings,
        adaptTemplates, trial, photoKinds, eventIds);
    return makeSheets(plans.values().next().value[0]);
}

// Allocate the requested count across already-separated event and portrait sections.
export function arrangeSpreadsAtCount(sections, target, importantIds, ratings, trial, photoKinds, eventIds) {
    function countError(closest) {
        const minimum = sections.reduce((total, section) => {
            try {
                const {plans} = findCompleteSpreadPlans(section.photos, section.templates, importantIds,
                    ratings, true, trial, photoKinds, eventIds, null, true);
                return total + plans.values().next().value[0].count;
            } catch (error) {
                throw new Error(`${section.label} could not be arranged. ${error.message}`);
            }
        }, 0);
        const hint = minimum > target ? ` The minimum possible is ${minimum} spreads.`
            : closest ? ` The nearest tested count below it is ${closest}.` : "";
        return new Error(`Could not make exactly ${target} spreads with the selected rules and PSDs.${hint}`);
    }
    const metrics = ["orientationMismatches", "eventCrossings", "groupCost", "portraitCost",
        "heroPairs", "ratedPairs", "repetitions", "shortRepeats", "compactCost", "cropCost",
        "changes", "compromises", "pairs", "weight", "ratingWeight"];
    const initial = Object.fromEntries(metrics.map(metric => [metric, 0]));
    let allocations = new Map([[0, {...initial, count: 0, parts: []}]]);
    for (const [index, section] of sections.entries()) {
        const limit = target - (sections.length - 1);
        const {plans, makeSheets} = findCompleteSpreadPlans(section.photos, section.templates, importantIds,
            ratings, true, trial, photoKinds, eventIds, limit);
        if (!plans.size) {
            throw countError(0);
        }
        const next = new Map();
        for (const [used, previous] of allocations) {
            for (const [count, [plan]] of plans) {
                const combined = used + count;
                if (combined + (sections.length - index - 1) > target) continue;
                const score = Object.fromEntries(metrics.map(metric => [metric, previous[metric] + plan[metric]]));
                const candidate = {...score, count: combined, parts: [...previous.parts, {plan, makeSheets}]};
                if (!next.has(combined) || compareSpreadPlans(candidate, next.get(combined), true, trial) < 0) {
                    next.set(combined, candidate);
                }
            }
        }
        allocations = next;
    }
    const result = allocations.get(target);
    if (!result) {
        const closest = Math.max(0, ...allocations.keys());
        throw countError(closest);
    }
    return result.parts.map(({plan, makeSheets}) => makeSheets(plan));
}

// Evaluate each event independently, then allocate the remaining target across unlocked events.
export function reviewAlbumSpreadPlan(events, {target, tolerance = 0, counts, locks, reviewedTails = {}, ratings, importantIds, photoKinds, maxSpreads}) {
    const metrics = ["fallbackCost", "orientationMismatches", "groupCost", "portraitCost", "heroPairs", "ratedPairs",
        "repetitions", "shortRepeats", "compactCost", "cropCost", "compromises", "pairs", "weight", "ratingWeight"];
    const zero = {...Object.fromEntries(metrics.map(key => [key, 0])), count: 0, eventCrossings: 0, changes: 0, parts: []};
    function combine(left, right, parts) {
        return {...zero, ...Object.fromEntries(metrics.map(key => [key, left[key] + right[key]])),
            count: left.count + right.count, parts};
    }
    const better = (a, b) => compareSpreadPlans(a, b, true, true) < 0;
    function keep(bucket, candidate) {
        const old = bucket.get(candidate.count);
        if (!old || better(candidate, old)) bucket.set(candidate.count, candidate);
    }
    const fixedCounts = new Map(Object.entries(counts));
    const rows = events.map(event => {
        let totals = new Map([[0, zero]]);
        for (const lane of event.lanes) {
            if (!lane.templates.length) {
                return {...event, feasible: [], issue: `${lane.label}: no compatible PSDs are registered. Refresh the matching templates.`};
            }
            const laneOptions = {portrait: lane.portrait, group: lane.group, locks: locks[lane.id], reviewedTail: reviewedTails[lane.id]};
            const maximum = Math.min(Math.ceil(lane.photos.length / 2), maxSpreads);
            const planLane = rules => findCompleteSpreadPlans(lane.photos, lane.templates, importantIds,
                ratings, true, true, photoKinds, new Map(), maximum, false, rules);
            let {plans, makeSheets} = planLane(laneOptions);
            if (!plans.size) ({plans, makeSheets} = planLane({...laneOptions, fallback: true}));
            if (!plans.size) ({plans, makeSheets} = planLane({...laneOptions, fallback: true, allowEmpty: true}));
            if (!plans.size) {
                if (lane.portrait) {
                    const laneLocks = locks[lane.id] || [];
                    let tail = {photos: lane.photos, template: null, reason: laneLocks.length ?
                        "Check the locked PSD against the photo sequence and ratings." :
                        `No automatic ${lane.label} layout fits the full sequence. Check the ratings and orientations.`};
                    for (let count = 1; count <= Math.min(3, lane.photos.length); count++) {
                        const cutoff = lane.photos.length - count;
                        if (laneLocks.some(lock => lock.start + lock.size > cutoff)) continue;
                        const prefix = findCompleteSpreadPlans(lane.photos.slice(0, cutoff), lane.templates, importantIds,
                            ratings, true, true, photoKinds, new Map(), maxSpreads, false, {portrait: true, locks: laneLocks});
                        if (!prefix.plans.size) continue;
                        const photos = lane.photos.slice(cutoff);
                        const manual = count > 1 && findCompleteSpreadPlans(photos, lane.templates, importantIds,
                            ratings, true, true, photoKinds, new Map(), 1, false, {portrait: true, allowShort: true});
                        const candidate = manual?.plans?.get(1)?.[0];
                        tail = {photos, laneId: lane.id, start: cutoff, template: candidate?.template, slots: candidate && manual.makeSheets(candidate)[0].slots,
                            reason: "These remaining photos need review. The automatic plan starts at four photos per spread, except for a pair of 5-star landscapes."};
                        break;
                    }
                    return {...event, feasible: [], issue: `Review the ${lane.label} sequence.`, tail};
                }
                const heroes = lane.photos.reduce((positions, photo, index) => {
                    if (ratings.get(String(photo.id)) === 5) positions.push(index + 1);
                    return positions;
                }, []);
                const detail = lane.photos.length === 1 ? "one photo needs another photo in the same section"
                    : locks[lane.id]?.length ? "check the locked PSDs against the photo sequence and ratings"
                    : !lane.templates.length ? "no compatible PSDs are registered for this section"
                    : heroes.length ? "no layout fits this sequence and ratings. Half-spread slots are required at photo positions " +
                        heroes.join(", ")
                    : "no layout fits this sequence. Check PSD slot counts and 4-star slot sizes";
                return {...event, feasible: [], issue: `${lane.label}: ${detail}.`};
            }
            const next = new Map();
            for (const subtotal of totals.values()) for (const [plan] of plans.values()) {
                if (subtotal.count + plan.count <= maxSpreads) {
                    keep(next, combine(subtotal, plan, [...subtotal.parts, {lane, plan, makeSheets}]));
                }
            }
            totals = next;
        }
        const feasible = [...totals.keys()].sort((a, b) => a - b);
        const requested = fixedCounts.get(event.id);
        const best = [...totals.values()].reduce((a, b) => !a || better(b, a) ? b : a, null);
        const issue = !feasible.length ? "This event exceeds the album spread limit."
            : requested && !totals.has(requested)
                ? `${requested} requested. Available counts: ${feasible.join(", ")}.` : "";
        return {...event, feasible, issue, totals, best};
    });
    let allocations = new Map([[0, zero]]);
    for (const row of rows) {
        if (row.issue) continue;
        const requested = fixedCounts.get(row.id);
        const options = requested ? [row.totals.get(requested)] : row.totals.values();
        const next = new Map();
        for (const option of options) for (const subtotal of allocations.values()) {
            if (subtotal.count + option.count <= maxSpreads) keep(next, combine(subtotal, option, [...subtotal.parts, option]));
        }
        allocations = next;
    }
    const hasIssues = rows.some(row => row.issue);
    const bestTotal = [...allocations.values()].reduce((best, plan) => {
        if (!best) return plan;
        if (target && Math.abs(plan.count - target) !== Math.abs(best.count - target)) {
            return Math.abs(plan.count - target) < Math.abs(best.count - target) ? plan : best;
        }
        return better(plan, best) ? plan : best;
    }, null);
    const result = hasIssues ? null : target == null || (bestTotal && Math.abs(bestTotal.count - target) <= tolerance)
        ? bestTotal : null;
    const suggested = result || (hasIssues ? null : bestTotal);
    let cursor = 0;
    return {
        ready: Boolean(result),
        count: suggested?.count ?? null,
        issue: hasIssues ? "Resolve the flagged events before generating spreads."
            : !result && suggested ? `Target ${target}${tolerance ? ` (±${tolerance})` : ""} is unavailable. Closest feasible total: ${suggested.count}.`
            : !result ? "The event plans exceed the album spread limit." : "",
        rows: rows.map(({id, name, photoCount, feasible, issue, best, totals, tail}) => {
            const choice = suggested?.parts[cursor++] || totals?.get(fixedCounts.get(id)) || best;
            return {id, name, photoCount, feasible, issue, tail, lanes: (choice?.parts || []).map(({lane, plan, makeSheets}) => {
                let start = 0;
                return {...lane, spreads: makeSheets(plan).map(sheet => {
                    const size = sheet.slots.length;
                    const {notice, ...savedSheet} = sheet;
                    const spread = {sheet: savedSheet, notice, start, size, photos: lane.photos.slice(start, start + size)};
                    start += size;
                    return spread;
                })};
            })};
        })
    };
}

/**
 * Core Smart Auto-Flow Engine
 */
export function generateAutoFlowSpreads({
    photos = [],
    templates = [],
    options = {}
}) {
    const {
        strategy = AutoFlowStrategy.CHRONOLOGICAL_BURST,
        maxPhotosPerSpread = 3,
        minPhotosPerSpread = 1,
        sheetPrefix = "Spread",
        startIndex = 1,
        eventGapMinutes = 30
    } = options;

    if (!Array.isArray(photos) || photos.length === 0) {
        return Object.freeze({
            success: false,
            reason: "NO_PHOTOS",
            sheets: Object.freeze([]),
            summary: Object.freeze({ totalSheets: 0, totalPhotosPlaced: 0, eventCount: 0 })
        });
    }

    if (!Array.isArray(templates) || templates.length === 0) {
        return Object.freeze({
            success: false,
            reason: "NO_TEMPLATES",
            sheets: Object.freeze([]),
            summary: Object.freeze({ totalSheets: 0, totalPhotosPlaced: 0, eventCount: 0 })
        });
    }

    if (strategy === AutoFlowStrategy.LIBRARY_ORDER) {
        // Consume only the photos actually assigned. A smaller available template
        // must never silently discard the rest of a proposed chunk.
        const usable = templates.filter(template => template?.id &&
            Array.isArray(template.smartObjects) && getTemplateSlotCapacity(template) > 0);
        const sheets = [];
        let cursor = 0;
        const limit = Math.max(1, Math.floor(Number(maxPhotosPerSpread) || 3));
        const importantIds = new Set(Array.from(options.importantPhotoIds || [], String));
        const plan = usable.length && photos.some(photo => importantIds.has(String(photo.id)))
            ? orderedImportantPlan(photos, usable, importantIds, limit) : null;
        while (cursor < photos.length && usable.length) {
            const target = Math.min(limit, photos.length - cursor);
            const fitting = usable.filter(template => getTemplateSlotCapacity(template) <= target);
            const candidates = (fitting.length ? fitting : usable).slice().sort((a, b) =>
                fitting.length ? getTemplateSlotCapacity(b) - getTemplateSlotCapacity(a)
                    : getTemplateSlotCapacity(a) - getTemplateSlotCapacity(b));
            const preferred = plan?.[cursor];
            const template = preferred?.template || (options.templateOrder ? usable[sheets.length % usable.length] : candidates[0]);
            const count = preferred?.count ?? Math.min(options.templateOrder ? photos.length - cursor : target, getTemplateSlotCapacity(template));
            const slots = assignPhotosToTemplateSlots(photos.slice(cursor, cursor + count), template, true);
            const number = startIndex + sheets.length;
            sheets.push(Object.freeze({
                id: `${sheetPrefix}_${number}`.replace(/[^A-Za-z0-9_-]/g, "_"),
                templateId: template.id, label: `Spread ${number}`, slots
            }));
            cursor += slots.length;
        }
        return Object.freeze({
            success: cursor === photos.length,
            reason: cursor === photos.length ? null : "NO_USABLE_TEMPLATES",
            sheets: Object.freeze(sheets),
            summary: Object.freeze({ totalSheets: sheets.length, totalPhotosPlaced: cursor,
                unplacedPhotos: photos.length - cursor, eventCount: 0, strategy })
        });
    }

    const maxTemplateCapacity = Math.max(...templates.map(getTemplateSlotCapacity), 0);
    const effectiveMaxPhotos = maxTemplateCapacity > 0
        ? Math.max(1, Math.min(maxPhotosPerSpread, maxTemplateCapacity))
        : Math.max(1, maxPhotosPerSpread);

    // Sort photos chronologically
    const chronologicalPhotos = [...photos].sort((a, b) => {
        const tA = getPhotoTimestamp(a);
        const tB = getPhotoTimestamp(b);
        if (tA > 0 && tB > 0) return tA - tB;
        return 0;
    });

    // BALANCED DENSITY: Global balanced packing across available template capacity
    // Packs all source photos continuously into chunks of effectiveMaxPhotos without event boundary fragmentation
    if (strategy === AutoFlowStrategy.BALANCED) {
        const generatedSheets = [];
        let sheetNumber = startIndex;
        let previousTemplateId = null;
        let totalPhotosPlaced = 0;

        for (let i = 0; i < chronologicalPhotos.length; i += effectiveMaxPhotos) {
            const chunk = chronologicalPhotos.slice(i, i + effectiveMaxPhotos);
            if (chunk.length === 0) continue;

            const template = selectBestTemplate(templates, chunk.length, previousTemplateId);
            if (!template) continue;

            previousTemplateId = template.id;
            const slots = assignPhotosToTemplateSlots(chunk, template);
            totalPhotosPlaced += slots.length;

            const sheetId = `${sheetPrefix}_${sheetNumber}`.replace(/[^A-Za-z0-9_-]/g, "_");

            generatedSheets.push(Object.freeze({
                id: sheetId,
                templateId: template.id,
                label: `Spread ${sheetNumber}`,
                slots
            }));

            sheetNumber += 1;
        }

        return Object.freeze({
            success: true,
            sheets: Object.freeze(generatedSheets),
            summary: Object.freeze({
                totalSheets: generatedSheets.length,
                totalPhotosPlaced,
                eventCount: 1,
                strategy
            })
        });
    }

    const eventGapMs = eventGapMinutes * 60 * 1000;
    const events = groupPhotosByEvent(chronologicalPhotos, eventGapMs);
    const photoIdMap = new Map(chronologicalPhotos.map(p => [String(p.id), p]));

    // If events empty (e.g. photos without timestamps), treat as one single event
    const eventList = events.length > 0 ? events : [{
        groupId: "event-1",
        photoIds: chronologicalPhotos.map(p => p.id)
    }];

    const generatedSheets = [];
    let sheetNumber = startIndex;
    let previousTemplateId = null;
    let totalPhotosPlaced = 0;

    for (let eventIdx = 0; eventIdx < eventList.length; eventIdx++) {
        const ev = eventList[eventIdx];
        const eventPhotos = ev.photoIds
            .map(id => photoIdMap.get(String(id)))
            .filter(Boolean);

        if (eventPhotos.length === 0) continue;

        // Partition event photos into spread photo chunks
        const chunks = [];

        if (strategy === AutoFlowStrategy.HERO_DYNAMIC) {
            let currentChunk = [];
            for (const photo of eventPhotos) {
                const qScore = getPhotoQualityScore(photo);
                // Standout hero photo gets a dedicated single spread
                if (qScore >= 85 && currentChunk.length === 0) {
                    chunks.push([photo]);
                } else {
                    currentChunk.push(photo);
                    if (currentChunk.length >= effectiveMaxPhotos) {
                        chunks.push(currentChunk);
                        currentChunk = [];
                    }
                }
            }
            if (currentChunk.length > 0) {
                chunks.push(currentChunk);
            }
        } else {
            // Chronological burst & balanced partition
            const bursts = groupPhotosByBurst(eventPhotos, 3000);
            const burstMap = new Map();
            for (const b of bursts) {
                for (const pid of b.photoIds) {
                    burstMap.set(String(pid), b.photoIds);
                }
            }

            let currentChunk = [];
            let i = 0;

            while (i < eventPhotos.length) {
                const photo = eventPhotos[i];
                const burstPhotoIds = burstMap.get(String(photo.id));

                if (burstPhotoIds && burstPhotoIds.length > 1 && burstPhotoIds.length <= effectiveMaxPhotos) {
                    // Try to place entire burst in one spread if fits
                    if (currentChunk.length > 0) {
                        chunks.push(currentChunk);
                        currentChunk = [];
                    }
                    const burstPhotos = burstPhotoIds
                        .map(id => photoIdMap.get(String(id)))
                        .filter(Boolean);
                    chunks.push(burstPhotos);
                    i += burstPhotos.length;
                } else {
                    currentChunk.push(photo);
                    if (currentChunk.length >= effectiveMaxPhotos) {
                        chunks.push(currentChunk);
                        currentChunk = [];
                    }
                    i += 1;
                }
            }

            if (currentChunk.length > 0) {
                chunks.push(currentChunk);
            }
        }

        // Generate sheets for chunks
        for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
            const chunk = chunks[chunkIdx];
            if (chunk.length === 0) continue;

            const template = selectBestTemplate(templates, chunk.length, previousTemplateId);
            if (!template) continue;

            previousTemplateId = template.id;
            const slots = assignPhotosToTemplateSlots(chunk, template);
            totalPhotosPlaced += slots.length;

            const eventLabel = eventList.length > 1 ? `Chapter ${eventIdx + 1}` : "Spread";
            const sheetId = `${sheetPrefix}_${sheetNumber}`.replace(/[^A-Za-z0-9_-]/g, "_");

            generatedSheets.push(Object.freeze({
                id: sheetId,
                templateId: template.id,
                label: `${eventLabel} - Page ${chunkIdx + 1}`,
                slots
            }));

            sheetNumber += 1;
        }
    }

    return Object.freeze({
        success: true,
        sheets: Object.freeze(generatedSheets),
        summary: Object.freeze({
            totalSheets: generatedSheets.length,
            totalPhotosPlaced,
            eventCount: eventList.length,
            strategy
        })
    });
}
