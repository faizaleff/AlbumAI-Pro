// Layout measurements belong to a mounted preview, never to a saved draft.
// The same template layer can be visible in several spread thumbnails at once.
const previews = new WeakMap();

export function registerTextGeometry(previewRoot, layerId, elementOrBounds) {
    if (!previewRoot || layerId == null) return () => {};
    let layers = previews.get(previewRoot);
    if (!layers) { layers = new Map(); previews.set(previewRoot, layers); }
    const key = String(layerId), entry = { read: elementOrBounds };
    layers.set(key, entry);
    return () => {
        // A stale effect cleanup must not remove a newer editor for this layer.
        if (layers.get(key) === entry) layers.delete(key);
        if (!layers.size && previews.get(previewRoot) === layers) previews.delete(previewRoot);
    };
}

export function readTextGeometry(previewRoot, layerId, previewBounds) {
    const entry = previewRoot && previews.get(previewRoot)?.get(String(layerId));
    if (!entry) return null;
    try {
        const source = typeof entry.read === "function" ? entry.read() : entry.read;
        const rect = source?.getBoundingClientRect ? source.getBoundingClientRect() : source;
        const frame = previewBounds || previewRoot.getBoundingClientRect();
        if (!rect || !frame || ![rect.left, rect.top, rect.width, rect.height,
            frame.left, frame.top, frame.width, frame.height].every(Number.isFinite) ||
            !(rect.width > 0 && rect.height > 0 && frame.width > 0 && frame.height > 0)) return null;
        return {x:(rect.left-frame.left)/frame.width, y:(rect.top-frame.top)/frame.height,
            width:rect.width/frame.width, height:rect.height/frame.height};
    } catch (_) {
        // UXP can briefly detach a native node while switching spread previews.
        return null;
    }
}
