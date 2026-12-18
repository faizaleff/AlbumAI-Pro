import { storage } from "uxp";

const BUCKETS = 1024;
const MAX_JPEG_BYTES = 256 * 1024;
const HEADER_BYTES = 12;

async function readNativeCacheFile(file) {
    const path = await storage.localFileSystem.getFsUrl(file);
    const fs = require("fs");
    const size = fs.lstatSync(path).size;
    if (!Number.isFinite(size) || size > HEADER_BYTES + MAX_JPEG_BYTES) return null;
    // Only small JPEG cache buckets use this path. Original photos still use async I/O.
    return fs.readFileSync(path);
}

function identity(key) {
    let first = 2166136261;
    let second = 5381;
    for (let i = 0; i < key.length; i++) {
        first = Math.imul(first ^ key.charCodeAt(i), 16777619);
        second = (Math.imul(second, 33) ^ key.charCodeAt(i)) >>> 0;
    }
    return {
        first: first >>> 0,
        second,
        names: [
            `thumb-cache-v1-${(first >>> 0) % BUCKETS}.bin`,
            `thumb-cache-v1-alt-${second % BUCKETS}.bin`
        ]
    };
}

// Primary and alternate buckets cap disk usage and absorb most collisions.
export default class ProjectThumbnailCache {
    constructor(readNative = readNativeCacheFile) {
        this.folder = null;
        this.writePending = false;
        this.folderIndexes = new WeakMap();
        this.readNative = readNative;
        this.readSlots = [Promise.resolve(), Promise.resolve()];
        this.nextReadSlot = 0;
    }

    async read(key, onStage, isCurrent) {
        const folder = this.folder;
        if (!folder) return null;
        const {first, second, names} = identity(key);
        const primary = await this.readEntry(folder, names[0], first, second, onStage, isCurrent);
        if (primary?.bytes) return primary;
        if (!primary?.collision) return null;
        const alternate = await this.readEntry(folder, names[1], first, second, onStage, isCurrent);
        return alternate?.bytes ? alternate : null;
    }

    indexFolder(folder) {
        if (typeof folder.getEntries !== "function") return null;
        let pending = this.folderIndexes.get(folder);
        if (!pending) {
            pending = Promise.resolve().then(() => folder.getEntries())
                .then(entries => new Map(entries.filter(entry => entry.isFile).map(entry => [entry.name, entry])))
                .catch(() => null);
            this.folderIndexes.set(folder, pending);
        }
        return pending;
    }

    readBytes(file, isCurrent, onStage) {
        // Keep the initial viewport from submitting a burst of file reads to UXP.
        const slot = this.nextReadSlot;
        this.nextReadSlot = (slot + 1) % this.readSlots.length;
        const operation = this.readSlots[slot].then(async () => {
            if (isCurrent && !isCurrent()) return null;
            try {
                const data = await this.readNative(file);
                if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
                    onStage?.("readBackend", "native-sync");
                    return data;
                }
            } catch (_) { /* Some project folders only support authorized Entry reads. */ }
            if (isCurrent && !isCurrent()) return null;
            onStage?.("readBackend", "entry");
            return file.read({format: storage.formats.binary});
        });
        this.readSlots[slot] = operation.then(() => {}, () => {});
        return operation;
    }

    async readEntry(folder, name, first, second, onStage, isCurrent) {
        try {
            const index = await this.indexFolder(folder);
            const file = index ? index.get(name) : await folder.getEntry(name);
            onStage?.("entryLookupMs");
            if (!file) return null;
            const raw = await this.readBytes(file, isCurrent, onStage);
            onStage?.("fileReadMs");
            if (!raw) return null;
            const data = ArrayBuffer.isView(raw)
                ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
                : new Uint8Array(raw);
            if (data.byteLength <= HEADER_BYTES + 3 || data.byteLength > HEADER_BYTES + MAX_JPEG_BYTES) return null;
            const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
            const width = view.getUint16(8), height = view.getUint16(10);
            if (view.getUint32(0) !== first || view.getUint32(4) !== second) return {collision: true};
            if (!width || !height || width > 512 || height > 512) return null;
            const bytes = data.subarray(HEADER_BYTES);
            if (bytes[0] !== 255 || bytes[1] !== 216 ||
                bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217) return null;
            return {bytes, width, height};
        } catch (_) { return null; }
    }

    async write(key, {bytes, width, height}) {
        const folder = this.folder;
        if (!folder || this.writePending || !bytes?.length || bytes.length > MAX_JPEG_BYTES) return;
        this.writePending = true;
        const {first, second, names} = identity(key);
        try {
            const primary = await this.readEntry(folder, names[0], first, second);
            if (primary?.bytes) return;
            const name = primary?.collision ? names[1] : names[0];
            const data = new Uint8Array(HEADER_BYTES + bytes.length);
            const view = new DataView(data.buffer);
            view.setUint32(0, first);
            view.setUint32(4, second);
            view.setUint16(8, width);
            view.setUint16(10, height);
            data.set(bytes, HEADER_BYTES);
            const file = await folder.createFile(name, {overwrite: true});
            await file.write(data.buffer, {format: storage.formats.binary});
            const index = await this.folderIndexes.get(folder);
            index?.set(name, file);
        } catch (_) { /* A workspace can be used with a read-only cache. */ }
        finally { this.writePending = false; }
    }
}
