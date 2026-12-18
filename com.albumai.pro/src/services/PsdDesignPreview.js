import {previewBase64, rgbaPng} from "../utils/PreviewPixels";

// Read the embedded JPEG and native Smart Object layer IDs without opening a document.
export async function readPsdDesignPreview(input, cancelled = () => false) {
    const bytes = ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(input);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = offset => view.getUint16(offset);
    const u32 = offset => view.getUint32(offset);
    const tag = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const endOf = offset => {
        const end = offset + 4 + u32(offset);
        if (end > view.byteLength) throw new Error("Truncated PSD section");
        return end;
    };
    if (tag(0) !== "8BPS" || u16(4) !== 1) throw new Error("Expected a PSD file");
    const width = u32(18), height = u32(14);
    if (!width || !height) throw new Error("Invalid PSD dimensions");
    const resources = endOf(26);
    const layerSection = endOf(resources);
    let src, resolution = 72;
    for (let offset = resources + 4; offset + 12 <= layerSection;) {
        if (tag(offset) !== "8BIM") break;
        const id = u16(offset + 4);
        const nameSize = view.getUint8(offset + 6) + 1;
        const sizeOffset = offset + 6 + nameSize + (nameSize % 2);
        const end = endOf(sizeOffset), start = sizeOffset + 4, size = end - start;
        if (end > layerSection) break;
        if (id === 1005 && size >= 16) {
            const unit = u16(start + 4);
            resolution = (u32(start) / 65536) * (unit === 2 ? 2.54 : 1) || 72;
        }
        if ((id === 1033 || id === 1036) && size > 28 && u32(start) === 1 &&
            u16(start + 28) === 0xffd8 && size < 2 * 1024 * 1024) {
            src = "data:image/jpeg;base64," + previewBase64(bytes.subarray(start + 28, end));
        }
        offset = end + (size % 2);
    }
    const smartObjects = [];
    const layerEnd = endOf(layerSection);
    if (layerEnd >= layerSection + 10 && u32(layerSection + 4)) {
        const infoEnd = endOf(layerSection + 4);
        let offset = layerSection + 10;
        const count = Math.abs(view.getInt16(layerSection + 8));
        for (let index = 0; index < count && offset + 18 <= infoEnd; index++) {
            const [top, left, bottom, right] = [0, 4, 8, 12].map(delta => view.getInt32(offset + delta));
            const extra = offset + 30 + u16(offset + 16) * 6;
            const end = endOf(extra);
            if (end > infoEnd) throw new Error("Invalid PSD layer");
            let cursor = endOf(endOf(extra + 4));
            const nameSize = view.getUint8(cursor);
            let layerName = String.fromCharCode(...bytes.subarray(cursor + 1, cursor + 1 + nameSize));
            cursor += Math.ceil((nameSize + 1) / 4) * 4;
            let layerId, smart = false;
            while (cursor + 12 <= end) {
                const signature = tag(cursor);
                if (signature !== "8BIM" && signature !== "8B64") break;
                const key = tag(cursor + 4);
                const size = u32(cursor + 8);
                const payload = cursor + 12;
                if (payload + size > end) break;
                if (key === "lyid" && size >= 4) layerId = u32(payload);
                if (key === "luni" && size >= 4) {
                    const chars = Math.min(u32(payload), (size - 4) / 2, 1024);
                    layerName = Array.from({length: chars}, (_, i) => String.fromCharCode(u16(payload + 4 + i * 2))).join("").replace(/\0+$/, "");
                }
                if (["SoLd", "SoLE", "PlLd", "plLd"].includes(key)) smart = true;
                cursor = payload + size + (size % 2);
            }
            if (smart && layerId != null && right > left && bottom > top) {
                smartObjects.push({layerId, layerName, bounds: {left, top, right, bottom}});
            }
            offset = end;
        }
    }
    if (!src && !cancelled() && u16(22) === 8 && u16(24) === 3 && u16(12) >= 3) {
        const pixels = compositeThumbnail(view, layerEnd, width, height, u16(12));
        if (pixels) {
            const png = await rgbaPng(pixels.data, pixels.width, pixels.height, () => {
                if (cancelled()) throw new Error("Preview cancelled");
            }, true);
            src = "data:image/png;base64," + previewBase64(png);
        }
    }
    return {width, height, resolution, src, smartObjects};
}

function compositeThumbnail(view, offset, width, height, channels) {
    if (offset + 2 > view.byteLength || width > 30000 || height > 30000 || channels > 56) return null;
    const mode = view.getUint16(offset);
    if (mode !== 0 && mode !== 1) return null;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    const w = Math.min(width, 300);
    const h = Math.max(1, Math.min(300, Math.round(height * w / width)));
    const data = new Uint8Array(w * h * 4).fill(255);
    const row = new Uint8Array(width);
    const rows = new Uint32Array(3 * height + 1);
    const table = offset + 2;
    let start = table + (mode === 1 ? channels * height * 2 : 0);
    if (start > bytes.length) return null;
    for (let index = 0; index < rows.length; index++) {
        rows[index] = start;
        if (index + 1 < rows.length) start += mode === 1 ? view.getUint16(table + index * 2) : width;
        if (start > bytes.length) return null;
    }
    for (let channel = 0; channel < 3; channel++) {
        for (let y = 0; y < h; y++) {
            const line = channel * height + Math.floor((y + .5) * height / h);
            let cursor = rows[line];
            if (mode === 0) row.set(bytes.subarray(cursor, cursor + width));
            else {
                const end = rows[line + 1];
                let write = 0;
                while (cursor < end && write < width) {
                    const control = view.getInt8(cursor++);
                    if (control >= 0) {
                        const size = control + 1;
                        if (cursor + size > end || write + size > width) return null;
                        row.set(bytes.subarray(cursor, cursor + size), write);
                        cursor += size;
                        write += size;
                    } else if (control !== -128) {
                        const size = 1 - control;
                        if (cursor >= end || write + size > width) return null;
                        row.fill(bytes[cursor++], write, write + size);
                        write += size;
                    }
                }
                if (write !== width) return null;
            }
            for (let x = 0; x < w; x++) {
                data[(y * w + x) * 4 + channel] = row[Math.floor((x + .5) * width / w)];
            }
        }
    }
    return {data, width: w, height: h};
}
