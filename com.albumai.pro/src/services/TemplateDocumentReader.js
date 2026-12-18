import {readPsdDesignPreview} from "./PsdDesignPreview";
import { listTemplateFiles, matchingTemplateFiles } from "./TemplateFolders";
import {captureSlotLayoutPreview,captureLayerStack} from "./SlotLayoutPreview";
import { imaging, app, core, action } from "photoshop";
import { storage } from "uxp";
import RefreshService from "./RefreshService";
import DocumentManager from "../core/document/DocumentManager";
import TemplateLayerTreeReader from "./TemplateLayerTreeReader";
import { captureSlotShape } from "./SlotShapePreview";
import { captureTextPreview } from "./TextPreviewCapture";
import { previewBase64 } from "../utils/PreviewPixels";

// Coordinates refer to the pixels returned by Photoshop, including pyramid/trim offsets.
export function previewSlotRegions(steps, bounds, level = 0) {
    const scale = 2 ** level;
    if (!bounds || !Number.isFinite(scale) || scale <= 0) return [];
    const {left, top, right, bottom} = bounds;
    if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return [];
    return (steps || []).flatMap(step => {
        const b = step.slotBounds;
        if (step.slotLayerId == null || !b || ![b.left, b.top, b.right, b.bottom].every(Number.isFinite)) return [];
        const x = Math.max(0, (b.left / scale - left) / (right - left));
        const y = Math.max(0, (b.top / scale - top) / (bottom - top));
        const endX = Math.min(1, (b.right / scale - left) / (right - left));
        const endY = Math.min(1, (b.bottom / scale - top) / (bottom - top));
        return endX > x && endY > y ? [{id: step.slotLayerId, x, y, width: endX - x, height: endY - y}] : [];
    });
}

// Preview files live in plugin data, separate from album metadata and source PSDs.
export class PsdPreviewStore {
    constructor(api = imaging, modal = core.executeAsModal, actions = action) {
        this.api = api; this.modal = modal; this.actions = actions;
        this.entries = new Map();
        this.latestReady = new Map();
        this.templates = new Map();
        this.shapeUrls = new Set();
        this.disk = false;
        this.writes = Promise.resolve();
        this.versions = new Map();
    }
    async cacheFolder() {
        const root = await storage.localFileSystem.getDataFolder();
        try { return await root.getEntry("album-previews-v1"); }
        catch (_) { return root.createFolder("album-previews-v1"); }
    }
    cacheName(key) {
        let hash = 2166136261;
        for (const char of this.subject(key) || key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
        return (hash >>> 0).toString(16) + ".json";
    }
    async restore(key, legacyReference, notify = true) {
        if (await this.restoreRecord(key, undefined, notify) || !legacyReference || this.get(key)) return;
        const legacyKey = JSON.parse(key);
        if (!legacyKey[3]) return;
        legacyKey[1] = legacyReference;
        await this.restoreRecord(JSON.stringify(legacyKey), JSON.parse(key)[1], notify);
    }
    async restoreRecord(key, newReference, notify = true) {
        try {
            const record = JSON.parse(await (await (await this.cacheFolder()).getEntry(this.cacheName(key))).read());
            if (record.version !== 2 || (record.key !== key && (!this.subject(key) || this.subject(record.key) !== this.subject(key)))) return;
            const value = record.value;
            if (value?.status !== "ready" || !value.src?.startsWith("data:image/") || !(value.aspect > 0) || !Array.isArray(value.regions)) return;
            let repaired = false;
            for (const region of value.regions) {
                if (region.coverSrc?.startsWith("data:image/png;base64,137,80,78,71,")) {
                    const values = region.coverSrc.split(",").slice(1).map(Number);
                    if (!values.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return;
                    region.coverSrc = "data:image/png;base64," + previewBase64(new Uint8Array(values));
                    repaired = true;
                }
            }
            // A completed render or active job always wins over a delayed disk read.
            const restoredKey = JSON.parse(record.key);
            if (newReference) restoredKey[1] = newReference;
            const destination = JSON.stringify(restoredKey);
            const currentSubject = this.subject(destination);
            if (!this.get(destination) && (!newReference || !currentSubject || !this.latestReady.has(currentSubject))) {
                this.set(destination, value, repaired || !!newReference, notify);
            }
            return true;
        } catch (_) { /* Missing/corrupt cache stays explicitly refreshable. */ }
    }
    key(projectId, sheet, template, photos = []) {
        const ids = new Set((sheet?.slots || []).map(slot => String(slot.photoId)));
        return JSON.stringify([projectId, template?.fileReference || template?.fileName || template?.name,
            sheet ? [sheet.id, sheet.slots, sheet.typographyAssignments || [],
                photos.filter(photo => ids.has(String(photo.id))).map(photo => [photo.id, photo.modified, photo.fileSize]), ...(sheet.slotLayout?.length ? [sheet.slotLayout] : [])] : null,
            this.versions.get(JSON.stringify([projectId, template?.fileReference || template?.fileName || template?.name])) || null]);
    }
    subject(key) {
        try {
            const [projectId, templateRef, sheet, version] = JSON.parse(key);
            return sheet ? JSON.stringify([projectId, templateRef, sheet[0], version]) : null;
        } catch (_) { return null; }
    }
    get(key) { return this.entries.get(key) || this.templates.get(key); }
    persistPreview(key, value) {
        this.writes = this.writes.catch(() => {}).then(async () => {
            const file = await (await this.cacheFolder()).createFile(this.cacheName(key), {overwrite: true});
            await file.write(JSON.stringify({version: 2, key, value}));
        }).catch(error => console.warn("Preview cache save failed", error?.message));
    }
    set(key, value, persist = true, notify = true) {
        if (persist && this.disk && value?.status === "ready") this.persistPreview(key, value);
        this.entries.delete(key); this.entries.set(key, value);
        while (this.entries.size > 12) this.entries.delete(this.entries.keys().next().value);
        const subject = this.subject(key);
        if (!subject && value?.status === "ready") {
            this.templates.delete(key); this.templates.set(key, value);
            while (this.templates.size > 128) this.templates.delete(this.templates.keys().next().value);
        }
        if (subject && value?.status === "ready") {
            this.latestReady.delete(subject); this.latestReady.set(subject, {key, value});
            while (this.latestReady.size > 128) this.latestReady.delete(this.latestReady.keys().next().value);
        }
        if (this.shapeUrls.size) this.releaseUnusedShapes();
        if (notify) RefreshService.refresh();
    }
    resolve(projectId, sheet, template, photos = []) {
        const key = this.key(projectId, sheet, template, photos);
        const exact = this.get(key);
        const subject = this.subject(key);
        const fallback = subject ? this.latestReady.get(subject) : null;
        const rendered = exact?.status === "ready" ? { key, value: exact } : fallback;
        const image = rendered?.value || this.get(this.key(projectId, null, template));
        const snapshot = rendered ? JSON.parse(rendered.key)[2] : null;
        const imageBase = snapshot ? {
            slots: snapshot[1] || [],
            typographyAssignments: snapshot[2] || [],
            slotLayout: snapshot[4] || []
        } : { slots: [], typographyAssignments: [], slotLayout: [] };
        return { key, exact, image, imageBase, dirty: !!sheet && image?.status === "ready" && exact?.status !== "ready" };
    }
    releaseUnusedShapes() {
        const used = new Set([...this.templates.values(), ...this.entries.values(), ...[...this.latestReady.values()].map(item => item.value)]
            .flatMap(value => (value?.regions || []).map(region => region.coverSrc).filter(Boolean)));
        for (const url of this.shapeUrls) if (!used.has(url)) { URL.revokeObjectURL(url); this.shapeUrls.delete(url); }
    }
    clear() { this.entries.clear(); this.latestReady.clear(); this.templates.clear(); this.releaseUnusedShapes(); }
    begin(key) { const job = {}; this.set(key, {status: "rendering", job}); return job; }
    fail(key, job) { if (this.get(key)?.job === job) this.set(key, {status: "error"}); }
    async capture(key, documentId, job = this.begin(key), cancelled = () => false, steps = []) {
        let pixels, canvasBounds, resolution = 72, orientations = {}, covers = {}, textPreview = null, layoutPreview = null,layerStack = null;
        try {
            if (cancelled()) throw new Error("Preview interrupted");
            const data = await this.modal(async () => {
            const doc = [...(app?.documents || [])].find(doc => doc.id === documentId);
            if(doc)layerStack=await captureLayerStack(this.api,doc,steps);
            if (this.actions?.batchPlay) for (const step of steps) {
                try {
                    const [descriptor] = await this.actions.batchPlay([{_obj: "get", _target: [
                        {_property: "smartObjectMore"}, {_ref: "layer", _id: step.slotLayerId},
                        {_ref: "document", _id: documentId}]}], {});
                    const t = descriptor?.smartObjectMore?.transform;
                    if (t?.length === 8 && t.every(Number.isFinite)) orientations[step.slotLayerId] = {
                        flipX: t[2] < t[0], flipY: t[7] < t[1],
                        supported: Math.abs(t[3] - t[1]) < 1 && Math.abs(t[6] - t[0]) < 1};
                } catch (_) { /* Composite stays available when geometry cannot be read. */ }
            }
            if (doc && this.api.getLayerMask && this.actions?.batchPlay) for (const step of steps) {
                try { covers[step.slotLayerId] = await captureSlotShape(this.api, this.actions, doc, step, cancelled); }
                catch (error) { console.warn("PSD_SLOT_SHAPE_PREVIEW_FAILED", step.slotLayerId, error?.message); }
            }
            if (doc) {
                try {
                    textPreview = await captureTextPreview(this.api, doc, async () => {
                        if(doc) {try {layoutPreview=await captureSlotLayoutPreview(this.api,doc,steps,this.actions);} catch(error) {if(error.code==="SLOT_PREVIEW_RESTORE_FAILED")throw error;console.warn("SLOT_LAYOUT_PREVIEW_FAILED",error.message);}}
                        const clean = {};
                        if (this.api.getLayerMask && this.actions?.batchPlay) for (const step of steps)
                            clean[step.slotLayerId] = await captureSlotShape(this.api, this.actions, doc, step, cancelled);
                        return clean;
                    }, cancelled, this.actions);
                } catch (error) { if (["TEXT_PREVIEW_RESTORE_FAILED","SLOT_PREVIEW_RESTORE_FAILED"].includes(error?.code)) throw error; console.warn("PSD_TEXT_PREVIEW_UNAVAILABLE", error?.message); }
            }
            if(doc && !layoutPreview) { try { layoutPreview=await captureSlotLayoutPreview(this.api,doc,steps,this.actions); } catch(error) {if(error.code==="SLOT_PREVIEW_RESTORE_FAILED")throw error;console.warn("SLOT_LAYOUT_PREVIEW_FAILED",error.message);} }
            if(layoutPreview&&layerStack)layoutPreview={...layoutPreview,layers:layerStack.map(layer=>{
                const text=textPreview?.layers?.find(t=>String(t.layerId)===String(layer.nativeId));
                return text?.spriteSrc?{...layer,src:text.spriteSrc,x:text.x,y:text.y,width:text.width,height:text.height}:layer;
            })};
            resolution = Number(doc?.resolution) || 72;
            canvasBounds = doc ? {left: 0, top: 0, right: Number(doc.width), bottom: Number(doc.height)} : null;
            pixels = await this.api.getPixels({documentID: documentId,
                ...(doc ? {sourceBounds: {left: 0, top: 0, right: Number(doc.width), bottom: Number(doc.height)}} : {}),
                targetSize: {width: 1400},
                colorSpace: "RGB", colorProfile: "sRGB IEC61966-2.1", componentSize: 8, applyAlpha: true});
            return this.api.encodeImageData({imageData: pixels.imageData, base64: true});
            }, {commandName: "Render preview"});
            if (cancelled()) throw new Error("Preview interrupted");
            if (this.get(key)?.job !== job) return;
            Object.values(covers).filter(url => url?.startsWith("blob:")).forEach(url => this.shapeUrls.add(url));
            this.set(key, {status: "ready", template: !this.subject(key), src: "data:image/jpeg;base64," + data,
                aspect: pixels.imageData.width / pixels.imageData.height, textPreview,
                width:canvasBounds?.right, height:canvasBounds?.bottom, resolution, layoutPreview,
                regions: previewSlotRegions(steps, pixels.sourceBounds || canvasBounds, pixels.sourceBounds ? (pixels.level || 0) : 0)
                    .map(region => ({...region, ...orientations[region.id], coverSrc: covers[region.id] || null, id:steps.find(s=>String(s.slotLayerId)===String(region.id))?.logicalSlotId ?? region.id}))});
            await this.writes;
        } catch (error) { console.warn("PSD_PREVIEW_FAILED", error?.message); this.fail(key, job); }
        finally {
            try { pixels?.imageData?.dispose(); } catch (_) {}
            for (const url of Object.values(covers)) if (url?.startsWith("blob:") && !this.shapeUrls.has(url)) URL.revokeObjectURL(url);
        }
    }
}
export const PsdPreviews = new PsdPreviewStore();
PsdPreviews.disk = true;

export default class TemplateDocumentReader {

    constructor({
        projectEngine,
        documentManager = new DocumentManager(),
        layerTreeReader = new TemplateLayerTreeReader()
    } = {}) {

        if (!projectEngine) {
            throw new Error("ProjectEngine is required.");
        }

        this.projectEngine = projectEngine;
        this.documentManager = documentManager;
        this.layerTreeReader = layerTreeReader;
        this.previewLayouts = new Map();
        this.previewLayoutProjectId = null;
        this.ownedDocument = null;

    }

    async listTemplateRecords(onAccessError) {
        const local = await listTemplateFiles(this.getTemplatesFolder(), onAccessError);
        const set = this.projectEngine.getProject()?.metadata?.albumSettings?.templateSet;
        if (!set?.token) return local;
        let folder;
        try {
            folder = await storage.localFileSystem.getEntryForPersistentToken(set.token);
        } catch {
            throw new Error(`Cannot open the linked template set “${set.name}”. Reconnect its drive or restore access to the folder.`);
        }
        const shared = await listTemplateFiles(folder, onAccessError);
        const localReferences = new Set(local.map(item => item.reference));
        return [...local, ...shared.filter(item => !localReferences.has(item.reference))];
    }

    async listTemplates() {
        return (await this.listTemplateRecords()).map(item => item.file);
    }

    async findRegisteredTemplate(descriptor, templateRecords = null) {
        const records = (templateRecords ?? await this.listTemplateRecords()).map(item => ({
            ...item, name: item.file.name, nativePath: item.file.nativePath
        }));
        const matches = matchingTemplateFiles(records, descriptor);
        if (matches.length !== 1) throw new Error(matches.length
            ? `Multiple PSDs match ${descriptor?.fileName || descriptor?.name}. Refresh templates and resolve the duplicate.`
            : `Registered PSD is missing: ${descriptor?.fileReference || descriptor?.name || "template"}.`);
        return matches[0].file;
    }

    async readDesignTemplate(descriptor, records, cancelled = () => false) {
        const projectId = this.projectEngine.getProject()?.metadata?.id;
        const key = PsdPreviews.key(projectId, null, descriptor);
        const cacheParts = JSON.parse(key);
        cacheParts[3] = "design:" + (cacheParts[3] || "");
        const diskKey = JSON.stringify(cacheParts);
        if (!PsdPreviews.get(key)) {
            await PsdPreviews.restore(diskKey, undefined, false);
            const restored = PsdPreviews.get(diskKey);
            if (restored?.lightweight && !cancelled()) PsdPreviews.set(key, restored, false, false);
            if (restored) { PsdPreviews.entries.delete(diskKey); PsdPreviews.templates.delete(diskKey); }
        }
        const cached = PsdPreviews.get(key);
        if (cached?.status === "ready" && cached.width && cached.height && cached.regions.length) {
            return {...descriptor, width: cached.width, height: cached.height, resolution: cached.resolution, smartObjects: cached.smartObjects || cached.regions.map(region => ({
                layerId: region.id,
                bounds: {left: region.x * cached.width, top: region.y * cached.height,
                    right: (region.x + region.width) * cached.width, bottom: (region.y + region.height) * cached.height}
            }))};
        }
        const file = await this.findRegisteredTemplate(descriptor, records);
        if (cancelled()) return null;
        const layout = await readPsdDesignPreview(await file.read({format: storage.formats.binary}), cancelled);
        if (cancelled() || projectId !== this.projectEngine.getProject()?.metadata?.id) return null;
        const registeredIds = new Set((descriptor.smartObjects || []).map(item => String(item.layerId)));
        const smartObjects = registeredIds.size
            ? layout.smartObjects.filter(item => registeredIds.has(String(item.layerId))) : layout.smartObjects;
        const regions = previewSlotRegions(smartObjects.map(slot => ({slotLayerId: slot.layerId, slotBounds: slot.bounds})),
            {left: 0, top: 0, right: layout.width, bottom: layout.height});
        if (!cached || !cached.regions.length) {
            const value = {
                status: "ready", template: true, lightweight: true, src: layout.src, smartObjects,
                width: layout.width, height: layout.height, resolution: layout.resolution,
                aspect: layout.width / layout.height, regions
            };
            PsdPreviews.set(key, value, false, false);
            if (layout.src && cacheParts[3] !== "design:") PsdPreviews.persistPreview(diskKey, value);
        }
        return {...descriptor, width: layout.width, height: layout.height, resolution: layout.resolution, smartObjects};
    }

    async read(templateFile) {

        const file = await this.requireProjectTemplate(
            templateFile
        );
        let document = null;

        try {
            document = await this.openDocument(file);
            await this.documentManager.activate(document);

            const layerTree = this.layerTreeReader.read(document);
            const project = this.projectEngine.getProject();
            await PsdPreviews.capture(PsdPreviews.key(project?.metadata?.id, null, {name: file.name}), document.id, undefined, undefined,
                this.layerTreeReader.smartObjects().map(slot => ({slotLayerId: slot.layerId, slotBounds: slot.bounds})));

            return {
                documentId: document.id,
                name: document.title || file.name,
                filePath: file.nativePath || document.path || file.name,
                width: this.number(document.width),
                height: this.number(document.height),
                resolution: this.number(document.resolution),
                colorMode: document.mode || null,
                bitDepth: document.bitsPerChannel || null,
                layerCount: document.layers?.length || 0,
                layerTree,
                smartObjects: this.layerTreeReader.smartObjects(),
                textLayers: this.layerTreeReader.textLayers()
            };
        }

        catch (error) {
            if (document && this.ownedDocument?.id === document.id) {
                try {
                    await this.close();
                } catch (cleanupError) {
                    const failure = new Error(
                        "The PSD could not be read and its Photoshop document could not be closed safely. Close the document manually before retrying."
                    );
                    failure.code = "TEMPLATE_READ_CLEANUP_FAILED";
                    failure.cause = error;
                    failure.cleanupError = cleanupError;
                    throw failure;
                }
            }
            throw error;
        }

    }

    // Preview a disposable disk copy, never close or modify a working PSD.
    async previewRegisteredTemplate(descriptor, { capturePreview = true, templateRecords = null } = {}) {
        const file = await this.findRegisteredTemplate(descriptor, templateRecords);
        const projectId = this.projectEngine.getProject()?.metadata?.id;
        if (projectId !== this.previewLayoutProjectId) {
            this.previewLayouts.clear();
            this.previewLayoutProjectId = projectId;
        }
        const reference = descriptor.fileReference || file.name;
        const cacheKey = JSON.stringify([reference, file.nativePath]);
        let revision;
        if (file.getMetadata) {
            const metadata = await file.getMetadata();
            const version = JSON.stringify([metadata.size, metadata.dateModified]);
            PsdPreviews.versions.set(JSON.stringify([projectId, reference]), version);
            if (file.nativePath && Number.isFinite(metadata.size) && metadata.dateModified != null &&
                Number.isFinite(new Date(metadata.dateModified).getTime())) {
                revision = version;
                const cached = this.previewLayouts.get(cacheKey);
                if (!capturePreview && cached?.revision === revision) return cached.layout;
            }
        }
        const temp = await storage.localFileSystem.getTemporaryFolder();
        const folder = await temp.createFolder(`albumai-preview-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        const copy = await file.copyTo(folder);
        const previous = this.documentManager.active;
        let document, layout;
        try {
            document = await this.documentManager.open(copy);
            const tree = new TemplateLayerTreeReader();
            tree.read(document);
            const project = this.projectEngine.getProject();
            if (capturePreview) await PsdPreviews.capture(PsdPreviews.key(project?.metadata?.id, null, descriptor), document.id, undefined, undefined,
                tree.smartObjects().map(slot => ({slotLayerId: slot.layerId, slotBounds: slot.bounds})));
            layout = {smartObjects: tree.smartObjects(), textLayers: tree.textLayers(),
                width: this.number(document.width), height: this.number(document.height)};
        } finally {
            if (document) await this.documentManager.close(document, {save: false});
            if (previous && this.documentManager.byId(previous.id)) await this.documentManager.activate(previous);
            await copy.delete();
            await folder.delete();
        }
        if (revision && projectId === this.previewLayoutProjectId) {
            this.previewLayouts.set(cacheKey, {revision, layout});
        }
        return layout;
    }

    async resolveRegisteredTemplate(descriptor) {

        const file = await this.findRegisteredTemplate(descriptor);

        return this.read(file);

    }

    getTemplatesFolder() {

        const project = this.projectEngine.getProject();
        const folder = project?.workspace?.templates;

        if (!folder) {
            throw new Error(
                "Open a project before reading PSD templates."
            );
        }

        return folder;

    }

    async close() {

        this.releaseClosedOwnedDocument();

        const document = this.ownedDocument;

        if (!document) {
            return false;
        }

        try {

            await this.documentManager.close(document, {
                save: false
            });

            if (this.ownedDocument?.id === document.id) {
                this.ownedDocument = null;
            }

            return true;

        }

        finally {

            this.layerTreeReader.clear();

        }

    }

    async openDocument(file) {

        this.releaseClosedOwnedDocument();

        const existing = this.findOpenDocument(file);

        if (existing) {
            try {
                await this.documentManager.close(existing, { save: false });
            } catch {
                // Best effort close
            }
        }

        // The reader owns only one temporary PSD at a time. Releasing the
        // previous one keeps project batches from retaining documents between
        // queue items.
        if (this.ownedDocument) {
            await this.close();
        }

        const document = await this.documentManager.open(file);

        this.ownedDocument = document;

        return document;

    }

    findOpenDocument(file) {

        const documents = this.documentManager.documents;

        return documents.find(document => {

            if (
                file.nativePath &&
                document.path &&
                file.nativePath === document.path
            ) {
                return true;
            }

            return (
                this.ownedDocument?.id === document.id &&
                document.title === file.name
            );

        }) || null;

    }

    releaseClosedOwnedDocument() {

        if (!this.ownedDocument) {
            return;
        }

        const exists = this.documentManager.documents.some(
            document => document.id === this.ownedDocument.id
        );

        if (!exists) {
            this.ownedDocument = null;
            this.layerTreeReader.clear();
        }

    }

    async requireProjectTemplate(templateFile) {

        if (!templateFile || !templateFile.isFile) {
            throw new Error("Select a PSD template file.");
        }

        const templates = await this.listTemplates();
        const matches = templates.filter(entry => entry === templateFile ||
            (templateFile.nativePath && entry.nativePath === templateFile.nativePath) ||
            (!templateFile.nativePath && entry.name === templateFile.name));
        const template = matches.length === 1 ? matches[0] : null;

        if (!template) {
            throw new Error(
                "PSD template must be in the active Project/Templates folder."
            );
        }

        return template;

    }

    number(value) {

        if (typeof value === "number") {
            return value;
        }

        if (typeof value?.value === "number") {
            return value.value;
        }

        const number = Number(value);

        return Number.isFinite(number) ? number : null;

    }

}
