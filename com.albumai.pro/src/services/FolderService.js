import { storage } from "uxp";

import Photo from "../models/Photo";
import { isImage } from "../utils/FileUtils";
import PhotoBrowserPerformance from "./PhotoBrowserPerformance";

const BROWSER_RENDERABLE_EXTENSIONS = new Set([
    "jpg",
    "jpeg"
]);

export function isBrowserRenderableImage(value) {

    const name = typeof value === "string"
        ? value
        : value?.name || "";
    const index = name.lastIndexOf(".");
    const extension = index < 0
        ? ""
        : name.substring(index + 1).toLowerCase();
    return BROWSER_RENDERABLE_EXTENSIONS.has(extension);

}

export async function openWeddingFolder() {

    const folder =
        await storage.localFileSystem.getFolder();

    if (!folder) {
        return null;
    }

    return importPhotoFolder(folder);

}

async function listPhotoSourceFiles(folder) {
    const folders = [...(folder.photoSourceFolders || [folder])];
    const visitedFolders = new Set();
    const files = new Map();

    for (const source of folders) {
        const key = source.nativePath || source;
        if (visitedFolders.has(key)) continue;
        visitedFolders.add(key);
        for (const entry of await source.getEntries()) {
            if (entry.isFolder) folders.push(entry);
            else files.set(entry.nativePath || entry, entry);
        }
    }

    return [...files.values()];
}

export async function importPhotoFolder(folder, {onProgress, cachedFileFacts} = {}) {

    if (!folder) {
        return null;
    }

    PhotoBrowserPerformance.markEnumerationStart();
    const files = await listPhotoSourceFiles(folder);
    PhotoBrowserPerformance.markEnumerationComplete();

    // Filter entries before constructing models or reading image data.
    PhotoBrowserPerformance.markFilteringStart();
    const imageFiles = files.filter(file => isImage(file.name));
    const browserRenderableFiles = imageFiles.filter(
        file => isBrowserRenderableImage(file)
    );
    PhotoBrowserPerformance.markFilteringComplete();
    PhotoBrowserPerformance.markMetadataStart();
    let completed = 0;
    const photos = imageFiles.map(file => new Photo(file));
    const pending = photos.filter(photo => {
        const saved = cachedFileFacts?.get(photo.id);
        if (!saved || !(Number(saved.fileSize) > 0) || !Number.isFinite(new Date(saved.modified || 0).getTime()) ||
            !saved.modified) return true;
        photo.fileSize = saved.fileSize;
        photo.created = saved.created;
        photo.modified = saved.modified;
        return false;
    });
    if (pending.length) onProgress?.({phase: "reading", total: pending.length, completed});
    await Promise.all(pending.map(async photo => {
        const file = photo.file;
        if (typeof file?.getMetadata === "function") {
            try {
                const metadata = await file.getMetadata();
                const size = Number(metadata?.size);

                if (Number.isFinite(size) && size >= 0) {
                    photo.fileSize = size;
                }

                photo.created =
                    metadata?.dateCreated ?? photo.created;
                photo.modified =
                    metadata?.dateModified ?? photo.modified;
            } catch (_) {
                // Metadata failure must not hide an otherwise readable photo.
            }
        }

        completed++;
        if (completed % 12 === 0 || completed === pending.length) {
            onProgress?.({phase: "reading", total: pending.length, completed});
        }
    }));
    PhotoBrowserPerformance.markModelsComplete(photos.length);

    return {
        folder,
        images: photos,
        statistics: Object.freeze({
            totalFiles: files.length,
            recognizedImages: imageFiles.length,
            browserRenderableImages: browserRenderableFiles.length,
            unsupportedRecognizedImages:
                imageFiles.length - browserRenderableFiles.length
        })
    };

}
