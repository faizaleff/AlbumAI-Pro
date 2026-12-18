import { Buffer as JpegBuffer } from "../utils/JpegBuffer";
import encodeJpeg from "jpeg-js/lib/encoder";
import { rgbaPng } from "../utils/PreviewPixels";
import decodeCooperativeJpeg from "../utils/CooperativeJpegDecoder";
import PhotoBrowserPerformance from "./PhotoBrowserPerformance";

const EMBEDDED_DECODE_RESOLUTION_MP = 4;
const EMBEDDED_DECODE_MEMORY_MB = 64;
// Support up to 100 Megapixel professional camera files (Sony A7R, Canon R5, Fuji GFX, Nikon Z9)
const FULL_DECODE_RESOLUTION_MP = 100;
const FULL_DECODE_MEMORY_MB = 1500;
const CONTENT_FINGERPRINT_CHUNKS = 64;
const CONTENT_FINGERPRINT_CHUNK_BYTES = 512;
const JPEG_BUFFER_READY =
    typeof JpegBuffer.alloc === "function" &&
    typeof JpegBuffer.from === "function";

function binaryView(binary) {

    if (binary instanceof ArrayBuffer) return new Uint8Array(binary);
    if (ArrayBuffer.isView(binary)) {
        return new Uint8Array(
            binary.buffer,
            binary.byteOffset,
            binary.byteLength
        );
    }
    throw new TypeError("JPEG source is not binary data.");

}

function targetDimensions(width, height, maxEdge) {

    if (!(width > 0) || !(height > 0) || !(maxEdge > 0)) {
        throw new Error("JPEG dimensions are invalid.");
    }
    const scale = Math.min(
        1,
        maxEdge / Math.max(width, height)
    );
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale))
    };

}

function normalizeExifDate(value) {

    const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(
        String(value || "").replace(/\0.*$/, "").trim()
    );
    if (!match) return null;
    const [, year, month, day, hour, minute, second] = match;
    const numbers = [month, day, hour, minute, second].map(Number);
    if (
        numbers[0] < 1 || numbers[0] > 12 ||
        numbers[1] < 1 || numbers[1] > 31 ||
        numbers[2] > 23 || numbers[3] > 59 || numbers[4] > 59
    ) return null;
    return `${year}-${month}-${day}T${hour}:${minute}:${second}`;

}

function parseExifPreview(bytes, markerOffset, segmentEnd) {

    const tiffOffset = markerOffset + 10;
    const littleEndian =
        bytes[tiffOffset] === 0x49 &&
        bytes[tiffOffset + 1] === 0x49;
    const bigEndian =
        bytes[tiffOffset] === 0x4d &&
        bytes[tiffOffset + 1] === 0x4d;
    if (!littleEndian && !bigEndian) return null;

    const read16 = offset => littleEndian
        ? bytes[offset] | (bytes[offset + 1] << 8)
        : (bytes[offset] << 8) | bytes[offset + 1];
    const read32 = offset => littleEndian
        ? (
            bytes[offset] |
            (bytes[offset + 1] << 8) |
            (bytes[offset + 2] << 16) |
            (bytes[offset + 3] << 24)
        ) >>> 0
        : (
            bytes[offset] * 0x1000000 +
            bytes[offset + 1] * 0x10000 +
            bytes[offset + 2] * 0x100 +
            bytes[offset + 3]
        ) >>> 0;
    if (
        tiffOffset + 8 > segmentEnd ||
        read16(tiffOffset + 2) !== 42
    ) return null;

    const ifd0Offset = tiffOffset + read32(tiffOffset + 4);
    if (ifd0Offset + 2 > segmentEnd) return null;
    const ifd0Entries = read16(ifd0Offset);
    const nextIfdPointer =
        ifd0Offset + 2 + ifd0Entries * 12;
    if (nextIfdPointer + 4 > segmentEnd) return null;

    const readAscii = entryOffset => {
        if (read16(entryOffset + 2) !== 2) return null;
        const count = read32(entryOffset + 4);
        if (!count || count > 64) return null;
        const valueOffset = count <= 4
            ? entryOffset + 8
            : tiffOffset + read32(entryOffset + 8);
        if (
            valueOffset < tiffOffset ||
            valueOffset + count > segmentEnd
        ) return null;
        let value = "";
        for (let index = 0; index < count; index++) {
            const character = bytes[valueOffset + index];
            if (!character) break;
            value += String.fromCharCode(character);
        }
        return value;
    };
    const scanDate = (offset, preferredTags) => {
        if (offset + 2 > segmentEnd) return null;
        const count = read16(offset);
        if (count > 256 || offset + 2 + count * 12 > segmentEnd) {
            return null;
        }
        for (const preferredTag of preferredTags) {
            for (let index = 0; index < count; index++) {
                const entryOffset = offset + 2 + index * 12;
                if (read16(entryOffset) !== preferredTag) continue;
                const normalized = normalizeExifDate(readAscii(entryOffset));
                if (normalized) return normalized;
            }
        }
        return null;
    };

    let orientation = 1;
    let exifIfdRelative = 0;
    for (let index = 0; index < ifd0Entries; index++) {
        const entryOffset = ifd0Offset + 2 + index * 12;
        if (entryOffset + 12 > segmentEnd) return null;
        const tag = read16(entryOffset);
        if (tag === 0x0112) {
            const value = read16(entryOffset + 8);
            if (value >= 1 && value <= 8) orientation = value;
        } else if (tag === 0x8769) {
            exifIfdRelative = read32(entryOffset + 8);
        }
    }
    const exifIfdOffset = tiffOffset + exifIfdRelative;
    const dateTaken = (
        exifIfdRelative && exifIfdOffset >= tiffOffset
            ? scanDate(exifIfdOffset, [0x9003, 0x9004])
            : null
    ) || scanDate(ifd0Offset, [0x0132]);

    const photoMetadata = {};
    const tags = { 0x010f: "cameraMake", 0x0110: "cameraModel", 0xa431: "cameraSerial", 0xa434: "lensModel",
        0x829a: "exposureTime", 0x829d: "fNumber", 0x8827: "iso", 0x920a: "focalLength" };
    const scanFields = offset => {
        if (offset < tiffOffset || offset + 2 > segmentEnd) return;
        const count = read16(offset);
        if (count > 256 || offset + 2 + count * 12 > segmentEnd) return;
        for (let index = 0; index < count; index++) {
            const entry = offset + 2 + index * 12;
            const name = tags[read16(entry)];
            if (!name) continue;
            const type = read16(entry + 2);
            const length = read32(entry + 4);
            let value = null;
            if (type === 2) value = readAscii(entry);
            else if (length === 1 && type === 3) value = read16(entry + 8);
            else if (length === 1 && type === 4) value = read32(entry + 8);
            else if (length === 1 && type === 5) {
                const data = tiffOffset + read32(entry + 8);
                if (data >= tiffOffset && data + 8 <= segmentEnd && read32(data + 4)) {
                    value = read32(data) / read32(data + 4);
                }
            }
            if (value != null && value !== "") photoMetadata[name] = value;
        }
    };
    scanFields(ifd0Offset);
    if (exifIfdRelative) scanFields(exifIfdOffset);

    const ifd1Relative = read32(nextIfdPointer);
    if (!ifd1Relative) {
        return { binary: null, orientation, dateTaken, photoMetadata };
    }
    const ifd1Offset = tiffOffset + ifd1Relative;
    if (ifd1Offset + 2 > segmentEnd) {
        return { binary: null, orientation, dateTaken, photoMetadata };
    }

    const ifd1Entries = read16(ifd1Offset);
    let thumbnailRelative = 0;
    let thumbnailLength = 0;
    for (let index = 0; index < ifd1Entries; index++) {
        const entryOffset = ifd1Offset + 2 + index * 12;
        if (entryOffset + 12 > segmentEnd) {
            return { binary: null, orientation, dateTaken, photoMetadata };
        }
        const tag = read16(entryOffset);
        if (tag === 0x0201) {
            thumbnailRelative = read32(entryOffset + 8);
        } else if (tag === 0x0202) {
            thumbnailLength = read32(entryOffset + 8);
        }
    }

    const thumbnailOffset = tiffOffset + thumbnailRelative;
    const thumbnailEnd = thumbnailOffset + thumbnailLength;
    if (
        !thumbnailRelative ||
        !thumbnailLength ||
        thumbnailOffset < tiffOffset ||
        thumbnailEnd > segmentEnd ||
        bytes[thumbnailOffset] !== 0xff ||
        bytes[thumbnailOffset + 1] !== 0xd8
    ) {
        return { binary: null, orientation, dateTaken, photoMetadata };
    }
    return {
        binary: bytes.slice(thumbnailOffset, thumbnailEnd),
        orientation,
        dateTaken,
        photoMetadata
    };

}

export function inspectJpegMetadata(binary) {

    const bytes = binaryView(binary);
    if (
        bytes.length < 4 ||
        bytes[0] !== 0xff ||
        bytes[1] !== 0xd8
    ) return {
        embedded: null,
        width: 0,
        height: 0,
        orientation: 1,
        dateTaken: null
    };

    let best = null;
    let orientation = 1;
    let dateTaken = null;
    let photoMetadata = {};
    let width = 0;
    let height = 0;
    let markerOffset = 2;
    while (
        markerOffset + 4 <= bytes.length &&
        bytes[markerOffset] === 0xff
    ) {
        const marker = bytes[markerOffset + 1];
        if (marker === 0xda || marker === 0xd9) break;
        const segmentLength =
            (bytes[markerOffset + 2] << 8) |
            bytes[markerOffset + 3];
        const segmentEnd = markerOffset + 2 + segmentLength;
        if (segmentLength < 2 || segmentEnd > bytes.length) break;

        const isExif =
            marker === 0xe1 &&
            segmentLength >= 8 &&
            bytes[markerOffset + 4] === 0x45 &&
            bytes[markerOffset + 5] === 0x78 &&
            bytes[markerOffset + 6] === 0x69 &&
            bytes[markerOffset + 7] === 0x66 &&
            bytes[markerOffset + 8] === 0 &&
            bytes[markerOffset + 9] === 0;
        if (isExif) {
            const candidate = parseExifPreview(
                bytes,
                markerOffset,
                segmentEnd
            );
            if (candidate) {
                orientation = candidate.orientation;
                dateTaken = candidate.dateTaken || dateTaken;
                photoMetadata = { ...photoMetadata, ...candidate.photoMetadata };
                if (
                    candidate.binary &&
                    (
                        !best ||
                        candidate.binary.length > best.binary.length
                    )
                ) {
                    best = candidate;
                }
            }
        } else if (
            marker >= 0xc0 && marker <= 0xcf &&
            ![0xc4, 0xc8, 0xcc].includes(marker) &&
            segmentLength >= 7
        ) {
            height = (bytes[markerOffset + 5] << 8) |
                bytes[markerOffset + 6];
            width = (bytes[markerOffset + 7] << 8) |
                bytes[markerOffset + 8];
        }
        markerOffset = segmentEnd;
    }
    const swapsAxes = orientation >= 5 && orientation <= 8;
    return Object.freeze({
        embedded: best?.binary || null,
        width: swapsAxes ? height : width,
        height: swapsAxes ? width : height,
        orientation: best?.orientation || orientation,
        dateTaken,
        photoMetadata
    });

}

function decodeJpeg(binary, embedded, maxEdge, lifecycle, cacheKey) {

    if (!JPEG_BUFFER_READY) {
        throw new Error("JPEG byte buffer support is unavailable.");
    }

    return decodeCooperativeJpeg(binaryView(binary), {
        maxEdge,
        cacheKey,
        workSliceMs: maxEdge <= 1024 ? 16 : 8,
        checkCancelled: () => lifecycle?.throwIfCancelled?.("during-jpeg-decode"),
        useTArray: true,
        formatAsRGBA: false,
        tolerantDecoding: true,
        maxResolutionInMP: embedded
            ? EMBEDDED_DECODE_RESOLUTION_MP
            : FULL_DECODE_RESOLUTION_MP,
        maxMemoryUsageInMB: embedded
            ? EMBEDDED_DECODE_MEMORY_MB
            : FULL_DECODE_MEMORY_MB
    });

}

function hashByte(hash, value) {

    hash ^= value;
    return Math.imul(hash, 16777619);

}

function contentFingerprint(binary) {

    const bytes = binaryView(binary);
    let first = 2166136261;
    let second = 2246822519;
    const chunkCount = Math.min(
        CONTENT_FINGERPRINT_CHUNKS,
        Math.max(1, Math.ceil(
            bytes.length / CONTENT_FINGERPRINT_CHUNK_BYTES
        ))
    );
    for (let chunk = 0; chunk < chunkCount; chunk++) {
        const start = chunkCount === 1
            ? 0
            : Math.floor(
                (bytes.length - CONTENT_FINGERPRINT_CHUNK_BYTES) *
                chunk /
                (chunkCount - 1)
            );
        const end = Math.min(
            bytes.length,
            start + CONTENT_FINGERPRINT_CHUNK_BYTES
        );
        for (let index = start; index < end; index++) {
            first = hashByte(first, bytes[index]);
            second ^= bytes[index] + 0x9e3779b9;
            second = Math.imul(second, 1597334677);
            second ^= second >>> 13;
        }
    }
    for (let shift = 0; shift < 32; shift += 8) {
        const value = (bytes.length >>> shift) & 0xff;
        first = hashByte(first, value);
        second = hashByte(second, value ^ 0xa5);
    }
    return [
        bytes.length.toString(36),
        (first >>> 0).toString(36),
        (second >>> 0).toString(36)
    ].join("-");

}

function failureReason(error) {

    const message = String(error?.message || "");
    if (message.includes("maxMemoryUsageInMB")) {
        return "DECODE_MEMORY_LIMIT";
    }
    if (message.includes("maxResolutionInMP")) {
        return "DECODE_RESOLUTION_LIMIT";
    }
    if (error?.name === "EmbeddedJpegUnavailableError") {
        return "EMBEDDED_JPEG_UNAVAILABLE";
    }
    return "JPEG_DECODE_OR_ENCODE_ERROR";

}

function orientedDimensions(width, height, orientation) {

    const swapsAxes = orientation >= 5 && orientation <= 8;
    return {
        width: swapsAxes ? height : width,
        height: swapsAxes ? width : height
    };

}

function sourceCoordinates(
    orientedX,
    orientedY,
    width,
    height,
    orientation
) {

    switch (orientation) {
        case 2:
            return { x: width - 1 - orientedX, y: orientedY };
        case 3:
            return {
                x: width - 1 - orientedX,
                y: height - 1 - orientedY
            };
        case 4:
            return { x: orientedX, y: height - 1 - orientedY };
        case 5:
            return { x: orientedY, y: orientedX };
        case 6:
            return { x: orientedY, y: height - 1 - orientedX };
        case 7:
            return {
                x: width - 1 - orientedY,
                y: height - 1 - orientedX
            };
        case 8:
            return { x: width - 1 - orientedY, y: orientedX };
        default:
            return { x: orientedX, y: orientedY };
    }

}

async function resizeOrientedRgb(
    source,
    sourceWidth,
    sourceHeight,
    width,
    height,
    orientation,
    lifecycle
) {

    const output = new Uint8Array(width * height * 4);
    const oriented = orientedDimensions(
        sourceWidth,
        sourceHeight,
        orientation
    );
    const xScale = oriented.width / width;
    const yScale = oriented.height / height;
    const sourceIndex = (x, y) => {
        const point = sourceCoordinates(
            x,
            y,
            sourceWidth,
            sourceHeight,
            orientation
        );
        return (point.y * sourceWidth + point.x) * 3;
    };

    // Sample directly into the small target buffer. Orientation is applied
    // while sampling so a second full-resolution oriented buffer is never
    // allocated.
    for (let outputY = 0; outputY < height; outputY++) {
        if ((outputY & 31) === 0) {
            lifecycle?.throwIfCancelled?.("during-preview-resize");
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        if (orientation === 1 && sourceWidth === width && sourceHeight === height) {
            for (let x = 0; x < width; x++) {
                const pixel = outputY * width + x;
                output[pixel * 4] = source[pixel * 3];
                output[pixel * 4 + 1] = source[pixel * 3 + 1];
                output[pixel * 4 + 2] = source[pixel * 3 + 2];
                output[pixel * 4 + 3] = 255;
            }
            continue;
        }
        const orientedY = Math.max(
            0,
            Math.min(
                oriented.height - 1,
                (outputY + 0.5) * yScale - 0.5
            )
        );
        const y0 = Math.floor(orientedY);
        const y1 = Math.min(oriented.height - 1, y0 + 1);
        const yWeight = orientedY - y0;

        for (let outputX = 0; outputX < width; outputX++) {
            const orientedX = Math.max(
                0,
                Math.min(
                    oriented.width - 1,
                    (outputX + 0.5) * xScale - 0.5
                )
            );
            const x0 = Math.floor(orientedX);
            const x1 = Math.min(oriented.width - 1, x0 + 1);
            const xWeight = orientedX - x0;
            const topLeft = sourceIndex(x0, y0);
            const topRight = sourceIndex(x1, y0);
            const bottomLeft = sourceIndex(x0, y1);
            const bottomRight = sourceIndex(x1, y1);
            const outputIndex = (outputY * width + outputX) * 4;

            for (let channel = 0; channel < 3; channel++) {
                const top =
                    source[topLeft + channel] * (1 - xWeight) +
                    source[topRight + channel] * xWeight;
                const bottom =
                    source[bottomLeft + channel] * (1 - xWeight) +
                    source[bottomRight + channel] * xWeight;
                output[outputIndex + channel] = Math.round(
                    top * (1 - yWeight) + bottom * yWeight
                );
            }
            output[outputIndex + 3] = 255;
        }
    }
    return output;

}

class SoftwareJpegRenderer {
    constructor() {
        this.metrics = [];
        // Read-only, bounded, path-free host profiling hook.
        globalThis.__ALBUMAI_IMAGE_METRICS__ = () => ({ renders: this.metrics.slice(), planes: decodeCooperativeJpeg.snapshot() });
    }
    clear() { decodeCooperativeJpeg.clear(); }
    retainPreviewDecoded() { return decodeCooperativeJpeg.retain(); }

    inspectMetadata(binary) {

        const metadata = inspectJpegMetadata(binary);
        return Object.freeze({
            width: metadata.width,
            height: metadata.height,
            orientation: metadata.orientation,
            dateTaken: metadata.dateTaken,
            ...metadata.photoMetadata
        });

    }

    contentIdentity(binary) {

        return contentFingerprint(binary);

    }

    supports(photo) {

        const extension = String(
            photo?.extension || photo?.name || ""
        ).split(".").pop().toLowerCase();
        return extension === "jpg" || extension === "jpeg";

    }

    async render(binary, {
        maxEdge,
        embeddedOnly = false,
        pixelsOnly = false,
        thumbnailJpeg = false,
        cacheKey = null,
        lifecycle = null
    }) {

        const startedAt = Date.now();
        lifecycle?.throwIfCancelled?.("before-exif-parsing");
        PhotoBrowserPerformance.trace(
            "SOFTWARE_JPEG_RENDER_START",
            { maxEdge }
        );

        try {
            const inspected = inspectJpegMetadata(binary);
            let decoded = null;
            // Oversample small outputs before bilinear reduction to avoid the
            // old point-sampled 200px thumbnail's jagged fine detail.
            const decodeEdge = maxEdge <= 512 ? maxEdge * 2 : maxEdge;
            let input = "embedded-exif";
            // Use the embedded preview when it meets the requested resolution.
            // Entropy decoding is cooperative; RGB output is target-sized.
            if (inspected.embedded) {
                try {
                    const embedded = inspectJpegMetadata(inspected.embedded);
                    const edge = Math.max(embedded.width, embedded.height);
                    if (embeddedOnly && !pixelsOnly && inspected.orientation === 1 &&
                        embedded.orientation === 1 && edge > 0 && edge <= 256) {
                        const blob = new Blob([inspected.embedded], { type: "image/jpeg" });
                        lifecycle?.throwIfCancelled?.("before-object-url");
                        const source = URL.createObjectURL(blob);
                        PhotoBrowserPerformance.trackObjectUrl(source);
                        return {
                            source, width: embedded.width, height: embedded.height,
                            format: blob.type, strategy: "embedded-exif-jpeg",
                            ownedObjectUrl: true, reduced: true
                        };
                    }
                    if (embeddedOnly || edge >= maxEdge) decoded = await decodeJpeg(
                        inspected.embedded,
                        true, decodeEdge, lifecycle
                    );
                    if (!decoded) input = "full-jpeg";
                } catch (error) {
                    if (error?.name === "StaleImageRequestError") throw error;
                    input = "full-jpeg";
                }
            } else {
                input = "full-jpeg";
            }
            if (!decoded) {
                // The first-pass thumbnail must never start a full source decode.
                if (embeddedOnly) {
                    const error = new Error("No usable embedded preview");
                    error.name = "EmbeddedJpegUnavailableError";
                    throw error;
                }
                lifecycle?.throwIfCancelled?.(
                    "before-full-jpeg-decode"
                );
                try {
                    decoded = await decodeJpeg(binary, false, decodeEdge, lifecycle, cacheKey);
                } catch (decodeErr) {
                    if (decodeErr?.name === "StaleImageRequestError") throw decodeErr;
                    if (inspected.embedded) {
                        try {
                            decoded = await decodeJpeg(inspected.embedded, true, maxEdge, lifecycle);
                            input = "embedded-exif";
                        } catch (_) {
                            throw decodeErr;
                        }
                    } else {
                        throw decodeErr;
                    }
                }
                lifecycle?.throwIfCancelled?.(
                    "after-full-jpeg-decode"
                );
            }
            const decodeMs = Date.now() - startedAt;
            const reused = !!decoded.reused;
            const oriented = orientedDimensions(
                decoded.width,
                decoded.height,
                inspected.orientation
            );
            const dimensions = targetDimensions(
                oriented.width,
                oriented.height,
                maxEdge
            );
            const resized = await resizeOrientedRgb(
                decoded.data,
                decoded.width,
                decoded.height,
                dimensions.width,
                dimensions.height,
                inspected.orientation,
                lifecycle
            );
            // Free the large raw decoded pixel buffer immediately to minimize Photoshop RAM usage
            decoded.data = null;
            decoded = null;

            if (pixelsOnly) return {data:resized, width:dimensions.width, height:dimensions.height};
            const jpeg = thumbnailJpeg ? encodeJpeg({
                data: resized, width: dimensions.width, height: dimensions.height
            }, 88).data : null;
            const blob = jpeg ? new Blob([jpeg], {type: "image/jpeg"})
                : await rgbaPng(resized, dimensions.width, dimensions.height,
                    () => lifecycle?.throwIfCancelled?.("during-pixel-output"));
            lifecycle?.throwIfCancelled?.("before-object-url");
            const source = URL.createObjectURL(blob);
            PhotoBrowserPerformance.trackObjectUrl(source);
            const timing = { edge: maxEdge, decodeMs, totalMs: Date.now() - startedAt,
                reused, format: blob.type, pixels: dimensions.width * dimensions.height };
            this.metrics.push(timing);
            if (this.metrics.length > 24) this.metrics.shift();
            if (maxEdge > 512) console.info("[Preview pixels]", JSON.stringify(timing));

            PhotoBrowserPerformance.trace(
                "SOFTWARE_JPEG_RENDER_SUCCESS",
                {
                    width: dimensions.width,
                    height: dimensions.height,
                    input,
                    orientation: inspected.orientation,
                    elapsedMs: Date.now() - startedAt
                }
            );
            return {
                source,
                width: dimensions.width,
                height: dimensions.height,
                format: blob.type,
                ...(jpeg ? {bytes: jpeg} : {}),
                strategy: input === "embedded-exif"
                    ? "embedded-exif-jpeg"
                    : "full-jpeg-software",
                ownedObjectUrl: true,
                reduced: true
            };
        } catch (error) {
            if (error?.name === "StaleImageRequestError") throw error;
            PhotoBrowserPerformance.trace(
                "SOFTWARE_JPEG_RENDER_FAILURE",
                {
                    errorName: error?.name || "Error",
                    reason: failureReason(error),
                    elapsedMs: Date.now() - startedAt
                }
            );
            throw error;
        }

    }

}

export default new SoftwareJpegRenderer();
