import { EVENT_TEMPLATE_GROUP_IDS, MAX_EVENT_CHAPTERS, normalizePhotoEventChapters, photoDecisionKey } from "./PhotoBrowserModel";

const nextId = items => `chapter-${1 + Math.max(0, ...items.map(item => Number(item.chapterId.slice(8))))}`;
const clean = (value, items) => normalizePhotoEventChapters({...value,
    items: items.filter(item => item.keepEmpty || item.originKeys || item.photoKeys.length)});
const unassigned = "Unassigned";

// Original memberships survive moves and empty-group hiding. Never move files.
export function eventWorkspace(value, photos, groups) {
    const items = normalizePhotoEventChapters(value, photos).items.map(item => ({...item,
        photoKeys: [...item.photoKeys], ...(item.originKeys ? {originKeys: [...item.originKeys]} : {})}));
    const known = new Set(items.flatMap(item => item.originKeys || []));
    const assigned = new Set(items.flatMap(item => item.photoKeys));
    const byId = new Map(photos.map(photo => [photo.id, photoDecisionKey(photo)]));
    const grouped = new Set(groups.flatMap(group => group.photoIds));
    const sources = value?.weddingPreset ? [{label: unassigned, photoIds: photos.map(photo => photo.id)}]
        : [...groups, {label: unassigned, photoIds: photos.filter(photo => !grouped.has(photo.id)).map(photo => photo.id)}];
    for (const group of sources) {
        const keys = group.photoIds.map(id => byId.get(id)).filter(Boolean);
        const fresh = keys.filter(key => !known.has(key));
        if (!fresh.length) continue;
        let target = value?.weddingPreset
            ? items.find(item => item.name === unassigned)
            : items.find(item => item.originKeys?.some(key => keys.includes(key)));
        if (!target && items.length >= MAX_EVENT_CHAPTERS) continue;
        if (!target) {
            target = {chapterId: nextId(items), name: group.label, photoKeys: [], originKeys: []};
            items.push(target);
        }
        target.originKeys = [...(target.originKeys || []), ...fresh];
        target.photoKeys.push(...fresh.filter(key => !assigned.has(key)));
        fresh.forEach(key => known.add(key));
    }
    return clean(value, items);
}

export function editEvent(value, action, id, keys = [], name = "New event", templateGroup) {
    const items = value.items.map(item => ({...item, photoKeys: [...item.photoKeys]}));
    let target = items.find(item => item.chapterId === id);
    if (action === "new" || (action === "start" && !id)) {
        if (items.length >= MAX_EVENT_CHAPTERS) throw new Error("Remove an event before adding another.");
        target = {chapterId: nextId(items), name, photoKeys: [], keepEmpty: true, templateGroup};
        items.push(target);
    }
    if (action === "category" && target) target.category = name;
    if (action === "templateGroup" && target) {
        if (name && !EVENT_TEMPLATE_GROUP_IDS.includes(name)) throw new Error("Choose a valid template group.");
        if (name) target.templateGroup = name;
        else delete target.templateGroup;
    }
    if (action === "remove" && target && target.name !== unassigned) {
        let destination = items.find(item => name ? item.chapterId === name : item.name === unassigned);
        if (name && (!destination || destination === target)) throw new Error("Choose another destination event.");
        items.splice(items.indexOf(target), 1);
        if (!destination && (target.photoKeys.length || target.originKeys?.length)) {
            destination = {chapterId: nextId(value.items), name: unassigned, photoKeys: []};
            items.push(destination);
        }
        if (destination) {
            destination.photoKeys.push(...target.photoKeys);
            // Keep origin history so automatic import cannot recreate the removed event.
            destination.originKeys = [...(destination.originKeys || []), ...(target.originKeys || [])];
        }
        return clean(value, items);
    }
    if (action === "start") {
        if (!target || !keys.length) throw new Error("Choose an event and a starting photo.");
        if (items.some(item => item !== target && item.startPhotoKey === keys[0])) {
            throw new Error("This photo already starts another event.");
        }
        const range = new Set(keys);
        const outside = target.photoKeys.filter(key => !range.has(key));
        if (outside.length) {
            let loose = items.find(item => item.name === unassigned);
            if (!loose) {
                if (items.length >= MAX_EVENT_CHAPTERS) throw new Error("Remove an event before moving photos to Unassigned.");
                loose = {chapterId: nextId(items), name: unassigned, photoKeys: []};
                items.push(loose);
            }
            loose.photoKeys.push(...outside);
            target.photoKeys = target.photoKeys.filter(key => range.has(key));
        }
        target.startPhotoKey = keys[0];
    }
    if (action === "rename" && target) target.name = name;
    if ((action === "before" || action === "after") && target && id !== name && items.some(item => item.chapterId === name)) {
        items.splice(items.indexOf(target), 1);
        items.splice(items.findIndex(item => item.chapterId === name) + (action === "after" ? 1 : 0), 0, target);
    }
    if (action === "up" || action === "down") {
        const index = items.indexOf(target), next = index + (action === "up" ? -1 : 1);
        if (index >= 0 && next >= 0 && next < items.length) [items[index], items[next]] = [items[next], items[index]];
    }
    if (action === "merge" || action === "delete") keys = target?.photoKeys || [];
    if (action === "merge") {
        if (id === name) return value;
        target = items.find(item => item.chapterId === name);
    }
    if (["new", "move", "merge", "delete", "restore", "start"].includes(action)) {
        if (["new", "move", "merge"].includes(action) && !target) return value;
        const moving = new Set(keys);
        items.forEach(item => { item.photoKeys = item.photoKeys.filter(key => !moving.has(key)); });
        if (action === "delete" || action === "restore") {
            keys.forEach(key => {
                const origin = items.find(item => item.originKeys?.includes(key));
                // Deleting an automatic event removes its membership, not photos.
                if (origin && !(action === "delete" && origin === target)) origin.photoKeys.push(key);
                else {
                    let loose = items.find(item => !item.originKeys && item.name === "Unassigned");
                    if (!loose) { loose = {chapterId: nextId(items), name: "Unassigned", photoKeys: []}; items.push(loose); }
                    loose.photoKeys.push(key);
                }
            });
        } else target.photoKeys.push(...keys);
    }
    if (action === "delete" && target) delete target.keepEmpty;
    return clean(value, items);
}


// Keep the user's photo sequence within each event and append unassigned photos.
export function orderAlbumPhotosByEvent(photos, events) {
    const rank = new Map();
    const items = events?.items || [];
    items.forEach((event, index) => {
        for (const key of event.photoKeys) rank.set(key, index);
    });
    return [...photos].sort((a, b) =>
        (rank.get(photoDecisionKey(a)) ?? items.length) -
        (rank.get(photoDecisionKey(b)) ?? items.length));
}


export const WEDDING_EVENT_ORDER = Object.freeze([
    "Groom Getting Ready",
    "Bride Getting Ready",
    "Couple Shoot",
    "Entry / Procession",
    "Groom Rituals",
    "Bride Rituals",
    "Wedding Ceremony",
    "Group Photos",
    "Family Photos",
    "Reception / Celebration",
    "Closing Couple Portraits",
    "Closing Individual Portraits"
]);

function weddingRank(value) {
    const name = String(value || "").replace(/^\s*\d+\.\s*/, "").trim().toLowerCase();
    const exact = WEDDING_EVENT_ORDER.findIndex(label => label.toLowerCase() === name);
    if (exact >= 0) return exact;
    if (/groom.*(ready|prepar)/.test(name)) return 0;
    if (/(bride|bridal).*(ready|prepar)/.test(name)) return 1;
    if (/pre[- ]?wedding|couple shoot/.test(name)) return 2;
    if (/\b(entry|entrance|procession)\b/.test(name)) return 3;
    if (/groom.*ritual/.test(name)) return 4;
    if (/(bride|bridal).*ritual/.test(name)) return 5;
    if (/^(ceremony|wedding ceremony|wedding rituals)$/.test(name)) return 6;
    if (/^group/.test(name)) return 7;
    if (/^family/.test(name)) return 8;
    if (/reception|celebration/.test(name)) return 9;
    if (/closing.*couple|post[- ]?wedding/.test(name)) return 10;
    if (/closing.*(portrait|individual)/.test(name)) return 11;
    return WEDDING_EVENT_ORDER.length;
}

export function applyWeddingEventOrder(events, addMissing = false) {
    const items = [...events.items];
    if (addMissing) WEDDING_EVENT_ORDER.forEach((name, index) => {
        if (items.length < MAX_EVENT_CHAPTERS && !items.some(event => weddingRank(event.category || event.name) === index)) {
            items.push({chapterId: nextId(items), name, category: name, photoKeys: [], keepEmpty: true});
        }
    });
    return clean({ ...events, ...(addMissing ? {weddingPreset: true} : {}) },
        items.sort((a, b) => weddingRank(a.category || a.name) - weddingRank(b.category || b.name)));
}


export function eventStartRange(photos, events, startPhoto, chapterId) {
    const photoKey = photoDecisionKey(startPhoto);
    const markers = new Set(events.items
        .filter(item => item.chapterId !== chapterId)
        .map(item => item.startPhotoKey).filter(Boolean));
    if (markers.has(photoKey)) return [];
    const index = photos.findIndex(photo => photoDecisionKey(photo) === photoKey);
    if (index < 0) return [];
    const end = photos.findIndex((photo, offset) => offset > index && markers.has(photoDecisionKey(photo)));
    return photos.slice(index, end < 0 ? photos.length : end);
}

export function planAlbumSpreadsByEvent(photos, events, planEvent) {
    const groups = new Map(events.items.map(event => [event.chapterId, {id: event.chapterId, name: event.name, photos: []}]));
    const loose = {id: 'unassigned', name: unassigned, photos: []};
    const eventByPhoto = new Map(events.items.flatMap(event => event.photoKeys.map(key => [key, event.chapterId])));
    for (const photo of photos) {
        const group = groups.get(eventByPhoto.get(photoDecisionKey(photo))) || loose;
        group.photos.push(photo);
    }
    return [...groups.values(), loose].flatMap(group =>
        group.photos.length ? planEvent(group.photos, group.name, group.id) : []);
}

export function applyWeddingPresetEvents(value, entries) {
    const items = value.items.map(item => ({...item}));
    const existingNames = new Map(items.map(item => [item.name.trim().toLowerCase(), item]));
    const seen = new Set();
    const ordered = [];
    for (const entry of entries) {
        const name = entry.name.trim();
        const key = name.toLowerCase();
        if (!name || key === "unassigned") throw new Error("Enter a valid event name.");
        if (seen.has(key)) throw new Error(`Use a unique name for “${name}”.`);
        if (!EVENT_TEMPLATE_GROUP_IDS.includes(entry.templateGroup)) throw new Error("Choose a valid template group.");
        seen.add(key);
        let event = existingNames.get(key);
        if (!event) {
            if (items.length >= MAX_EVENT_CHAPTERS) throw new Error("Remove an event before adding another.");
            event = {chapterId: nextId(items), name, photoKeys: [], keepEmpty: true};
            items.push(event);
        }
        event.templateGroup = entry.templateGroup;
        event.keepEmpty = true;
        ordered.push(event);
    }
    // Keep events outside the preset in place and order the selected events in their available positions.
    const selectedIds = new Set(ordered.map(event => event.chapterId));
    let index = 0;
    return clean({...value, weddingPreset: true},
        items.map(event => selectedIds.has(event.chapterId) ? ordered[index++] : event));
}
