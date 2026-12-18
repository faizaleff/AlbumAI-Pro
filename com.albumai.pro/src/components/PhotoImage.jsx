import React, {
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from "react";
import PhotoBrowserPerformance from "../services/PhotoBrowserPerformance";
import ThumbnailService, {
    getThumbnailCacheKey
} from "../services/ThumbnailService";

/**
 * Resolve an image once per file/profile identity and retain the previous
 * successfully loaded source until a replacement fires onload.
 */
function PhotoImage({
    photo,
    profile = "thumbnail",
    initialProfile = null,
    requestDelay = 0,
    priority,
    role = "browser",
    alt = "",
    style,
    fallback = null,
    onImageLoad,
    onImageError
}) {

    const cacheKey = getThumbnailCacheKey(photo, profile);
    const [displayedSource, setDisplayedSource] = useState(
        () => ThumbnailService.getCachedThumbnail(photo, { profile }) ||
            (initialProfile ? ThumbnailService.getCachedThumbnail(photo, { profile: initialProfile }) ||
                ThumbnailService.getCachedThumbnail(photo, { profile: "thumbnail" }) : null) ||
            ThumbnailService.getCachedThumbnail(photo, { profile: "draft" })
    );
    const [pendingSource, setPendingSource] = useState(null);
    const [status, setStatus] = useState(
        () => displayedSource ? "loaded" : "loading"
    );
    const requestRef = useRef(0);
    const invariantRef = useRef(null);
    const pendingImage = pendingSource?.cacheKey === cacheKey ? pendingSource : null;
    const pendingImageSource = pendingImage?.source;

    useLayoutEffect(() => {
        if (role === "browser" && pendingImage?.saved) {
            PhotoBrowserPerformance.recordSavedThumbnailDisplay(photo.id, "committed");
        }
    }, [cacheKey, pendingImage, photo.id, role]);

    useEffect(() => {
        PhotoBrowserPerformance.photoImageMounted(role);
        return () => {
            if (invariantRef.current) {
                PhotoBrowserPerformance.verifyBrowserDocumentInvariant(
                    invariantRef.current,
                    role
                );
                invariantRef.current = null;
            }
            PhotoBrowserPerformance.photoImageUnmounted(role);
        };
    }, [role]);

    useLayoutEffect(() => {
        const sources = new Set(
            [displayedSource, pendingSource?.source].filter(Boolean)
        );
        for (const source of sources) {
            ThumbnailService.retainSource(source);
        }
        return () => {
            for (const source of sources) {
                ThumbnailService.releaseSource(source);
            }
        };
    }, [displayedSource, pendingSource]);

    useEffect(() => {
        const requestId = ++requestRef.current;
        const releaseRequest = ThumbnailService.retainRequest(photo, profile);
        const releaseDraft = profile === "thumbnail" ? ThumbnailService.retainRequest(photo, "draft") : () => {};
        const workspaceGeneration =
            ThumbnailService.getWorkspaceGeneration();
        let active = true;
        let requestTimer = null;
        setPendingSource(previous =>
            previous?.cacheKey === cacheKey ? previous : null
        );

        if (invariantRef.current) {
            PhotoBrowserPerformance.verifyBrowserDocumentInvariant(
                invariantRef.current,
                role
            );
        }
        invariantRef.current =
            PhotoBrowserPerformance.beginBrowserDocumentInvariant();

        const cached = ThumbnailService.getCachedThumbnail(photo, {
            profile
        });
        const request = cached
            ? Promise.resolve({ source: cached })
            : new Promise(resolve => {
                const requestSource = async () => {
                    if (!active) return;
                    if (profile === "thumbnail") {
                        const saved = await ThumbnailService.loadSavedThumbnail(photo, workspaceGeneration);
                        if (!active) return;
                        if (saved) {
                            if (role === "browser") {
                                PhotoBrowserPerformance.recordSavedThumbnailDisplay(photo.id, "sourceReady");
                            }
                            resolve({ source: saved, saved: true });
                            return;
                        }
                    }
                    if (profile === "thumbnail" && !displayedSource) {
                        const source = await ThumbnailService.getSource(photo, { profile: "draft", priority, workspaceGeneration });
                        if (!active) return;
                        if (source) setPendingSource({ source, cacheKey, draft: true });
                    }
                    // Let every visible embedded draft appear before expensive refinements.
                    ThumbnailService.getSource(photo, { profile,
                        priority,
                        workspaceGeneration }).then(source => resolve({ source }));
                };
                if (requestDelay && (role !== "design-draft" || displayedSource)) requestTimer = setTimeout(requestSource, requestDelay);
                else requestSource();
            });

        if (!displayedSource) setStatus("loading");
        request.then(({ source, saved }) => {
            if (!active || requestId !== requestRef.current) return;
            if (
                !ThumbnailService.isWorkspaceGenerationCurrent(
                    workspaceGeneration
                )
            ) return;
            if (!source) {
                if (!displayedSource) setStatus("error");
                PhotoBrowserPerformance.verifyBrowserDocumentInvariant(
                    invariantRef.current,
                    role
                );
                invariantRef.current = null;
                onImageError?.(null);
                return;
            }
            if (source === displayedSource) {
                setStatus("loaded");
                PhotoBrowserPerformance.verifyBrowserDocumentInvariant(
                    invariantRef.current,
                    role
                );
                invariantRef.current = null;
                return;
            }
            setPendingSource({ source, cacheKey, saved });
        });

        return () => {
            active = false;
            if (requestTimer != null) clearTimeout(requestTimer);
            releaseRequest();
            releaseDraft();
        };
    }, [cacheKey, priority, profile, role, requestDelay]);

    const completeInvariant = () => {
        PhotoBrowserPerformance.verifyBrowserDocumentInvariant(
            invariantRef.current,
            role
        );
        invariantRef.current = null;
    };

    const handlePendingLoad = event => {
        const source = pendingSource?.source;
        if (!source || pendingSource.cacheKey !== cacheKey) return;
        if (role === "browser" && pendingSource.saved) {
            PhotoBrowserPerformance.recordSavedThumbnailDisplay(photo.id, "loaded");
        }
        setDisplayedSource(source);
        setPendingSource(null);
        setStatus("loaded");
        completeInvariant();
        ThumbnailService.markLoadState(photo, "loaded", pendingSource.draft ? "draft" : profile);
        onImageLoad?.(event);
    };

    const handlePendingError = event => {
        if (pendingSource?.cacheKey !== cacheKey) return;
        setPendingSource(null);
        if (!displayedSource) setStatus("error");
        completeInvariant();
        ThumbnailService.rejectSource(
            photo,
            pendingSource.draft ? "draft" : profile,
            pendingSource.source,
            event?.error?.name || event?.type || "ImageElementError"
        );
        onImageError?.(event);
    };

    return (
        <div
            className="photo-image-container"
            style={{
                position: "relative",
                width: "100%",
                height: "100%",
                minWidth: 0,
                minHeight: 0,
                overflow: "hidden"
            }}
        >
            {[...new Set([displayedSource, pendingImageSource].filter(Boolean))].map(source => {
                const displayed = source === displayedSource;
                // The initial image can paint immediately. Preload a replacement
                // in place while the previous image stays on screen.
                const visible = displayed || !displayedSource;
                return (
                    <img
                        key={source}
                        src={source}
                        alt={visible ? alt : ""}
                        draggable={false}
                        onLoad={displayed ? onImageLoad : handlePendingLoad}
                        onError={displayed ? undefined : handlePendingError}
                        style={visible ? style : Object.assign({}, style, {
                            position: "absolute",
                            inset: 0,
                            opacity: 0,
                            pointerEvents: "none"
                        })}
                    />
                );
            })}
            {!displayedSource && !pendingImageSource && status !== "loaded" && (
                <div
                    className="photo-image-placeholder-overlay"
                    style={{
                        position: "absolute",
                        inset: 0,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center"
                    }}
                >
                    {typeof fallback === "function"
                        ? fallback(status)
                        : fallback}
                </div>
            )}
        </div>
    );

}

export default React.memo(PhotoImage);
