import ProjectThumbnailCache from "../cache/ProjectThumbnailCache";
import ThumbnailCache from "../cache/ThumbnailCache";
import BrowserDecodeScheduler from "./BrowserDecodeScheduler";
import ImageSourceCapabilityService from "./ImageSourceCapabilityService";
import PhotoBrowserPerformance from "./PhotoBrowserPerformance";
import { getCanonicalPhotoEntry } from "./PhotoFileEntry";
import { previewBase64 } from "../utils/PreviewPixels";

const MAX_DIAGNOSTIC_SAMPLES = 10;
const PROFILE_CONFIGURATION = Object.freeze({
    draft: {
        suffix: "thumb-draft-v1", maxEdge: 160, embeddedOnly: true, priority: 1,
        successEvent: "THUMBNAIL_DRAFT_SUCCESS", failureEvent: "THUMBNAIL_DRAFT_UNAVAILABLE"
    },
    thumbnail: {
        suffix: "thumb-512-jpeg-v7",
        maxEdge: 512,
        quality: 0.75,
        priority: 1,
        successEvent: "THUMBNAIL_GENERATION_SUCCESS",
        failureEvent: "THUMBNAIL_GENERATION_FAILURE"
    },
    preview: {
        suffix: "screen-1536-v3",
        maxEdge: 1536,
        quality: 0.85,
        priority: 0,
        successEvent: "PREVIEW_GENERATION_SUCCESS",
        failureEvent: "PREVIEW_GENERATION_FAILURE"
    }
});

function timestampValue(value) {

    if (value instanceof Date) return value.getTime();
    if (typeof value === "number") return value;
    if (!value) return 0;
    return new Date(value).getTime() || 0;

}

function fileIdentity(photo) {

    if (!photo) return null;
    const { candidate } = getCanonicalPhotoEntry(photo);
    const identity = candidate?.nativePath ||
        photo.id ||
        candidate?.name ||
        photo.name;
    if (!identity) return null;

    const modified = timestampValue(
        photo.modified ||
        candidate?.modified ||
        candidate?.lastModified
    );
    const size = photo.fileSize || candidate?.size || 0;
    return `${identity}|${modified}|${size}`;

}

function profileConfiguration(profile) {

    const reviewEdge = /^review-(\d+)$/.exec(profile || "");
    if (reviewEdge) {
        const maxEdge = Math.max(1, Math.min(65535, Number(reviewEdge[1])));
        return { ...PROFILE_CONFIGURATION.preview,
            suffix: `screen-${maxEdge}-v3`, maxEdge, quality: maxEdge <= 1920 ? 0.82 : 0.9 };
    }
    return PROFILE_CONFIGURATION[profile] ||
        PROFILE_CONFIGURATION.thumbnail;

}

export function getThumbnailCacheKey(photo, profile = "thumbnail") {

    const identity = fileIdentity(photo);
    const configuration = profileConfiguration(profile);
    return identity ? `${identity}|${configuration.suffix}` : null;

}

function getSourceCacheKey(photo, profile) {

    return getThumbnailCacheKey(photo, profile);

}

function getContentCacheKey(contentIdentity, profile) {

    if (!contentIdentity) return null;
    const configuration = profileConfiguration(profile);
    return `jpeg-content-${contentIdentity}|${configuration.suffix}`;

}

function anonymizedPhotoIdentity(sourceKey) {

    let hash = 2166136261;
    const value = String(sourceKey || "unknown");
    for (let index = 0; index < value.length; index++) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return `photo-${(hash >>> 0).toString(16).padStart(8, "0")}`;

}

function generationFailureReason(error) {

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
    if (error?.name === "EmbeddedPreviewUnsupportedFormatError") {
        return "UNSUPPORTED_FORMAT";
    }
    if (error?.name === "TimeoutError") return "TIMEOUT";
    return "IMAGE_GENERATION_FAILED";

}

export class ThumbnailService {

    constructor() {

        this.generation = 0;
        this.projectThumbnailCache = new ProjectThumbnailCache();
        this.savedThumbnailSampleGeneration = null;
        this.workspaceGeneration = 0;
        this.acceptingRequests = false;
        this.inFlight = new Map();
        this.requestContexts = new Map();
        this.requestUsers = new Map();
        this.cacheAliases = new Map();
        this.cacheAliasCounts = new Map();
        this.failures = new Set();
        this.reportedFailures = new Set();
        this.loadStates = new Map();
        this.diagnosticCounts = new Map();
        this.reviewCacheSizes = new Map();
        // This is a deliberately path-free, read-only runtime diagnostic used
        // by the Photoshop/UXP release checklist. Keep it available in the
        // production bundle that is actually being qualified.
        globalThis.__ALBUMAI_ALB042_RUNTIME_SUMMARY__ =
            () => this.emitRuntimeSummary("explicit");

    }

    getCachedThumbnail(photo, {
        profile = "thumbnail"
    } = {}) {

        const key = getThumbnailCacheKey(photo, profile);
        const sourceKey = getSourceCacheKey(photo, profile);
        return key
            ? this.getCachedSource(key) ||
                (
                    sourceKey !== key
                        ? this.getCachedSource(sourceKey)
                        : null
                )
            : null;

    }

    getSource(photo, {
        profile = "thumbnail",
        priority = null,
        workspaceGeneration = this.workspaceGeneration
    } = {}) {

        const key = getThumbnailCacheKey(photo, profile);
        const sourceKey = getSourceCacheKey(photo, profile);
        if (!key) {
            this.traceBounded(
                "IMAGE_SOURCE_RESOLUTION_FAILURE",
                profile,
                {
                    profile,
                    errorName: "MissingPhotoIdentity"
                }
            );
            return Promise.resolve(null);
        }
        if (
            !this.acceptingRequests ||
            workspaceGeneration !== this.workspaceGeneration
        ) {
            this.traceBounded(
                "STALE_IMAGE_REQUEST_REJECTED",
                `${profile}:inactive-workspace`,
                { profile, workspaceGeneration }
            );
            return Promise.resolve(null);
        }

        const cached = this.getCachedSource(key) ||
            (
                sourceKey !== key
                    ? this.getCachedSource(sourceKey)
                    : null
            );
        if (cached) {
            this.loadStates.set(key, "ready");
            PhotoBrowserPerformance.cacheHit();
            return Promise.resolve(cached);
        }
        PhotoBrowserPerformance.cacheMiss();

        const configuration = profileConfiguration(profile);
        const requestPriority = priority == null
            ? configuration.priority
            : priority;
        if (this.failures.has(sourceKey)) return Promise.resolve(null);
        if (this.inFlight.has(sourceKey)) {
            if (this.requestContexts.get(sourceKey)?.isCancelled()) {
                return this.inFlight.get(sourceKey).then(() => new Promise(resolve => {
                    setTimeout(() => resolve(this.getSource(photo, { profile, priority, workspaceGeneration })), 0);
                }));
            }
            BrowserDecodeScheduler.reprioritize(
                sourceKey,
                requestPriority
            );
            return this.inFlight.get(sourceKey);
        }

        const requestGeneration = this.generation;
        const lifecycle = this.createRequestLifecycle({
            profile,
            requestGeneration,
            workspaceGeneration
        });
        let settleRequest = null;
        const pending = new Promise(resolve => {
            let settled = false;
            const finish = value => {
                if (settled) return;
                settled = true;
                resolve(value);
            };
            settleRequest = finish;

            const accepted = BrowserDecodeScheduler.request(
                sourceKey,
                release => {
                    ImageSourceCapabilityService.renderProfile(
                        photo,
                        {
                            maxEdge: configuration.maxEdge,
                            embeddedOnly: configuration.embeddedOnly,
                            thumbnailJpeg: profile === "thumbnail",
                            quality: configuration.quality,
                            lifecycle,
                            resolveCachedSource: contentIdentity => {
                                const cacheKey = getContentCacheKey(
                                    contentIdentity,
                                    profile
                                );
                                const source = cacheKey
                                    ? ThumbnailCache.get(cacheKey)
                                    : null;
                                return source
                                    ? { source, cacheKey }
                                    : null;
                            }
                        }
                    ).then(result => {
                        try {
                            lifecycle.throwIfCancelled(
                                "before-cache-publication"
                            );
                        } catch (error) {
                            this.traceBounded(
                                "STALE_IMAGE_RESULT_REJECTED",
                                `${profile}:stale`,
                                {
                                    profile,
                                    checkpoint:
                                        error && error.checkpoint,
                                    workspaceGeneration
                                }
                            );
                            if (result?.ownedObjectUrl) {
                                ImageSourceCapabilityService.dispose(
                                    result.source
                                );
                            }
                            finish(null);
                            return;
                        }

                        const cacheKey = result.cacheKey ||
                            getContentCacheKey(
                                result.contentIdentity,
                                profile
                            ) ||
                            key;
                        ThumbnailCache.set(cacheKey, result.source, result.bytes?.byteLength ??
                            (result.width || configuration.maxEdge) * (result.height || configuration.maxEdge) * 4);
                        if (profile === "thumbnail" && result.bytes) {
                            void this.projectThumbnailCache.write(key, result);
                        }
                        this.setCacheAlias(key, cacheKey);
                        if (profile === "preview" || profile.startsWith("review-")) {
                            this.limitReviewCache(cacheKey, (result.width || configuration.maxEdge) *
                                (result.height || configuration.maxEdge) * 4);
                        }
                        this.loadStates.set(key, "ready");
                        PhotoBrowserPerformance.recordGenerationOutcome({
                            profile,
                            success: true
                        });
                        this.traceBounded(
                            configuration.successEvent,
                            `${profile}:success`,
                            {
                                profile,
                                width: result.width,
                                height: result.height,
                                format: result.format,
                                strategy: result.strategy,
                                reduced: result.reduced
                            }
                        );
                        finish(result.source);
                    }).catch(error => {
                        if (error?.name === "StaleImageRequestError") {
                            this.traceBounded(
                                "STALE_IMAGE_RESULT_REJECTED",
                                `${profile}:cancelled`,
                                {
                                    profile,
                                    checkpoint:
                                        error && error.checkpoint,
                                    workspaceGeneration
                                }
                            );
                        } else if (profile === "draft" && error?.name === "EmbeddedJpegUnavailableError") {
                            this.failures.add(sourceKey);
                        } else if (!lifecycle.isCancelled()) {
                            this.recordFailure(
                                photo,
                                profile,
                                sourceKey,
                                error
                            );
                        }
                        finish(null);
                    }).finally(release);
                },
                {
                    priority: requestPriority,
                    timeoutMs: 30000,
                    onTimeout: () => {
                        if (!lifecycle.isCancelled()) {
                            lifecycle.cancelled = true;
                            const error = new Error(
                                "Image generation timed out."
                            );
                            error.name = "TimeoutError";
                            this.recordFailure(
                                photo,
                                profile,
                                sourceKey,
                                error
                            );
                        }
                        finish(null);
                    },
                    onCancel: ({ active } = {}) => {
                        lifecycle.cancelled = true;
                        if (!active) {
                            try {
                                lifecycle.throwIfCancelled("before-read");
                            } catch (error) {
                                this.traceBounded(
                                    "STALE_IMAGE_RESULT_REJECTED",
                                    `${profile}:before-read`,
                                    {
                                        profile,
                                        checkpoint:
                                            error && error.checkpoint,
                                        workspaceGeneration
                                    }
                                );
                            }
                        }
                        finish(null);
                    },
                    generation: workspaceGeneration
                }
            );

            if (!accepted) {
                lifecycle.cancelled = true;
                finish(null);
            }
        }).finally(() => {
            if (this.inFlight.get(sourceKey) === pending) {
                this.inFlight.delete(sourceKey);
            }
            if (this.requestContexts.get(sourceKey) === lifecycle) {
                this.requestContexts.delete(sourceKey);
            }
        });

        this.loadStates.set(key, "loading");
        this.inFlight.set(sourceKey, pending);
        this.requestContexts.set(sourceKey, lifecycle);
        // Keep the cancellation closure alive until the scheduler accepts the
        // request. This also makes an immediate clear() deterministic.
        pending.cancel = () => settleRequest?.(null);
        return pending;

    }

    setProjectThumbnailFolder(folder) {
        this.projectThumbnailCache.folder = folder || null;
    }

    async loadSavedThumbnail(photo, workspaceGeneration) {
        const key = getThumbnailCacheKey(photo);
        if (!key || !this.isWorkspaceGenerationCurrent(workspaceGeneration)) return null;
        const cached = this.getCachedSource(key);
        if (cached) return cached;
        const measure = this.savedThumbnailSampleGeneration !== workspaceGeneration;
        if (measure) this.savedThumbnailSampleGeneration = workspaceGeneration;
        const started = measure ? PhotoBrowserPerformance.timestamp() : null;
        const stages = measure ? {} : null;
        let checkpoint = started;
        const recordStage = measure ? (stage, value) => {
            if (value !== undefined) {
                stages[stage] = value;
                return;
            }
            const completed = PhotoBrowserPerformance.timestamp();
            stages[stage] = (stages[stage] || 0) + PhotoBrowserPerformance.duration(checkpoint, completed);
            checkpoint = completed;
        } : undefined;
        const saved = await this.projectThumbnailCache.read(key, recordStage,
            () => this.isWorkspaceGenerationCurrent(workspaceGeneration));
        if (measure && this.isWorkspaceGenerationCurrent(workspaceGeneration)) {
            PhotoBrowserPerformance.recordSavedThumbnailLookup(started, Boolean(saved), stages);
        }
        if (!saved || !this.isWorkspaceGenerationCurrent(workspaceGeneration)) return null;
        const existing = this.getCachedSource(key);
        if (existing) return existing;
        const source = `data:image/jpeg;base64,${previewBase64(saved.bytes)}`;
        ThumbnailCache.set(key, source, source.length * 2);
        this.loadStates.set(key, "ready");
        return source;
    }

    getThumbnail(photo, options = {}) {

        return this.getSource(photo, {
            ...options,
            profile: "thumbnail"
        });

    }

    holdBackgroundRefinements() { return BrowserDecodeScheduler.holdRefinements(); }

    // Only Space preview uses review-* profiles. Cancel departed-photo jobs
    // without disturbing the Library's shared thumbnail queue.
    cancelReviewRequests(exceptPhoto = null) {
        const identity = exceptPhoto ? fileIdentity(exceptPhoto) : null;
        for (const [key, context] of this.requestContexts) {
            if (!context.profile?.startsWith("review-")) continue;
            if (identity && key.startsWith(`${identity}|`)) continue;
            BrowserDecodeScheduler.cancel(key);
        }
    }

    retainRequest(photo, profile) {
        const key = getThumbnailCacheKey(photo, profile);
        this.requestUsers.set(key, (this.requestUsers.get(key) || 0) + 1);
        return () => {
            const remaining = (this.requestUsers.get(key) || 1) - 1;
            if (remaining) this.requestUsers.set(key, remaining);
            else {
                this.requestUsers.delete(key);
                BrowserDecodeScheduler.cancel(key, {queuedOnly: profile === "thumbnail" || profile === "draft"});
            }
        };
    }

    limitReviewCache(key, bytes) {
        this.reviewCacheSizes.delete(key);
        this.reviewCacheSizes.set(key, bytes);
        let total = [...this.reviewCacheSizes.values()].reduce((sum, size) => sum + size, 0);
        // A small recent-photo cache, ~32 MiB decoded estimate. The current
        // original at 100% may exceed this budget; older levels are evicted.
        for (const [oldest, size] of this.reviewCacheSizes) {
            if (oldest === key || (this.reviewCacheSizes.size <= 8 && total <= 32 * 1024 * 1024)) break;
            ThumbnailCache.remove(oldest);
            this.deleteAliasesForTarget(oldest);
            this.reviewCacheSizes.delete(oldest);
            total -= size;
        }
    }

    clearReviewPreviews({ keepSmall = false } = {}) {
        this.cancelReviewRequests();
        for (const [key, size] of this.reviewCacheSizes) {
            if (keepSmall && size <= 16 * 1024 * 1024) continue;
            ThumbnailCache.remove(key);
            this.deleteAliasesForTarget(key);
            this.reviewCacheSizes.delete(key);
        }
    }

    getPreview(photo, options = {}) {

        return this.getSource(photo, {
            ...options,
            profile: "preview"
        });

    }

    async getThumbnailResult(photo, options = {}) {

        const cacheKey = getThumbnailCacheKey(photo, "thumbnail");
        const source = await this.getThumbnail(photo, options);
        return {
            status: source ? "READY" : "FAILED",
            cacheKey,
            source
        };

    }

    markLoadState(photo, state, profile = "thumbnail") {

        const key = getThumbnailCacheKey(photo, profile);
        if (key) this.loadStates.set(key, state);

    }

    rejectSource(
        photo,
        profile = "thumbnail",
        source = null,
        errorName = "ImageElementError"
    ) {

        const key = getThumbnailCacheKey(photo, profile);
        const sourceKey = getSourceCacheKey(photo, profile);
        if (!key) return;
        const resolvedKey = this.cacheAliases.get(key) || key;
        const cached = ThumbnailCache.get(resolvedKey);
        const shared = sourceKey !== key
            ? this.getCachedSource(sourceKey)
            : null;
        if (source && cached === source) {
            ThumbnailCache.remove(resolvedKey);
            this.deleteAliasesForTarget(resolvedKey);
        }
        if (source && shared === source) ThumbnailCache.remove(sourceKey);
        const error = new Error("The image element rejected the source.");
        error.name = errorName;
        this.recordFailure(
            photo,
            profile,
            sourceKey,
            error,
            "IMAGE_ELEMENT_REJECTED"
        );

    }

    getLoadState(photo, profile = "thumbnail") {

        const key = getThumbnailCacheKey(photo, profile);
        return key
            ? this.loadStates.get(key) || "idle"
            : "unavailable";

    }

    retainSource(source) {

        ThumbnailCache.retainSource(source);

    }

    releaseSource(source) {

        ThumbnailCache.releaseSource(source);

    }

    restoreCachedThumbnail(photo) {

        const source = this.getCachedThumbnail(photo);
        if (!source) return null;
        photo.setThumbnail?.(source);
        photo.thumbnail = source;
        photo.loaded = true;
        return source;

    }

    hasCachedThumbnails() {

        return ThumbnailCache.size() > 0;

    }

    invalidatePhoto(photo) {

        const identity = fileIdentity(photo);
        const keys = new Set([getThumbnailCacheKey(photo, "draft"), getThumbnailCacheKey(photo, "thumbnail"),
            getThumbnailCacheKey(photo, "preview")]);
        for (const key of [...this.cacheAliases.keys(), ...this.loadStates.keys(), ...this.failures]) {
            if (identity && key.startsWith(`${identity}|screen-`)) keys.add(key);
        }
        for (const key of keys) {
            if (!key) continue;
            const hadAlias = this.cacheAliases.has(key);
            this.deleteCacheAlias(key);
            if (!hadAlias) ThumbnailCache.remove(key);
            this.failures.delete(key);
            this.loadStates.delete(key);
        }

    }

    recordFailure(
        photo,
        profile,
        sourceKey,
        error,
        reason = generationFailureReason(error)
    ) {

        const failureIdentity =
            anonymizedPhotoIdentity(sourceKey);
        const reportKey =
            `${this.generation}|${profile}|${failureIdentity}`;
        this.failures.add(sourceKey);
        this.loadStates.set(sourceKey, "error");
        if (this.reportedFailures.has(reportKey)) return;

        this.reportedFailures.add(reportKey);
        PhotoBrowserPerformance.recordGenerationOutcome({
            profile,
            success: false,
            failureIdentity
        });
        const configuration = profileConfiguration(profile);
        this.traceBounded(
            configuration.failureEvent,
            `${profile}:failure-diagnostics`,
            {
                photoName: photo?.name || null,
                photoIdentity: failureIdentity,
                profile,
                failureReason: reason,
                errorName: error?.name || "Error"
            }
        );

    }

    async clear({
        preserveCache = false,
        reason = "service-clear",
        workspaceGeneration = this.workspaceGeneration + 1
    } = {}) {

        this.generation++;
        this.workspaceGeneration = Math.max(
            this.workspaceGeneration,
            workspaceGeneration
        );
        this.acceptingRequests = false;
        ImageSourceCapabilityService.clear();
        const pendingRequests = [...this.inFlight.values()];
        for (const lifecycle of this.requestContexts.values()) {
            lifecycle.cancelled = true;
        }
        for (const [key, pending] of this.inFlight) {
            BrowserDecodeScheduler.cancel(key);
            pending.cancel?.();
        }
        this.failures.clear();
        this.reportedFailures.clear();
        this.loadStates.clear();
        this.diagnosticCounts.clear();
        if (!preserveCache) {
            this.reviewCacheSizes.clear();
            this.cacheAliases.clear();
            this.cacheAliasCounts.clear();
            ThumbnailCache.clear(reason);
        }
        await BrowserDecodeScheduler.whenIdle();
        await Promise.allSettled(pendingRequests);
        this.inFlight.clear();
        this.requestContexts.clear();
        return this.emitRuntimeSummary(reason);

    }

    activateWorkspace(workspaceGeneration) {

        if (workspaceGeneration !== this.workspaceGeneration) return false;
        this.acceptingRequests = true;
        return true;

    }

    getWorkspaceGeneration() {

        return this.workspaceGeneration;

    }

    isWorkspaceGenerationCurrent(workspaceGeneration) {

        return this.acceptingRequests &&
            workspaceGeneration === this.workspaceGeneration;

    }

    createRequestLifecycle({
        profile,
        requestGeneration,
        workspaceGeneration
    }) {

        const lifecycle = {
            profile,
            requestGeneration,
            workspaceGeneration,
            cancelled: false,
            cancellationRecorded: false,
            isCancelled: () =>
                lifecycle.cancelled ||
                requestGeneration !== this.generation ||
                workspaceGeneration !== this.workspaceGeneration ||
                !this.acceptingRequests,
            throwIfCancelled: checkpoint => {
                if (!lifecycle.isCancelled()) return;
                if (!lifecycle.cancellationRecorded) {
                    lifecycle.cancellationRecorded = true;
                    PhotoBrowserPerformance.recordStaleJobRejection(
                        checkpoint
                    );
                }
                const error = new Error(
                    "The image request belongs to a released workspace."
                );
                error.name = "StaleImageRequestError";
                error.checkpoint = checkpoint;
                throw error;
            }
        };
        return lifecycle;

    }

    emitRuntimeSummary(reason = "explicit") {

        return PhotoBrowserPerformance.emitRuntimeSummary({
            reason,
            thumbnailCacheEntries: ThumbnailCache.size(),
            ...BrowserDecodeScheduler.snapshot()
        });

    }

    getCachedSource(key) {

        if (!key) return null;
        const target = this.cacheAliases.get(key);
        if (target) {
            const source = ThumbnailCache.get(target);
            if (source) return source;
            this.deleteCacheAlias(key, false);
        }
        return ThumbnailCache.get(key);

    }

    setCacheAlias(alias, target) {

        const previous = this.cacheAliases.get(alias);
        if (previous === target) return;
        if (previous) this.deleteCacheAlias(alias);
        this.cacheAliases.set(alias, target);
        this.cacheAliasCounts.set(
            target,
            (this.cacheAliasCounts.get(target) || 0) + 1
        );

    }

    deleteCacheAlias(alias, removeUnreferenced = true) {

        const target = this.cacheAliases.get(alias);
        if (!target) return;
        this.cacheAliases.delete(alias);
        const remaining = Math.max(
            0,
            (this.cacheAliasCounts.get(target) || 1) - 1
        );
        if (remaining) {
            this.cacheAliasCounts.set(target, remaining);
            return;
        }
        this.cacheAliasCounts.delete(target);
        if (removeUnreferenced) ThumbnailCache.remove(target);

    }

    deleteAliasesForTarget(target) {

        for (const [alias, candidate] of this.cacheAliases) {
            if (candidate === target) this.cacheAliases.delete(alias);
        }
        this.cacheAliasCounts.delete(target);

    }

    traceBounded(operation, bucket, details) {

        const count = this.diagnosticCounts.get(bucket) || 0;
        if (count >= MAX_DIAGNOSTIC_SAMPLES) return;
        this.diagnosticCounts.set(bucket, count + 1);
        PhotoBrowserPerformance.trace(operation, details);

    }

}

export default new ThumbnailService();
