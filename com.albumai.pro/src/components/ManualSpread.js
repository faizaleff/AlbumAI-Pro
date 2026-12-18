// Read the left page first, then the right, with top-to-bottom rows on each page.
export function fitTemplate(slots, photos, accepts, rating = () => 0) {
    if (!slots?.length || slots.length > photos.length) return null;
    if (slots.some(slot => !slot.bounds || (slot.layerId ?? slot.id) == null)) return null;
    const center = slot => (slot.bounds.left + slot.bounds.right) / 2;
    const middle = (Math.min(...slots.map(slot => slot.bounds.left)) +
        Math.max(...slots.map(slot => slot.bounds.right))) / 2;
    const ordered = [...slots].sort((a, b) =>
        Number(center(a) >= middle) - Number(center(b) >= middle) ||
        a.bounds.top - b.bounds.top || a.bounds.left - b.bounds.left);
    const maxArea = Math.max(...slots.map(({bounds}) =>
        (bounds.right - bounds.left) * (bounds.bottom - bounds.top)));
    let score = 0;
    const assignments = [];
    for (const [index, slot] of ordered.entries()) {
        const photo = photos[index];
        if (!accepts(photo)) return null;
        const {left, right, top, bottom} = slot.bounds;
        const ratio = (right - left) / (bottom - top);
        if (!Number.isFinite(ratio) || ratio <= 0) return null;
        const aspect = Number(photo.metadata?.width || photo.width) /
            Number(photo.metadata?.height || photo.height);
        if (aspect > 0 && Number.isFinite(aspect)) {
            if ((aspect < .9 && ratio > 1.1) || (aspect > 1.1 && ratio < .9)) return null;
            score += Math.abs(Math.log(aspect / ratio));
        }
        const areaFraction = (right - left) * (bottom - top) / maxArea;
        score += Math.max(0, rating(photo) - 3) * (1 - areaFraction);
        assignments.push({slotId: slot.layerId ?? slot.id, photoId: photo.id, cropFocus: "center"});
    }
    return {length: assignments.length, score: score / assignments.length, assignments};
}

export function slotSpacing(regions, {width, height, resolution}) {
    if (![width, height, resolution].every(value => Number(value) > 0)) return [];
    const candidates = regions.filter(region => !region.hidden);
    if (candidates.some(region => region.locked || (region.shape && region.shape !== "rectangle"))) return [];
    const sides = candidates.map(region => region.x + region.width <= .5 ? -1 : region.x >= .5 ? 1 : 0);
    const edges = candidates.map(region => ({left: region.x, right: region.x + region.width,
        top: region.y, bottom: region.y + region.height}));
    const adjusted = edges.map(edge => ({...edge}));
    const gapPx = 2 * Number(resolution) / 25.4;
    const constraints = [];
    for (const [axis, start, end, crossStart, crossEnd, gap] of [
        ["x", "left", "right", "top", "bottom", gapPx / width],
        ["y", "top", "bottom", "left", "right", gapPx / height]
    ]) {
        edges.forEach((edge, index) => {
            if (!sides[index]) return;
            const neighbors = edges.map((other, target) => ({other, target})).filter(({other, target}) =>
                target !== index && sides[index] === sides[target] && other[start] >= edge[end] - 1e-7 &&
                Math.min(edge[crossEnd], other[crossEnd]) - Math.max(edge[crossStart], other[crossStart]) > 1e-7)
                .sort((a, b) => a.other[start] - b.other[start]);
            if (!neighbors.length) return;
            const next = neighbors[0].other[start];
            const center = (edge[end] + next) / 2;
            adjusted[index][end] = center - gap / 2;
            for (const {target, other} of neighbors) {
                if (Math.abs(other[start] - next) > 1e-7) break;
                adjusted[target][start] = center + gap / 2;
                constraints.push({index, target, start, end, gap});
            }
        });
    }
    if (constraints.some(({index, target, start, end, gap}) =>
        Math.abs(adjusted[target][start] - adjusted[index][end] - gap) > 1e-7)) return [];
    if (adjusted.some((edge, index) => edge.right - edge.left < .005 || edge.bottom - edge.top < .005 ||
        (sides[index] === -1 && edge.right > .5) || (sides[index] === 1 && edge.left < .5) ||
        adjusted.some((other, target) => target !== index &&
            Math.min(edge.right, other.right) - Math.max(edge.left, other.left) > 1e-7 &&
            Math.min(edge.bottom, other.bottom) - Math.max(edge.top, other.top) > 1e-7))) return [];
    return adjusted.flatMap((edge, index) => Object.keys(edge).some(key => Math.abs(edge[key] - edges[index][key]) > 1e-7)
        ? [{...candidates[index], x: edge.left, y: edge.top, width: edge.right - edge.left, height: edge.bottom - edge.top}]
        : []);
}

export function readingOrder(slots, canvasWidth) {
    const center = ({bounds}) => (bounds.left + bounds.right) / 2;
    const midpoint = canvasWidth > 0 ? canvasWidth / 2 :
        (Math.min(...slots.map(slot => slot.bounds.left)) + Math.max(...slots.map(slot => slot.bounds.right))) / 2;
    return [...slots].sort((a, b) => Number(center(a) >= midpoint) - Number(center(b) >= midpoint) ||
        a.bounds.top - b.bounds.top || a.bounds.left - b.bounds.left);
}

// Only photos in this spread and its own continuation pages participate.
export function reflowTemplate({sheets, index, templateId, slotIds, isLegacyContinuation, getSlots, makeContinuation}) {
    const original = sheets[index];
    const continuations = sheets.filter((sheet, offset) => offset !== index && (
        sheet.continuationOf === original.id ||
        (!original.continuationOf && offset === index + 1 && isLegacyContinuation?.(original, sheet))
    ));
    const assigned = [...(original.slots || []), ...continuations.flatMap(sheet => sheet.slots || [])];
    const assign = (photos, ids) => photos.slice(0, ids.length).map(({photoId, cropFocus, fitMode}, i) =>
        ({photoId, cropFocus, ...(fitMode ? {fitMode} : {}), slotId: ids[i]}));
    const changed = {id: original.id, label: original.label, templateId,
        ...(original.continuationOf ? {continuationOf: original.continuationOf} : {}),
        slots: assign(assigned, slotIds)};
    let carry = assigned.slice(slotIds.length);
    const replacements = [];
    for (const continued of continuations) {
        if (!carry.length && !continued.typographyAssignments?.length) continue;
        const ids = getSlots(continued);
        const remaining = assign(carry, ids);
        if (remaining.length || continued.typographyAssignments?.length) {
            const {continuationOf, ...rest} = continued;
            replacements.push({...rest, ...(remaining.length ? {continuationOf: original.id} : {}), slots: remaining});
        }
        carry = carry.slice(remaining.length);
    }
    while (carry.length) {
        const continued = makeContinuation(original, carry, assign);
        if (!continued.slots?.length) throw new Error("Could not place the remaining photos.");
        replacements.push({...continued, continuationOf: original.continuationOf || original.id});
        carry = carry.slice(continued.slots.length);
    }
    const absorbed = new Set(continuations.map(sheet => sheet.id));
    return sheets.flatMap(sheet => sheet.id === original.id ? [changed, ...replacements]
        : absorbed.has(sheet.id) ? [] : [sheet]);
}
