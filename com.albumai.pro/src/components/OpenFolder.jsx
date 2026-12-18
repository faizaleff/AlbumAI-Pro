import { storage } from "uxp";
import { unstable_batchedUpdates } from "react-dom";
import { autoArrangeSectionLanes, autoArrangeSectionTemplates, designPhotoSection, designTemplateSection } from "../services/DesignSections";
import { applyWeddingPresetEvents, eventWorkspace, orderAlbumPhotosByEvent, planAlbumSpreadsByEvent } from "../services/EventWorkspace";
import { groupPhotosByEvent } from "../services/PhotoGroupingEngine";
import { SPECIAL_ALBUM_PAGES, albumForOutput, importantPhotoKeys, orderAlbumPages, specialAlbumPage, templateCategory } from "../services/AlbumPhotoSelects";
import { createPhotoDecisionLookup, photoDecisionKey } from "../services/PhotoBrowserModel";
import SidebarButton from "./SidebarButton";
import {selectionAfterSpreadRemoval} from "./SpreadNavigation";
import UxpDropdown from "./UxpDropdown";
import { ALBUM_SIZES, ALBUM_TYPES, matchesAlbumSpreadSize, projectAlbumSettings, SPREAD_TARGET_TOLERANCE } from "../services/AlbumProjectSettings";
import { CEREMONY_TRADITIONS, WEDDING_COVERAGES, weddingPresetRows } from "../services/WeddingPresets";
import React, {
    useCallback,
    useEffect,
    useRef,
    useState
} from "react";

import PhotoBrowserSection from "./PhotoBrowserSection";
import LibraryLoadGate from "./LibraryLoadGate";
import { readingOrder, reflowTemplate } from "./ManualSpread";
import { layoutRegions } from "../project/SlotLayout";
// These legacy panels remain bundle-reachable for backward-compatible
// diagnostics and coverage, but the production Library no longer renders
// them as a second workspace shell.
import PreviewPanel from "./PreviewPanel";
import TemplateDocumentPanel from "./TemplateDocumentPanel";
import SelectionCount from "./SelectionCount";
import SpreadCanvas, { DesignWorkspace } from "./SpreadCanvas";
import SheetStoryboardStrip from "./SheetStoryboardStrip";
import AutoFlowModal from "./AutoFlowModal";
import { reviewAlbumSpreadPlan, assignPhotosToTemplateSlots, selectSpecialPageTemplate } from "../services/PhotoAutoFlowEngine";
import PrintProofModal from "./PrintProofModal";
import {
    AlbumSheetMutationIntent,
    createAlbumSheetHistory,
    inspectAlbum,
    redoAlbumSheetHistory,
    undoAlbumSheetHistory,
    MAX_SHEETS
} from "../project/AlbumSheetSchema";

import App from "../app/AppController";
import RefreshService from "../services/RefreshService";
import { PsdPreviews } from "../services/TemplateDocumentReader";
import PhotoBrowserPerformance from "../services/PhotoBrowserPerformance";
import {
    canConfirmPhotoFolderChange,
    createIdlePhotoFolderChangeState,
    photoFolderChangeMessage,
    photoFolderChangeCommitOptions,
    photoFolderChangePreparationFailureState,
    shouldResetPhotoPreview,
    upgradePhotoFolderChangeForRecovery
} from "./photoFolderChangeMessages";
import {
    // Retained for legacy workflow compatibility outside the new Library UI.
    WIZARD_STEPS,
    computeCompletedSteps,
    canNavigateToStep,
    resolveWizardNavigation,
    workspaceModeForWizardStep
} from "../services/PhotoGroupingEngine";
import { ALBUMAI_VERSION } from "../config/buildIdentity";

const PRODUCT_WORKFLOW_STEPS = Object.freeze([
    Object.freeze({ key: "LIBRARY", number: 1, label: "Library" }),
    Object.freeze({ key: "ARRANGE", number: 2, label: "Arrange Album" }),
    Object.freeze({ key: "DESIGNER", number: 3, label: "Design" }),
    Object.freeze({ key: "EXPORT", number: 4, label: "Export" })
]);

const HISTORY_SHORTCUTS = [
    ["⌘/Ctrl Z", "Undo"], ["⌘/Ctrl Shift Z", "Redo"]
];
const PREVIEW_SHORTCUTS = [
    ["Space", "Open or close photo preview"], ["Esc", "Close preview"],
    ["Arrow keys", "Browse photos in preview"], ["Home / End", "First or last photo"],
    ["0–5", "Rate photo"], ["F", "Toggle favorite"], ["R", "Toggle reject"], ["+ / −", "Zoom preview"]
];
const WORKSPACE_SHORTCUTS = {
    LIBRARY: [...PREVIEW_SHORTCUTS, ["⌘/Ctrl A", "Select all"], ["⌘/Ctrl D", "Clear selection"],
        ["Page Up / Down", "Jump through Library"], ["V", "Review burst"], ...HISTORY_SHORTCUTS],
    ARRANGE: [...PREVIEW_SHORTCUTS, ...HISTORY_SHORTCUTS],
    DESIGNER: [...HISTORY_SHORTCUTS, ["T", "Text tool"], ["Esc", "Clear canvas tools or selection"]]
};

function WorkspaceControlIcon({ kind }) {
    const paint = {fill: "none", stroke: "#e3ebf5", strokeWidth: 1.5};
    return <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        {kind === "keyboard" ? <>
            <rect {...paint} x="1.5" y="3.5" width="13" height="9" rx="2"/>
            <path {...paint} d="M4 6.5h1m2.5 0h1m2.5 0h1M4 9.5h1m1.5 0h5.5"/>
        </> : <path {...paint} strokeLinecap="round" strokeLinejoin="round" d={kind === "undo"
            ? "M2.5 7.5H6.8M2.5 7.5V3.2M2.8 7.2A5.3 5.3 0 1 1 4 12.4"
            : "M13.5 7.5H9.2m4.3 0V3.2m-.3 4A5.3 5.3 0 1 0 12 12.4"}/>}
    </svg>;
}

export default function OpenFolder() {

    const workspaceRoot = useRef(null);

    const [folderName, setFolderName] = useState("");
    const [projectName, setProjectName] = useState("");
    const [albumSetup, setAlbumSetup] = useState({
        type: "layflat", size: "36x12", width: "36", height: "12", ppi: "300", targetSpreads: "40", templateSet: null
    });
    const [coverage, setCoverage] = useState("");
    const [tradition, setTradition] = useState("tamil-hindu");
    const [projectError, setProjectError] = useState(null);
    const [projectAction, setProjectAction] = useState(null);
    const [reopenProgress, setReopenProgress] = useState(null);
    const reopeningPhotos = projectAction === "OPENING" && !!reopenProgress;
    const [executionDetails, setExecutionDetails] = useState(null);
    const [focusedPhotoId, setFocusedPhotoId] = useState(null);
    const [isImportingPhotos, setIsImportingPhotos] = useState(false);
    const [importedPhotoCount, setImportedPhotoCount] = useState(0);
    const [photoFolderAvailable, setPhotoFolderAvailable] = useState(false);
    const [photoFolderMessage, setPhotoFolderMessage] = useState(null);
    const [photoFolderChange, setPhotoFolderChange] = useState(
        createIdlePhotoFolderChangeState
    );
    const [albumHistory, setAlbumHistory] = useState(() => createAlbumSheetHistory(App.project?.getProject?.()?.metadata?.album));
    const albumHistoryRef = useRef(albumHistory);
    albumHistoryRef.current = albumHistory;
    const [albumSheetId, setAlbumSheetId] = useState("");
    const [registeredTemplates, setRegisteredTemplates] = useState(() => App.getRegisteredProjectTemplates?.() || []);
    const [albumTemplateId, setAlbumTemplateId] = useState(() => App.getRegisteredProjectTemplates?.()?.[0]?.id || "");
    const [selectedAlbumSheetId, setSelectedAlbumSheetId] = useState("");
    const [albumSheetLabel, setAlbumSheetLabel] = useState("");
    const [albumDuplicateId, setAlbumDuplicateId] = useState("");
    const [albumMutationBusy, setAlbumMutationBusy] = useState(false);
    const [albumMutationError, setAlbumMutationError] = useState(null);
    const [albumSheetRenderBusy, setAlbumSheetRenderBusy] = useState(false);
    const [isAutoFlowModalOpen, setIsAutoFlowModalOpen] = useState(false);
    const [isPrintProofModalOpen, setIsPrintProofModalOpen] = useState(false);
    const [exportTemplates, setExportTemplates] = useState([]);
    const [exportScope, setExportScope] = useState("album");
    const [exportPreparation, setExportPreparation] = useState({ busy: false, error: "" });
    const exportPreparationPending = useRef(false);
    const [shortcutPanels, setShortcutPanels] = useState({});
    const [libraryHistoryControls, setLibraryHistoryControls] = useState(null);
    const unavailableDiagnosticRef = useRef(null);
    const mountedRef = useRef(true);
    const photoFolderChangeAttemptRef = useRef(0);
    const photoFolderChangeBusyRef = useRef(false);
    const projectActionBusyRef = useRef(false);
    const photoFolderChangeProjectIdRef = useRef(null);
    const [refreshRevision, forceRefresh] = useState(0);
    const [wizardStep, setWizardStep] = useState(1);
    const [arrangeProjectId, setArrangeProjectId] = useState(null);
    const [eventToReview, setEventToReview] = useState(null);
    const [designDrafts, setDesignDrafts] = useState({});
    const draftHistory = useRef({past:[],future:[]});
    const editDrafts = change => setDesignDrafts(previous => {
        const next = change(previous);
        draftHistory.current.past.push(previous);
        if (draftHistory.current.past.length > 50) draftHistory.current.past.shift();
        draftHistory.current.future = [];
        return next;
    });
    const undoDesign = redo => {
        const history = draftHistory.current, from = redo ? history.future : history.past;
        if (from.length) setDesignDrafts(previous => {
            (redo ? history.past : history.future).push(previous);
            return from.pop();
        });
        else if (!hasDesignDrafts) restoreAlbumHistory(redo ? redoAlbumSheetHistory : undoAlbumSheetHistory);
    };
    const hasDesignDrafts = Object.keys(designDrafts).length > 0;
    const [applyingDrafts, setApplyingDrafts] = useState(false);
    const designSavePending = useRef(false);
    const activeWorkspaceMode = workspaceModeForWizardStep(wizardStep);

    PhotoBrowserPerformance.recordRender("OpenFolder");
    const project = App.project.getProject();
    const hasProject = !!project;
    const projectId = project?.metadata?.id || null;
    useEffect(() => { setDesignDrafts({}); draftHistory.current = {past:[],future:[]}; }, [projectId]);
    const album = albumHistory?.present || project?.metadata?.album || null;
    const albumMutationLocked = App.isAlbumSheetMutationLocked();
    const workspacePhotos = App.getPhotos();
    const photoDecisions = App.getPhotoDecisions();
    const photoStoryOrder = App.getPhotoStoryOrder();
    const designPhotos = React.useMemo(() => App.getDesignPhotos(),
        [workspacePhotos, photoDecisions, photoStoryOrder, refreshRevision]);
    const {designRatings, importantPhotoIds} = React.useMemo(() => {
        const markedKeys = new Set(importantPhotoKeys(project?.metadata?.importantAlbumPhotos));
        const decisionForPhoto = createPhotoDecisionLookup(photoDecisions);
        const designRatings = new Map(designPhotos.map(photo => [String(photo.id), decisionForPhoto(photo).rating]));
        const importantPhotoIds = new Set(designPhotos.filter(photo =>
            markedKeys.has(photoDecisionKey(photo)) || designRatings.get(String(photo.id)) >= 4)
            .map(photo => String(photo.id)));
        return {designRatings, importantPhotoIds};
    }, [designPhotos, photoDecisions, project?.metadata?.importantAlbumPhotos]);
    const canArrange = Boolean(projectId && (reopeningPhotos || (photoFolderAvailable && !isImportingPhotos && workspacePhotos.length)));
    const arrangeAlbumOpen = canArrange && arrangeProjectId === projectId;
    const activeWorkflowKey = activeWorkspaceMode === "LIBRARY" && arrangeAlbumOpen
        ? "ARRANGE" : activeWorkspaceMode;
    const [designPhotoId, setDesignPhotoId] = useState("");
    const [designTypographyTarget, setDesignTypographyTarget] = useState(null);
    const [selectedPhoto, setSelectedPhoto] = useState(() => App.selection.getSelected()[0] || null);
    const templateList = registeredTemplates.length > 0
        ? registeredTemplates
        : (App.getRegisteredProjectTemplates?.() || []);
    const mainTemplates = templateList.filter(item => templateCategory(item) === "main");
    const activeSheet = album?.sheets?.find(sheet => sheet.id === selectedAlbumSheetId) || album?.sheets?.[0] || null;
    const activeTemplate = templateList.find(t => t.id === activeSheet?.templateId || t.name === activeSheet?.templateId || t.fileName === activeSheet?.templateId) || null;
    const activeSelectedPhoto = selectedPhoto || App.selection.getSelected()[0] || null;
    const [previewPreparation, setPreviewPreparation] = useState(null);
    const designTemplateData = useRef(new Map());
    const previewPriority = useRef(null);
    previewPriority.current = activeTemplate?.id || albumTemplateId;
    const templateReferences = JSON.stringify(templateList.map(item => [item.id, item.fileReference]));
    const readDesignTemplates = async (items, onProgress, cancelled = () => false) => {
        const reader = App.templateDocumentReader;
        const records = await reader.listTemplateRecords();
        const result = [];
        const sourceProject = App.project.getProject()?.metadata?.id;
        for (const [index, item] of items.entries()) {
            if (cancelled() || sourceProject !== App.project.getProject()?.metadata?.id) break;
            const file = await reader.findRegisteredTemplate(item, records);
            const metadata = await file.getMetadata();
            PsdPreviews.versions.set(JSON.stringify([sourceProject, item.fileReference]),
                JSON.stringify([metadata.size, metadata.dateModified]));
            const layout = await reader.readDesignTemplate(item, records, cancelled);
            if (layout) result.push(layout);
            onProgress?.(index + 1, layout);
        }
        return result;
    };
    useEffect(() => {
        if (!projectId || projectAction === "OPENING" || activeWorkspaceMode !== "DESIGNER") return;
        let cancelled = false;
        const isCancelled = () => cancelled || !mountedRef.current ||
            App.project.getProject()?.metadata?.id !== projectId;
        const restore = async () => {
            const reader = App.templateDocumentReader;
            const records = await reader.listTemplateRecords();
            const byReference = new Map(records.map(record => [record.reference, record.file]));
            const templates = [...App.getRegisteredProjectTemplates()].sort((a, b) =>
                Number(b.id === previewPriority.current) - Number(a.id === previewPriority.current));
            const missing = new Set();
            for (const [index, template] of templates.entries()) {
                if (isCancelled()) break;
                try {
                    const file = byReference.get(template.fileReference) || await reader.findRegisteredTemplate(template, records);
                    const metadata = await file.getMetadata();
                    if (isCancelled()) break;
                    PsdPreviews.versions.set(JSON.stringify([projectId, template.fileReference]),
                        JSON.stringify([metadata.size, metadata.dateModified]));
                    const layout = await reader.readDesignTemplate(template, records, isCancelled);
                    if (layout && !isCancelled()) designTemplateData.current.set(template.id, {projectId, layout});
                } catch (error) {
                    if (!isCancelled()) {
                        if (!missing.size) console.warn("PSD_DESIGN_PREVIEW_READ_FAILED", error?.message);
                        missing.add(template.id);
                    }
                }
                if (isCancelled()) break;
                if (index === 0 || (index + 1) % 5 === 0 || index + 1 === templates.length) {
                    setPreviewPreparation({phase: index + 1 === templates.length ? "ready" : "preparing",
                        completed: index + 1, total: templates.length,
                        message: missing.size ? `PSD previews · ${missing.size} unavailable` : "Reading PSD previews"});
                }
                await new Promise(resolve => setTimeout(resolve, 12));
            }
        };
        restore().catch(error => {if (!isCancelled()) setPreviewPreparation({phase:"ready", message:error.message});});
        return () => { cancelled = true; };
    }, [projectId, projectAction, activeWorkspaceMode, templateReferences]);

    useEffect(() => {
        if (activeWorkspaceMode !== "DESIGNER" || !activeSheet || !activeTemplate) return;
        // Restore the selected rendered spread only. The storyboard uses compact PSD previews.
        const templateKey = PsdPreviews.key(projectId, null, activeTemplate);
        if (!PsdPreviews.versions.get(JSON.stringify([projectId, activeTemplate.fileReference])) ||
            !PsdPreviews.get(templateKey)) return;
        PsdPreviews.restore(PsdPreviews.key(projectId, activeSheet, activeTemplate, workspacePhotos));
    }, [projectId, activeWorkspaceMode, activeSheet, activeTemplate,
        PsdPreviews.versions.get(JSON.stringify([projectId, activeTemplate?.fileReference]))]);

    const readTemplateForDesign = async id => {
        const descriptor = templateList.find(item => item.id === id);
        if (!descriptor) throw new Error("Select a registered template.");
        const [template] = await readDesignTemplates([descriptor]);
        if (template && !SPECIAL_ALBUM_PAGES.some(page => page.pick === templateCategory(template)) &&
            !matchesAlbumSpreadSize(template, project?.metadata?.albumSettings)) {
            throw new Error("This PSD does not match the project's main spread size and PPI.");
        }
        return template;
    };

    useEffect(() => {
        return App.selection.subscribe(() => {
            setSelectedPhoto(App.selection.getSelected()[0] || null);
        });
    }, []);

    const refreshRegisteredTemplates = useCallback(() => {
        const entries = App.getRegisteredProjectTemplates?.() || [];
        setRegisteredTemplates(entries);
        return entries;
    }, []);

    const keptPhotoCount = designPhotos.length;
    const placedPhotoCount = (album?.sheets || []).reduce((count, sheet) =>
        count + (sheet.slots || []).filter(slot => slot.photoId).length, 0);
    const canExportDesign = keptPhotoCount > 0 && (album?.sheets || []).some(sheet =>
        (designDrafts[sheet.id]?.slots || sheet.slots || []).some(slot => slot.photoId));
    const wizardCompletedSteps = computeCompletedSteps({
        photoCount: workspacePhotos.length,
        analysisComplete: workspacePhotos.length > 0,
        groupsReviewed: workspacePhotos.length > 0,
        keptPhotoCount,
        placedPhotoCount,
        exportComplete: false
    });
    const handleWizardStepClick = async (stepId, { directDesignerEntry = false } = {}) => {
        if (stepId === 5 && !canExportDesign) return;
        const isAllowed = (reopeningPhotos && stepId === 4) || resolveWizardNavigation({
            currentStep: wizardStep,
            targetStep: stepId,
            completedSteps: stepId === 5 && canExportDesign ? new Set([...wizardCompletedSteps, 4]) : wizardCompletedSteps,
            hasProject,
            photoCount: workspacePhotos.length,
            directDesignerEntry
        });
        if (!isAllowed || (stepId !== wizardStep && !(await saveDesignEdits()))) return;
        if (!reopeningPhotos && (stepId === 4 || stepId === 5) && !(await syncSpecialAlbumPhotos())) return;
        setWizardStep(stepId);
    };

    useEffect(() => {
        setAlbumHistory(createAlbumSheetHistory(project?.metadata?.album));
        setDesignPhotoId("");
        setAlbumSheetId("");
        setSelectedAlbumSheetId("");
        setAlbumSheetLabel("");
        setAlbumDuplicateId("");
        setAlbumMutationError(null);
        refreshRegisteredTemplates();
    }, [projectId, refreshRegisteredTemplates]);

    useEffect(() => {
        if (registeredTemplates.length > 0) {
            setAlbumTemplateId(current =>
                registeredTemplates.some(t => t.id === current)
                    ? current
                    : (registeredTemplates[0]?.id || "")
            );
        } else {
            setAlbumTemplateId("");
        }
    }, [registeredTemplates]);

    const clearPhotoFolderChangeState = useCallback(() => {
        photoFolderChangeAttemptRef.current += 1;
        photoFolderChangeBusyRef.current = false;
        if (mountedRef.current) {
            setPhotoFolderChange(createIdlePhotoFolderChangeState());
        }
    }, []);

    useEffect(() => {
        const projectChanged =
            photoFolderChangeProjectIdRef.current !== projectId;
        photoFolderChangeProjectIdRef.current = projectId;
        if (projectChanged || !projectId || !photoFolderAvailable) {
            clearPhotoFolderChangeState();
        }
    }, [
        clearPhotoFolderChangeState,
        photoFolderAvailable,
        projectId
    ]);

    useEffect(() => {
        PhotoBrowserPerformance.markPublished();
    });

    const markFolderUnavailable = useCallback((
        reason,
        hadFolderReference
    ) => {
        App.markPhotoFolderUnavailable();
        setPhotoFolderAvailable(false);
        setPhotoFolderMessage(
            hadFolderReference
                ? "Photo folder is unavailable. Open the folder again."
                : null
        );

        const diagnosticKey =
            `${project?.metadata?.id || "no-project"}:${reason}`;
        if (unavailableDiagnosticRef.current !== diagnosticKey) {
            unavailableDiagnosticRef.current = diagnosticKey;
            PhotoBrowserPerformance.trace(
                "PHOTO_FOLDER_UNAVAILABLE",
                {
                    reason,
                    hadFolderReference,
                    photoCount: App.getPhotos().length,
                    recoverable: true
                }
            );
        }
    }, [project?.metadata?.id]);

    useEffect(() => {
        let active = true;
        unavailableDiagnosticRef.current = null;

        if (!hasProject) {
            setPhotoFolderAvailable(false);
            setPhotoFolderMessage(null);
            return () => {
                active = false;
            };
        }

        if (projectAction === "OPENING") return;

        App.getPhotoFolderStatus()
            .then(async status => {
                if (!active) return;
                if (status.available) {
                    if (App.getPhotos().length === 0 && project?.metadata?.photoSource) {
                        try {
                            await App.refreshPhotos();
                        } catch (_) {}
                    }
                    if (!active) return;
                    setPhotoFolderAvailable(true);
                    setFolderName(project?.metadata?.photoSource?.name || "");
                    setPhotoFolderMessage(null);
                    return;
                }
                markFolderUnavailable(
                    status.hadFolderReference
                        ? "folder-reference-unavailable"
                        : "folder-reference-missing",
                    status.hadFolderReference
                );
            })
            .catch(error => {
                if (!active) return;
                markFolderUnavailable(
                    error?.message || "folder-validation-failed",
                    !!project?.metadata?.photoSource
                );
            });

        return () => {
            active = false;
        };
    }, [
        hasProject,
        markFolderUnavailable,
        projectAction,
        project?.metadata?.id,
        project?.metadata?.photoSource
    ]);

    useEffect(() => {

        const unsubscribe = RefreshService.subscribe(scope => {

            if (scope === "thumbnails") return;
            PhotoBrowserPerformance.recordRenderUpdate(
                "OpenFolder",
                "forceRefresh",
                { scope }
            );
            PhotoBrowserPerformance.refresh();
            forceRefresh(value => value + 1);

        });

        return () => {
            PhotoBrowserPerformance.trace(
                "PHOTO_BROWSER_COMPONENT_UNMOUNT",
                {
                    photos: App.getPhotos().length
                }
            );
            unsubscribe();
        };

    }, []);

    useEffect(() => () => {
        mountedRef.current = false;
        photoFolderChangeAttemptRef.current += 1;
    }, []);

    const setCurrentPhotoFolderChange = useCallback((attempt, update) => {
        if (!mountedRef.current || attempt !== photoFolderChangeAttemptRef.current) {
            return;
        }
        setPhotoFolderChange(update);
    }, []);

    const changePhotoFolder = useCallback(async () => {
        if (!hasProject || photoFolderChangeBusyRef.current) return;

        const attempt = ++photoFolderChangeAttemptRef.current;
        photoFolderChangeBusyRef.current = true;
        setCurrentPhotoFolderChange(attempt, {
            busy: true, prepared: null, clearRecovery: false, message: null, error: null
        });
        try {
            const prepared = await App.preparePhotoFolderChange();
            if (!mountedRef.current || attempt !== photoFolderChangeAttemptRef.current) return;
            if (prepared.status === "CANCELLED") {
                setCurrentPhotoFolderChange(attempt, {
                    busy: false, prepared: null, clearRecovery: false, message: null, error: null
                });
                return;
            }
            if (prepared.status === "SAME_FOLDER") {
                const result = await App.commitPhotoFolderChange(prepared);
                if (!mountedRef.current || attempt !== photoFolderChangeAttemptRef.current) return;
                setCurrentPhotoFolderChange(attempt, {
                    busy: false, prepared: null, clearRecovery: false,
                    message: result.status === "SAME_FOLDER" ? photoFolderChangeMessage(result) : null,
                    error: result.status === "SAME_FOLDER" ? null : photoFolderChangeMessage(result)
                });
                if (result.status === "SAME_FOLDER") forceRefresh(value => value + 1);
                return;
            }
            if (prepared.status !== "PREPARED") {
                setCurrentPhotoFolderChange(
                    attempt,
                    photoFolderChangePreparationFailureState(prepared)
                );
                return;
            }
            setCurrentPhotoFolderChange(attempt, {
                busy: false, prepared, clearRecovery: false, message: null, error: null
            });
        } catch (error) {
            setCurrentPhotoFolderChange(attempt, {
                busy: false, prepared: null, clearRecovery: false, message: null,
                error: photoFolderChangeMessage()
            });
        } finally {
            if (attempt === photoFolderChangeAttemptRef.current) {
                photoFolderChangeBusyRef.current = false;
            }
        }
    }, [hasProject, setCurrentPhotoFolderChange]);

    const cancelPhotoFolderChange = useCallback(() => {
        const attempt = ++photoFolderChangeAttemptRef.current;
        photoFolderChangeBusyRef.current = false;
        setCurrentPhotoFolderChange(attempt, {
            busy: false, prepared: null, clearRecovery: false, message: null, error: null
        });
    }, [setCurrentPhotoFolderChange]);

    const confirmPhotoFolderChange = useCallback(async () => {
        const prepared = photoFolderChange.prepared;
        if (
            !prepared ||
            photoFolderChangeBusyRef.current ||
            !canConfirmPhotoFolderChange(photoFolderChange)
        ) return;

        const attempt = photoFolderChangeAttemptRef.current;
        photoFolderChangeBusyRef.current = true;
        setCurrentPhotoFolderChange(attempt, previous => ({ ...previous, busy: true, error: null }));
        try {
            const result = await App.commitPhotoFolderChange(
                prepared,
                photoFolderChangeCommitOptions(photoFolderChange)
            );
            if (!mountedRef.current || attempt !== photoFolderChangeAttemptRef.current) return;
            if (shouldResetPhotoPreview(result)) {
                setFocusedPhotoId(null);
                setFolderName(App.project.getProject()?.metadata?.photoSource?.name || "");
                setPhotoFolderAvailable(true);
                setPhotoFolderMessage(null);
                setCurrentPhotoFolderChange(attempt, {
                    busy: false, prepared: null, clearRecovery: false,
                    message: "Photo folder changed successfully.", error: null
                });
                forceRefresh(value => value + 1);
                return;
            }
            if (result.status === "RECOVERY_DECISION_REQUIRED") {
                setCurrentPhotoFolderChange(attempt, previous =>
                    upgradePhotoFolderChangeForRecovery(previous, result)
                );
                return;
            }
            setCurrentPhotoFolderChange(attempt, previous => ({
                ...previous, busy: false, error: photoFolderChangeMessage(result)
            }));
        } catch (error) {
            setCurrentPhotoFolderChange(attempt, previous => ({
                ...previous, busy: false, error: photoFolderChangeMessage()
            }));
        } finally {
            if (attempt === photoFolderChangeAttemptRef.current) {
                photoFolderChangeBusyRef.current = false;
            }
        }
    }, [photoFolderChange, setCurrentPhotoFolderChange]);

    async function openFolder() {

        if (!hasProject) {
            setProjectError("Create or open a project to continue.");
            return;
        }

        let progressTimer = null;
        try {
            setImportedPhotoCount(App.getPhotos().length);
            setIsImportingPhotos(true);
            progressTimer = setInterval(() => {
                setImportedPhotoCount(App.getPhotos().length);
            }, 150);

            const photos = await App.importPhotos();

            if (!photos) return;

            setPhotoFolderAvailable(true);
            setPhotoFolderMessage(null);
            unavailableDiagnosticRef.current = null;

            if (photos.length > 0) {

                App.selection.select(photos[0]);

            }

            setFolderName(
                App.project.getProject()?.metadata?.photoSource?.name ||
                ""
            );

            forceRefresh(value => value + 1);

        }
        catch (error) {

            setPhotoFolderMessage("Unable to open the photo folder. Try again.");
            PhotoBrowserPerformance.trace("PHOTO_FOLDER_OPEN_FAILED", {
                recoverable: true
            });

        }
        finally {
            if (progressTimer != null) clearInterval(progressTimer);
            setImportedPhotoCount(App.getPhotos().length);
            setIsImportingPhotos(false);
        }

    }

    async function refreshFolder() {

        if (!hasProject || !photoFolderAvailable) {
            return;
        }

        try {

            await App.refreshPhotos();

            setPhotoFolderAvailable(true);
            setPhotoFolderMessage(null);
            forceRefresh(value => value + 1);

        }

        catch (error) {

            const reason = String(
                error?.message || error || "folder-refresh-failed"
            );
            const isUnavailable = [
                "no such file or directory",
                "invalid token",
                "unavailable volume",
                "folder before refreshing",
                "not found",
                "disconnected"
            ].some(value => reason.toLowerCase().includes(value));

            if (isUnavailable) {
                markFolderUnavailable(
                    reason,
                    !!project?.metadata?.photoSource
                );
                return;
            }

            console.error("Refresh photos:", error);

        }

    }

    const onPhotoClick = useCallback((photo, event) => {

        setFocusedPhotoId(photo?.id || null);
        App.prioritizePhotoThumbnail(photo);

    }, []);

    async function runProjectAction(action, callback) {
        if (projectActionBusyRef.current) return null;
        projectActionBusyRef.current = true;
        setProjectAction(action);
        try {
            return await callback();
        } finally {
            projectActionBusyRef.current = false;
            if (mountedRef.current) setProjectAction(null);
        }
    }

    function updateAlbumSetup(patch) {
        setAlbumSetup(current => ({...current, ...patch}));
    }

    async function chooseProjectTemplateSet() {
        try {
            await runProjectAction("CHOOSING_TEMPLATES", async () => {
                const fs = storage.localFileSystem;
                const folder = await fs.getFolder();
                if (!folder) return;
                const token = await fs.createPersistentToken(folder);
                updateAlbumSetup({templateSet: {token, name: folder.name}});
                setProjectError(null);
            });
        } catch (error) {
            setProjectError(error.message || "Could not link the template folder.");
        }
    }

    async function createProject() {

        if (projectActionBusyRef.current) return;

        const name = projectName.trim();

        if (!name) {
            setProjectError("Enter a project name.");
            return;
        }

        try {

            const albumSettings = projectAlbumSettings(albumSetup);
            const presetRows = coverage ? weddingPresetRows(coverage, tradition) : [];
            const metadata = {albumSettings, ...(coverage && {
                photoEventChapters: presetRows.length ? applyWeddingPresetEvents({items: []}, presetRows) : {items: []},
                weddingPresetSettings: {coverage, tradition}
            })};
            const created = await runProjectAction("CREATING", () => App.createProject({name, metadata}));

            if (!created) {
                return;
            }

            setProjectName("");
            setCoverage("");
            setTradition("tamil-hindu");
            setWizardStep(1);
            setProjectError(null);
            forceRefresh(value => value + 1);

        }

        catch (error) {

            setProjectError(error.message);

        }

    }

    async function openProject() {

        if (projectActionBusyRef.current) return;

        try {

            const opened = await runProjectAction(
                "OPENING",
                () => App.openProject(undefined, {
                    onProjectReady: () => {
                        setWizardStep(1);
                        setArrangeProjectId(null);
                        setReopenProgress({phase:"preparing", message:"Finding project photos…"});
                        forceRefresh(value => value + 1);
                    },
                    onPhotoProgress: status => setReopenProgress({...status,
                        message: `Loading photos · ${status.completed} / ${status.total}`})
                })
            );

            if (!opened) {
                return;
            }

            const currentPhotos = App.getPhotos();
            if (currentPhotos.length > 0) {
                setPhotoFolderAvailable(true);
                setFolderName(opened?.metadata?.photoSource?.name || "");
                setPhotoFolderMessage(null);
            }

            setProjectError(null);
            refreshRegisteredTemplates();
            forceRefresh(value => value + 1);

        }

        catch (error) {

            setProjectError(error.message);

        } finally {
            setReopenProgress(null);
        }

    }

    async function saveProject() {
        if (!(await saveDesignEdits())) return;

        if (projectActionBusyRef.current) return;

        try {

            await runProjectAction(
                "SAVING",
                () => App.saveProject(
                    undefined,
                    { reason: "MANUAL_SAVE_PROJECT" }
                )
            );
            setProjectError(null);
            forceRefresh(value => value + 1);

        }

        catch (error) {

            setProjectError(error.message);

        } finally {
            setReopenProgress(null);
        }

    }

    async function closeProject() {
        if (!(await saveDesignEdits())) return;

        if (projectActionBusyRef.current) return;

        try {
            await runProjectAction(
                "CLOSING",
                () => App.closeProject()
            );
        } catch (error) {
            setProjectError(error.message);
            return;
        }
        setWizardStep(1);
        setFolderName("");
        setPhotoFolderAvailable(false);
        setPhotoFolderMessage(null);
        clearPhotoFolderChangeState();
        setProjectError(null);
        forceRefresh(value => value + 1);

    }

    async function mutateAlbum(mutation, {selectSheetId} = {}) {

        const currentHistory = albumHistoryRef.current || createAlbumSheetHistory(project?.metadata?.album);
        if (!currentHistory) {
            setAlbumMutationError("No active album project available.");
            return false;
        }

        if (albumMutationBusy) return false;

        setAlbumMutationBusy(true);
        setAlbumMutationError(null);

        try {
            const result = await App.saveAlbumSheetMutation(currentHistory, mutation);

            if (!result.accepted) {
                const message = (Array.isArray(result.reasonCodes) && result.reasonCodes.length > 0)
                    ? result.reasonCodes.join(", ")
                    : "Sheet change was not saved.";
                setAlbumMutationError(message);
                return false;
            }

            if (result.changed) {
                albumHistoryRef.current = result.history;
                unstable_batchedUpdates(() => {
                    setAlbumHistory(result.history);
                    const selected = selectSheetId && result.history.present.sheets.find(sheet => sheet.id === selectSheetId);
                    if (selected) selectAlbumSheet(selected);
                });
            }
            return result.changed;
        } catch (error) {
            setAlbumMutationError(error?.message || "Sheet change was not saved.");
            return false;
        } finally {
            setAlbumMutationBusy(false);
        }

    }

    function specialPhoto(page) {
        const key = App.getAlbumPhotoSelects()[page.pick];
        return key ? designPhotos.find(photo => photoDecisionKey(photo) === key) : null;
    }

    async function syncSpecialAlbumPhotos() {
        const current = albumHistoryRef.current?.present || album;
        const sheets = current?.sheets || [];
        let changed = false;
        const next = sheets.map(sheet => {
            const page = specialAlbumPage(sheet.id);
            const slot = sheet.slots?.[0];
            const photo = page && specialPhoto(page);
            if (!photo || !slot || String(photo.id) === String(slot.photoId)) return sheet;
            changed = true;
            return { ...sheet, slots: [{ slotId: slot.slotId, photoId: photo.id, cropFocus: "center" }] };
        });
        return !changed || mutateAlbum({ intent: AlbumSheetMutationIntent.SET_SHEETS, sheets: next });
    }

    async function setSpecialAlbumTemplate(page, templateId) {
        const photo = specialPhoto(page);
        if (!photo) {
            setAlbumMutationError(`Choose a ${page.label} photo in Arrange Album first.`);
            return;
        }
        if (!(await saveDesignEdits())) return;
        setAlbumSheetRenderBusy(true);
        setAlbumMutationError(null);
        try {
            const entry = await readTemplateForDesign(templateId);
            if (entry?.smartObjects?.length !== 1) {
                setAlbumMutationError(`${page.label} requires a PSD with exactly one photo slot.`);
                return;
            }
            const current = albumHistoryRef.current?.present || album;
            const existing = current?.sheets.find(sheet => sheet.id === page.id);
            const slotId = entry.smartObjects[0].layerId ?? entry.smartObjects[0].id;
            const previous = existing?.slots?.[0];
            if (existing?.templateId === templateId && String(previous?.photoId) === String(photo.id) &&
                String(previous?.slotId) === String(slotId)) {
                selectAlbumSheet(existing);
                return;
            }
            const sheet = {
                ...(existing?.templateId === templateId ? existing : {}),
                id: page.id, templateId, label: page.label,
                slots: [{ slotId, photoId: photo.id, cropFocus: "center" }]
            };
            const sheets = orderAlbumPages([...(current?.sheets || []).filter(item => item.id !== page.id), sheet]);
            if (await mutateAlbum({ intent: AlbumSheetMutationIntent.SET_SHEETS, sheets })) {
                selectAlbumSheet(sheet);
            }
        } catch (error) {
            setAlbumMutationError(error?.message || "Could not set the page template.");
        } finally {
            setAlbumSheetRenderBusy(false);
        }
    }

    async function addAlbumSheet(requestedTemplateId) {

        const templates = [...mainTemplates, ...templateList.filter(item => templateCategory(item) === "couplePortraits")];

        if (!templates.length) {
            setAlbumMutationError("Register at least one PSD template before adding spreads.");
            return;
        }

        const chosenTemplateId = typeof requestedTemplateId === "string" ? requestedTemplateId : albumTemplateId;
        const templateId = (chosenTemplateId && templates.some(t => t.id === chosenTemplateId))
            ? chosenTemplateId
            : templates[0].id;

        if (!(await saveDesignEdits())) return;
        const currentSheets = albumHistoryRef.current?.present?.sheets || album?.sheets || [];
        const existingIds = new Set(currentSheets.map(sheet => sheet.id));
        let nextNum = 1;
        let defaultId;
        do {
            defaultId = `Spread_${String(nextNum).padStart(2, "0")}`;
            nextNum += 1;
        } while (existingIds.has(defaultId));
        const id = albumSheetId.trim() || defaultId;

        if (existingIds.has(id) || specialAlbumPage(id)) {
            setAlbumMutationError("Choose a unique spread name.");
            return;
        }
        const added = await mutateAlbum({
            intent: AlbumSheetMutationIntent.SET_SHEETS,
            sheets: orderAlbumPages([...currentSheets, { id, templateId, label: id }])
        }, {selectSheetId: id});
        if (added) setAlbumSheetId("");

    }

    async function removeAlbumSheet(sheetId) {
        const nextSelection=selectionAfterSpreadRemoval(album?.sheets || [], activeSheet?.id, sheetId);

        const removed = await mutateAlbum({
            intent: AlbumSheetMutationIntent.REMOVE,
            sheetId
        });
        if (removed) draftHistory.current = {past:[],future:[]};
        if (removed) setDesignDrafts(previous => {const next = {...previous}; delete next[sheetId]; return next;});
        if (removed && activeSheet?.id === sheetId) {
            setSelectedAlbumSheetId(nextSelection);
            setAlbumSheetLabel("");
            setAlbumDuplicateId("");
        }

    }

    async function removeAllAlbumSheets() {
        const removed = await mutateAlbum({intent: AlbumSheetMutationIntent.SET_SHEETS, sheets: []});
        if (!removed) return;
        draftHistory.current = {past: [], future: []};
        setDesignDrafts({});
        setSelectedAlbumSheetId(""); setAlbumSheetLabel(""); setAlbumDuplicateId("");
    }

    function selectAlbumSheet(sheet) {

        setSelectedAlbumSheetId(sheet.id);
        setAlbumSheetLabel(sheet.label || sheet.id);
        setAlbumDuplicateId(`${sheet.id}-copy`);
        setAlbumMutationError(null);

    }

    async function renameSelectedAlbumSheet() {

        if (!selectedAlbumSheetId) return;

        await mutateAlbum({
            intent: AlbumSheetMutationIntent.RENAME,
            sheetId: selectedAlbumSheetId,
            label: albumSheetLabel
        });

    }

    async function duplicateSelectedAlbumSheet() {

        const newSheetId = albumDuplicateId.trim();

        if (!selectedAlbumSheetId || !newSheetId) {
            setAlbumMutationError("Enter a new Sheet ID before duplicating.");
            return;
        }

        const duplicated = await mutateAlbum({
            intent: AlbumSheetMutationIntent.DUPLICATE,
            sheetId: selectedAlbumSheetId,
            newSheetId
        });
        if (duplicated) {
            const source = album?.sheets?.find(sheet => sheet.id === selectedAlbumSheetId);
            setSelectedAlbumSheetId(newSheetId);
            setAlbumSheetLabel(source?.label || newSheetId);
            setAlbumDuplicateId(`${newSheetId}-copy`);
        }

    }

    async function moveAlbumSheet(sheetId, targetIndex) {

        const sheets = album?.sheets || [];
        const source = sheets.find(item => item.id === sheetId);
        const target = sheets[targetIndex];
        const destination = target?.continuationOf
            ? sheets.findIndex(item => item.id === target.continuationOf) : targetIndex;
        if (!source || source.continuationOf || specialAlbumPage(sheetId) ||
            !target || specialAlbumPage(target.id) || destination < 0 || sheets[destination].id === sheetId) return;
        await mutateAlbum({ intent: AlbumSheetMutationIntent.MOVE, sheetId, targetIndex: destination });

    }

    async function duplicateAlbumSheet(sheetId, destination = "next") {
        const source = album?.sheets?.find(s => s.id === sheetId);
        if (!source || specialAlbumPage(sheetId) || albumMutationBusy) return;
        const sourceDraft = designDrafts[sheetId];
        const newSheetId = `${sheetId.slice(0, 90)}-copy-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`;
        const duplicated = await mutateAlbum({
            intent: AlbumSheetMutationIntent.DUPLICATE,
            sheetId, newSheetId,
            targetIndex: destination === "end" ? album.sheets.findIndex(item => specialAlbumPage(item.id)?.pick === "lastPage") < 0 ? album.sheets.length : album.sheets.length - 1 : album.sheets.findIndex(s => s.id === sheetId) + 1
        });
        if (!duplicated) return;
        const copy = JSON.parse(JSON.stringify({...source, id:newSheetId, continuationOf:undefined}));
        const template = registeredTemplates.find(t => t.id === source.templateId);
        const preview = PsdPreviews.resolve(projectId, source, template, designPhotos).exact;
        if (preview?.status === "ready") PsdPreviews.set(PsdPreviews.key(projectId,copy,template,designPhotos), preview);
        if (sourceDraft) editDrafts(previous => ({...previous, [newSheetId]: {
            ...sourceDraft, base:copy, slotLayout:JSON.parse(JSON.stringify(sourceDraft.slotLayout || source.slotLayout || [])),
            slots:JSON.parse(JSON.stringify(sourceDraft.slots)),
            typographyAssignments:JSON.parse(JSON.stringify(sourceDraft.typographyAssignments || source.typographyAssignments || []))
        }}));
        selectAlbumSheet(copy);
    }

    const portraitKeys = new Set(importantPhotoKeys(project?.metadata?.couplePortraitPhotos));
    const acceptsDesignPhoto = (templateId, photoId) => {
        const target = templateList.find(item => item.id === templateId);
        const section = manualSections?.sectionByPhotoId.get(String(photoId));
        const special = SPECIAL_ALBUM_PAGES.find(page => page.pick === section);
        return !target || !special || templateCategory(target) === section;
    };

    async function assignAlbumSheetSlot(sheetId, slotId, photoId, cropFocus = "center") {
        const target = album?.sheets?.find(item => item.id === sheetId);
        if (target && !specialAlbumPage(sheetId) && !acceptsDesignPhoto(target.templateId, photoId)) {
            setAlbumMutationError("Choose a photo from this spread’s section.");
            return;
        }
        await mutateAlbum({
            intent: AlbumSheetMutationIntent.ASSIGN_SLOT,
            sheetId,
            slotId,
            photoId,
            cropFocus
        });
    }

    async function unassignAlbumSheetSlot(sheetId, slotId) {
        await mutateAlbum({
            intent: AlbumSheetMutationIntent.UNASSIGN_SLOT,
            sheetId,
            slotId
        });
    }

    async function swapAlbumSheetSlots(sheetId, slotIdA, slotIdB) {
        return mutateAlbum({
            intent: AlbumSheetMutationIntent.SWAP_SLOTS,
            sheetId,
            slotIdA,
            slotIdB
        });
    }

    async function saveDesignEdits() {
        if (designSavePending.current || albumMutationBusy || albumMutationLocked || albumSheetRenderBusy) return false;
        if (!hasDesignDrafts) return true;
        const photoIds = new Set(designPhotos.map(photo => String(photo.id)));
        const sheetsById = new Map(album?.sheets?.map(sheet => [sheet.id, sheet]));
        for (const [id, draft] of Object.entries(designDrafts)) {
            const current = sheetsById.get(id);
            if (!current || ["templateId", "slots", "slotLayout", "typographyAssignments"].some(
                field => JSON.stringify(current[field]) !== JSON.stringify(draft.base?.[field])
            ) || draft.slots.some(slot => !photoIds.has(String(slot.photoId)))) {
                setAlbumMutationError("A spread changed or a photo is missing. Return to Design and undo the affected edit before retrying.");
                return false;
            }
        }
        designSavePending.current = true;
        setApplyingDrafts(true);
        try {
            const sheets = album.sheets.map(sheet => {
                const draft = designDrafts[sheet.id];
                return draft ? {
                    ...sheet,
                    slots: draft.slots,
                    slotLayout: draft.slotLayout || sheet.slotLayout || [],
                    typographyAssignments: draft.typographyAssignments || sheet.typographyAssignments || []
                } : sheet;
            });
            if (JSON.stringify(sheets) !== JSON.stringify(album.sheets)) {
                const changed = await mutateAlbum({ intent: AlbumSheetMutationIntent.SET_SHEETS, sheets });
                if (!changed) return false;
            }
            draftHistory.current = { past: [], future: [] };
            setDesignDrafts({});
            return true;
        } finally {
            designSavePending.current = false;
            setApplyingDrafts(false);
        }
    }

    async function setAlbumSheetSlotCrop(sheetId, slotId, cropFocus, position) {
        const changed = await mutateAlbum({
            intent: AlbumSheetMutationIntent.SET_SLOT_CROP,
            sheetId,
            slotId,
            cropFocus, position
        });
        if (changed) await renderAlbumSheet(sheetId);
    }

    async function setAlbumSheetTypography(assignments, document) {
        if (!activeSheet?.id || !activeTemplate) return;
        const documentName = document?.name || "";
        const templateName = activeTemplate.fileName || activeTemplate.name || "";
        if (documentName !== templateName) {
            setAlbumMutationError("Open the selected sheet's PSD before assigning typography.");
            return;
        }
        const updatedLayerIds = assignments.map(item => String(item.layerId));
        await mutateAlbum({
            intent: AlbumSheetMutationIntent.SET_TYPOGRAPHY,
            sheetId: activeSheet.id,
            assignments: [
                ...(activeSheet.typographyAssignments || []).filter(
                    item => !updatedLayerIds.includes(String(item.layerId))
                ),
                ...assignments
            ]
        });
    }

    async function renderAlbumSheet(sheetId) {
        if (!sheetId || albumSheetRenderBusy) return;
        setAlbumSheetRenderBusy(true);
        setAlbumMutationError(null);
        try {
            const request = App.createAlbumSheetRenderRequest(sheetId);
            if (!request.accepted) {
                setAlbumMutationError(request.reasonCodes?.join(", ") || "Cannot render sheet.");
                return;
            }
            const result = await App.executeAlbumSheetRenderRequest(request.request, undefined,
                {autoSaveEnabled: false, exportEnabled: false});
            if (result?.status !== "COMPLETED") {
                throw new Error("Spread rendering did not complete. Check the batch details before retrying.");
            }
            return true;
        } catch (error) {
            setAlbumMutationError(error?.message || "Failed to render sheet.");
        } finally {
            setAlbumSheetRenderBusy(false);
        }
    }

    const albumSettings = project?.metadata?.albumSettings;
    const autoArrangePages = SPECIAL_ALBUM_PAGES.flatMap(page => {
        const photo = specialPhoto(page);
        if (!photo) return [];
        return [{...page, photo}];
    });

    async function openAutoArrange() {
        if (await saveDesignEdits()) setIsAutoFlowModalOpen(true);
    }

    function designEvents() {
        return eventWorkspace(App.getPhotoEventChapters(), workspacePhotos, groupPhotosByEvent(workspacePhotos));
    }

    const manualSections = React.useMemo(() => {
        if (activeWorkspaceMode !== "DESIGNER") return null;
        const events = designEvents();
        const eventByKey = new Map(events.items.flatMap(event => event.photoKeys.map(key => [key, event])));
        const sectionByPhotoId = new Map(designPhotos.map(photo => {
            const key = photoDecisionKey(photo);
            return [String(photo.id), designPhotoSection({event: eventByKey.get(key), portrait: portraitKeys.has(key)})];
        }));
        for (const page of autoArrangePages) sectionByPhotoId.set(String(page.photo.id), page.pick);
        return {photos: orderAlbumPhotosByEvent(designPhotos, events), sectionByPhotoId,
            eventByPhotoKey: new Map([...eventByKey].map(([key, event]) => [key, event.chapterId]))};
    }, [activeWorkspaceMode, workspacePhotos, project?.metadata?.photoEventChapters,
        project?.metadata?.photoStoryOrder, project?.metadata?.photoDecisions,
        project?.metadata?.couplePortraitPhotos, project?.metadata?.albumPhotoSelects, designPhotos]);

    function spreadPlanInputs() {
        const reserved = new Set(autoArrangePages.map(page => String(page.photo.id)));
        const events = designEvents();
        const photos = orderAlbumPhotosByEvent(designPhotos.filter(photo => !reserved.has(String(photo.id))), events);
        const portraitKeys = new Set(importantPhotoKeys(App.project.getProject()?.metadata?.couplePortraitPhotos));
        const chapters = new Map(events.items.map(event => [event.chapterId, event]));
        const eventRows = planAlbumSpreadsByEvent(photos, events, (eventPhotos, name, id) => {
            const lanes = autoArrangeSectionLanes(eventPhotos, chapters.get(id) || {name}, id,
                photo => portraitKeys.has(photoDecisionKey(photo)));
            return [{id, name, photoCount: eventPhotos.length, lanes}];
        });
        const photoKinds = new Map();
        for (const row of eventRows) {
            for (const lane of row.lanes) {
                const kind = lane.portrait ? "portrait" : lane.group || lane.section === "family" ? "group" : "";
                if (kind) for (const photo of lane.photos) photoKinds.set(String(photo.id), kind);
            }
        }
        return {photos, eventRows, photoKinds};
    }

    async function previewSpreadPlan({counts, locks, reviewedTails}, report) {
        const {photos, eventRows, photoKinds} = spreadPlanInputs();
        if (!photos.length && !autoArrangePages.length) throw new Error("Add photos in Arrange Album first.");
        if (albumSettings && !App.getRegisteredProjectTemplates().length) {
            report("Scanning the project template set…");
            const result = await App.revalidateProjectTemplates({reason: "USER_REVALIDATE"});
            if (!App.getRegisteredProjectTemplates().length) {
                throw new Error("No PSD templates could be registered. Add templates to the project or check the linked folder.");
            }
            if (!result?.persisted) throw new Error("Template registry changes could not be saved.");
            refreshRegisteredTemplates();
        }
        const registered = App.getRegisteredProjectTemplates().filter(item => item.validationState === "READY");
        const categories = new Set(eventRows.flatMap(row => row.lanes.map(lane => lane.section)));
        const templates = registered.filter(item => categories.has(designTemplateSection(item)) &&
            (item.slotCount == null || item.slotCount >= 2));
        const specialCategories = new Set(autoArrangePages.map(page => page.pick));
        const requested = [...templates, ...registered.filter(item => specialCategories.has(templateCategory(item)) &&
            (item.slotCount == null || item.slotCount === 1))];
        const catalog = await readDesignTemplates(requested,
            (completed, item) => report(`Reading template ${completed} of ${requested.length} · ${item?.fileName || ""}`));
        const currentSheets = (albumHistoryRef.current?.present || album)?.sheets || [];
        const special = autoArrangePages.map(page => {
            const preferred = currentSheets.find(sheet => sheet.id === page.id)?.templateId;
            const template = selectSpecialPageTemplate(page.photo,
                catalog.filter(item => templateCategory(item) === page.pick), preferred);
            if (!template) throw new Error(`Add a one-slot PSD for ${page.label}, then refresh templates.`);
            const slots = assignPhotosToTemplateSlots([page.photo], template, true);
            return {id: page.id, label: page.label, templateId: template.id, slots};
        });
        const matchingSpreads = catalog.filter(template => categories.has(designTemplateSection(template)) &&
            matchesAlbumSpreadSize(template, albumSettings));
        if (albumSettings && templates.length && !matchingSpreads.length) {
            throw new Error(`No registered main spread PSD matches ${albumSettings.width} × ${albumSettings.height} in at ${albumSettings.ppi} PPI.`);
        }
        const bySection = new Map([...categories].map(section =>
            [section, autoArrangeSectionTemplates(matchingSpreads, section)]));
        const rows = eventRows.map(row => ({...row, lanes: row.lanes.map(lane =>
            ({...lane, templates: bySection.get(lane.section)}))}));
        report("Planning spreads by event…");
        await new Promise(resolve => setTimeout(resolve, 0));
        const review = reviewAlbumSpreadPlan(rows, {
            target: photos.length ? albumSettings?.targetSpreads ?? null : null,
            tolerance: SPREAD_TARGET_TOLERANCE, counts, locks, reviewedTails, ratings: designRatings, importantIds: importantPhotoIds, photoKinds,
            maxSpreads: MAX_SHEETS - special.length
        });
        return {...review, projectId, catalog, special};
    }

    async function generateSpreadPlan(plan, report) {
        if (!plan.ready || plan.projectId !== App.project.getProject()?.metadata?.id) {
            throw new Error("Preview an arrangement for this project first.");
        }
        const numbers = {Spread: 0, Portrait: 0};
        const eventSheets = plan.rows.flatMap(row => row.lanes.flatMap(lane => lane.spreads.map(({sheet}) => {
            const prefix = lane.portrait ? "Portrait" : "Spread";
            const number = ++numbers[prefix];
            return {...sheet, id: `${prefix}_${number}`, label: `${prefix} ${number}`};
        })));
        const sheets = orderAlbumPages([...plan.special, ...eventSheets]);
        const current = albumHistoryRef.current?.present || album;
        const normalized = inspectAlbum({...current, sheets});
        if (!normalized.valid) throw new Error("The arrangement exceeds the album limits or contains invalid sheets.");
        setAlbumSheetRenderBusy(true);
        setAlbumMutationError(null);
        try {
            report("Saving arranged spreads…");
            if (JSON.stringify(current?.sheets) !== JSON.stringify(normalized.album.sheets) &&
                !(await mutateAlbum({intent: AlbumSheetMutationIntent.SET_SHEETS, sheets}))) {
                throw new Error("The arrangement could not be saved.");
            }
            selectAlbumSheet(sheets[0]);
        } finally {
            setAlbumSheetRenderBusy(false);
        }
    }

    async function replaceMainSpreadTemplate(templateId) {
        if (!activeSheet || specialAlbumPage(activeSheet.id) || activeSheet.templateId === templateId) return;
        if (!(await saveDesignEdits())) return;
        const current = albumHistoryRef.current?.present || album;
        const sheet = current.sheets.find(item => item.id === activeSheet.id);
        if (!sheet) return;
        if ((sheet.slots || []).some(slot => !acceptsDesignPhoto(templateId, slot.photoId))) {
            setAlbumMutationError("A photo in this spread is assigned to a special page.");
            return;
        }
        setAlbumSheetRenderBusy(true);
        try {
            const descriptor = await readTemplateForDesign(templateId);
            const targetSlots = readingOrder(descriptor.smartObjects, descriptor.width);
            if (!targetSlots.length) throw new Error("This PSD has no usable photo slots.");
            const byEvent = new Map(designEvents().items.flatMap(event =>
                event.photoKeys.map(key => [key, event.chapterId])));
            const eventById = new Map(designPhotos.map(photo =>
                [String(photo.id), byEvent.get(photoDecisionKey(photo))]));
            const originalTemplate = templateList.find(item => item.id === sheet.templateId);
            const lane = templateCategory(descriptor);
            const eventId = eventById.get(String(sheet.slots?.[0]?.photoId));
            const isLegacyContinuation = (source, next) => !next.continuationOf &&
                /^Continuation_\d+$/.test(next.id) && next.label === "Continued" &&
                templateCategory(templateList.find(item => item.id === next.templateId)) === lane &&
                [...(source.slots || []), ...(next.slots || [])].every(slot =>
                    eventById.get(String(slot.photoId)) === eventId &&
                    acceptsDesignPhoto(templateId, slot.photoId));
            const getSlots = item => {
                const existing = (item.slots || []).map(slot => slot.slotId);
                const entry = templateList.find(value => value.id === item.templateId);
                const preview = PsdPreviews.get(PsdPreviews.key(projectId, null, entry));
                if (!preview?.regions?.length) return existing;
                const visible = layoutRegions(preview.regions, item.slotLayout || []).filter(region => !region.hidden);
                const ordered = readingOrder(visible.map(region => ({layerId: region.id, bounds: {
                    left: region.x, right: region.x + region.width,
                    top: region.y, bottom: region.y + region.height
                }})), 1).map(region => region.layerId);
                const visibleIds = new Set(ordered.map(String));
                return existing.every(id => visibleIds.has(String(id))) ? ordered : existing;
            };
            const usedIds = new Set(current.sheets.map(item => item.id));
            const nextSheets = reflowTemplate({
                sheets: current.sheets, index: current.sheets.indexOf(sheet), templateId,
                slotIds: targetSlots.map(slot => slot.layerId), isLegacyContinuation, getSlots,
                makeContinuation: (_, carry, assign) => {
                    let number = 1;
                    while (usedIds.has(`Continuation_${number}`)) number++;
                    const ids = (sheet.slots || []).map(slot => slot.slotId);
                    if (!originalTemplate || !ids.length) throw new Error("Could not place the remaining photos.");
                    const id = `Continuation_${number}`;
                    usedIds.add(id);
                    return {id, label: "Continued",
                        templateId: originalTemplate.id, slotLayout: sheet.slotLayout || [],
                        slots: assign(carry, ids)};
                }
            });
            if (nextSheets.length > MAX_SHEETS) throw new Error("The remaining photos need a continuation spread. The album is at its spread limit.");
            await mutateAlbum({intent: AlbumSheetMutationIntent.SET_SHEETS, sheets: nextSheets}, {selectSheetId: sheet.id});
        } catch (error) {
            setAlbumMutationError(error.message || "Could not replace the spread template.");
        } finally {
            setAlbumSheetRenderBusy(false);
        }
    }

    async function swapMainSpreadPositions(firstId, secondId) {
        if (firstId === secondId || specialAlbumPage(firstId) || specialAlbumPage(secondId)) return;
        if (!(await saveDesignEdits())) return;
        const current = albumHistoryRef.current?.present || album;
        const sheets = [...current.sheets];
        const first = sheets.findIndex(item => item.id === firstId);
        const second = sheets.findIndex(item => item.id === secondId);
        if (first < 0 || second < 0 || sheets[first].continuationOf || sheets[second].continuationOf) return;
        [sheets[first], sheets[second]] = [sheets[second], sheets[first]];
        await mutateAlbum({intent: AlbumSheetMutationIntent.SET_SHEETS, sheets});
    }

    async function refreshDesignTemplates() {
        if (!(await saveDesignEdits())) return;
        setAlbumMutationBusy(true);
        setAlbumMutationError(null);
        try {
            const result = await App.revalidateProjectTemplates({ reason: "USER_REVALIDATE" });
            if (!result?.persisted) throw new Error("Template registry changes could not be saved.");
            refreshRegisteredTemplates();
            if (result.discoveryErrors?.length) {
                setAlbumMutationError(`Could not read: ${result.discoveryErrors.join(", ")}`);
            }
        } catch (error) {
            setAlbumMutationError(error?.message || "Could not refresh templates.");
        } finally {
            setAlbumMutationBusy(false);
        }
    }

    async function openExportSettings(scope = "album") {
        if (exportPreparationPending.current) return;
        exportPreparationPending.current = true;
        setExportPreparation({ busy: true, error: "" });
        try {
            if (!(await syncSpecialAlbumPhotos())) throw new Error("The album selections could not be saved.");
            const selectedAlbum = albumForOutput(albumHistoryRef.current?.present || album, scope);
            if (!selectedAlbum?.sheets.length) throw new Error("No pages are available for this export.");
            for (const sheet of selectedAlbum.sheets) {
                const page = specialAlbumPage(sheet.id);
                if (page && !specialPhoto(page)) {
                    throw new Error(`Choose a ${page.label} photo in Arrange Album before exporting.`);
                }
            }
            setExportTemplates(await App.readAlbumExportTemplates(selectedAlbum));
            setExportScope(scope);
            setExportPreparation({ busy: false, error: "" });
            setIsPrintProofModalOpen(true);
        } catch (error) {
            setExportPreparation({ busy: false, error: error?.message || "Export preparation failed." });
        } finally {
            exportPreparationPending.current = false;
        }
    }

    async function handleExportPrint(exportPayload, onUpdate) {
        if (exportPayload?.type === "LAB_PRINT") {
            setAlbumSheetRenderBusy(true);
            try {
                const summary = await App.executeAlbumBatchRender({
                    album: albumForOutput(albumHistoryRef.current?.present || album, exportScope),
                    exportOptions: { ...exportPayload, scope: exportScope }
                }, onUpdate);
                if (summary?.cancelled) return summary;
                if (!summary?.success) {
                    const failedSheets = Number(summary?.failedSheets) || 0;
                    const error = new Error(
                        `Lab Print Batch completed with ${failedSheets} failed spread(s).`
                    );
                    error.code = "ALBUM_BATCH_RENDER_FAILED";
                    error.summary = summary;
                    throw error;
                }
                return summary;
            } finally {
                setAlbumSheetRenderBusy(false);
            }
        }
        throw new Error("This export format is not available.");
    }

    async function restoreAlbumHistory(operation) {

        if (!albumHistory || albumMutationBusy) return;

        const transition = operation(albumHistory);
        if (!transition.changed) return;

        setAlbumMutationBusy(true);
        setAlbumMutationError(null);
        try {
            const result = await App.saveAlbumSheetHistory(
                albumHistory,
                transition.history
            );
            if (!result.accepted) {
                setAlbumMutationError(result.reasonCodes?.join(", ") || "Sheet history was not saved.");
                return;
            }
            albumHistoryRef.current = result.history;
            setAlbumHistory(result.history);
        } catch (error) {
            setAlbumMutationError(error?.message || "Sheet history was not saved.");
        } finally {
            setAlbumMutationBusy(false);
        }

    }

    const photoHistory = activeWorkspaceMode === "LIBRARY";
    const shortcuts = WORKSPACE_SHORTCUTS[activeWorkflowKey];
    const shortcutsOpen = Boolean(shortcuts && shortcutPanels[activeWorkflowKey] === projectId);
    const designHistoryBusy = applyingDrafts || albumMutationLocked || albumMutationBusy || albumSheetRenderBusy;
    const canUseHistory = stack => photoHistory
        ? Boolean(stack === "past" ? libraryHistoryControls?.canUndo : libraryHistoryControls?.canRedo)
        : !designHistoryBusy && Boolean(draftHistory.current[stack].length ||
            (!hasDesignDrafts && albumHistory?.[stack]?.length));


    const designUndoAction = useRef(null);
    designUndoAction.current = redo => {
        if (activeWorkspaceMode !== "DESIGNER" || applyingDrafts || albumMutationBusy ||
            albumMutationLocked || albumSheetRenderBusy || isAutoFlowModalOpen) return false;
        const stack = redo ? "future" : "past";
        if (!draftHistory.current[stack].length && (hasDesignDrafts || !albumHistory?.[stack]?.length)) return false;
        undoDesign(redo);
        return true;
    };
    useEffect(() => {
        const key = event => {
            if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.repeat ||
                !["z", "y"].includes(event.key?.toLowerCase()) ||
                event.target?.closest?.("input,textarea,select,[contenteditable]")) return;
            if (designUndoAction.current(event.shiftKey || event.key.toLowerCase() === "y")) {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        document.addEventListener("keydown", key, true);
        return () => document.removeEventListener("keydown", key, true);
    }, []);

    const loadTemplates = useCallback(
        () => App.getProjectTemplates(),
        []
    );
    const getRegisteredProjectTemplates = () => App.getRegisteredProjectTemplates();
    const revalidateProjectTemplates = async options => {
        const result = await App.revalidateProjectTemplates(options);
        refreshRegisteredTemplates();
        return { ...result, document: App.refreshCurrentTemplateDocument() };
    };
    const getTemplateRegistryPreflightState = () => App.getTemplateRegistryPreflightState();
    const getTemplateRegistryRecoveryCompatibility = () =>
        App.getTemplateRegistryRecoveryCompatibility();

    const addCurrentPsdToProject = async (file, category) => {
        const result = await App.addCurrentPsdToProject(file, category);
        refreshRegisteredTemplates();
        return result;
    };
    const getActivePhotoshopDocument = () => App.getActivePhotoshopDocument();

    const removeRegisteredProjectTemplate = async id => {
        const result = await App.removeRegisteredProjectTemplate(id);
        refreshRegisteredTemplates();
        return result;
    };
    const moveRegisteredProjectTemplate = async (id, targetIndex, method) => {
        const result = await App.moveRegisteredProjectTemplate(id, targetIndex, method);
        refreshRegisteredTemplates();
        return result;
    };
    const requestBatchCancellation = () => App.requestBatchCancellation();

    const openTemplate = file =>
        App.openTemplateDocument(file);
    const planPhotoPlacement = options =>
        App.planPhotoPlacement(options);

    const getCurrentPlacementPlan = () =>
        App.getCurrentPlacementPlan();

    const buildPlacementExecutionPlan = () =>
        App.buildPlacementExecutionPlan();

    const getCurrentPlacementExecutionPlan = () =>
        App.getCurrentPlacementExecutionPlan();

    const getCurrentReplacementRequest = () =>
        App.getCurrentReplacementRequest();

    const executeReplacementStep = step =>
        App.executeReplacementStep(step);

    const executeReplacementBatch = onProgress =>
        App.executeReplacementBatch(onProgress);

    const getCurrentExecutionSummary = () =>
        App.getCurrentExecutionSummary();

    const getCurrentBatchProgress = () =>
        App.getCurrentBatchProgress();

    const getCurrentExecutionLifecycle = () =>
        App.getCurrentExecutionLifecycle();

    const executeProject = onUpdate =>
        App.executeProject(onUpdate, { selectedPhotoIds: App.getDesignPhotos().map(photo => photo.id) });
    const createAlbumSheetRenderRequest = sheetId =>
        App.createAlbumSheetRenderRequest(sheetId);
    const executeAlbumSheetRenderRequest = (request, onUpdate) =>
        App.executeAlbumSheetRenderRequest(request, onUpdate);
    const runRecovery = async (action, onUpdate) => {
        const result = await action(summary => {
            onUpdate?.(summary);
            forceRefresh(value => value + 1);
        });
        forceRefresh(value => value + 1);
        return result;
    };
    const resumeProjectBatch = onUpdate =>
        runRecovery(update => App.resumeProjectBatch(update), onUpdate);
    const retryFailedTemplates = onUpdate =>
        runRecovery(update => App.retryFailedTemplates(update), onUpdate);
    const clearRecoveryState = async () => {
        const result = await App.clearRecoveryState();
        forceRefresh(value => value + 1);
        return result;
    };
    const getBatchRecoveryState = () =>
        App.getBatchRecoveryState();

    const getCurrentProjectExecutionSummary = () =>
        App.getCurrentProjectExecutionSummary();

    const getPhotos = () =>
        App.getPhotos();

    const getCurrentTemplate = () =>
        App.getCurrentTemplate();

    const applyManualTypography = request =>
        App.applyManualTypography(request);

    const setAutoSaveEnabled = enabled =>
        App.setAutoSaveEnabled(enabled);

    const getAutoSaveEnabled = () =>
        App.getAutoSaveEnabled();

    const setAutoSaveMode = mode =>
        App.setAutoSaveMode(mode);

    const getAutoSaveMode = () =>
        App.getAutoSaveMode();

    const getCurrentAutoSaveResult = () =>
        App.getCurrentAutoSaveResult();

    const setExportEnabled = enabled =>
        App.setExportEnabled(enabled);

    const getExportEnabled = () =>
        App.getExportEnabled();

    const setExportFormat = format =>
        App.setExportFormat(format);

    const getExportFormat = () =>
        App.getExportFormat();

    const getCurrentExportResult = () =>
        App.getCurrentExportResult();

    return (
        <div
            ref={workspaceRoot}
            className="albumai-workspace-layout"
            style={{
                display: "flex",
                flexDirection: "column",
                height: "100%",
                width: "100%",
                boxSizing: "border-box",
                minHeight: 0,
                overflow: "hidden",
                color: "#ffffff",
                background: "#121418"
            }}
        >
            <LibraryLoadGate rootRef={workspaceRoot}
                opening={isImportingPhotos || (projectAction === "OPENING" && !reopeningPhotos)}
                status={(reopeningPhotos && reopenProgress) ||
                    (App.photoWorkspace.metadataStatus.phase === "reading" ? App.photoWorkspace.metadataStatus :
                        activeWorkspaceMode === "DESIGNER" && previewPreparation?.phase === "preparing"
                            ? previewPreparation : App.photoWorkspace.metadataStatus)}
                onRetry={() => App.photoWorkspace.startMetadataExtraction(App.getPhotos(), App.photoWorkspace.lifecycleGeneration)} />
            {/* Top Workspace Navigation Bar */}
            <header
                className={`workspace-top-bar${hasProject ? " workspace-top-bar--library workspace-top-bar--standard" : ""}`}
                style={{ minHeight: 42 }}
            >
                <div className="workspace-brand-group">
                    {hasProject ? (
                        <>
                            <span className="workspace-brand-mark" aria-hidden="true">✦</span>
                            <span className="workspace-brand-copy">
                                <strong>AlbumAI Pro</strong>
                                <small>{project.metadata.name}</small>
                            </span>
                        </>
                    ) : (
                        <>
                            <span className="workspace-brand-title">
                                <span>✨ AlbumAI Pro</span>
                            </span>
                            <span className={`workspace-project-badge ${hasProject ? "active" : ""}`}>
                                {hasProject ? `📁 ${project.metadata.name}` : `v${ALBUMAI_VERSION}`}
                            </span>
                        </>
                    )}
                </div>

                {hasProject && (
                    <>
                        <nav className="wizard-step-bar product-workflow-bar" role="navigation" aria-label="Product workflow">
                            {PRODUCT_WORKFLOW_STEPS.map((step, idx) => {
                                const isActive = activeWorkflowKey === step.key;
                                const canOpenDesigner = hasProject && (reopeningPhotos || workspacePhotos.length > 0);
                                const canOpenExport = canExportDesign;
                                const isLocked = (step.key === "ARRANGE" && !canArrange) ||
                                    (step.key === "DESIGNER" && !canOpenDesigner) ||
                                    (step.key === "EXPORT" && !canOpenExport);
                                const isCompleted = step.key === "LIBRARY"
                                    ? workspacePhotos.length > 0
                                    : step.key === "DESIGNER"
                                        ? Boolean(wizardCompletedSteps?.has(4))
                                        : step.key === "EXPORT"
                                            ? Boolean(wizardCompletedSteps?.has(5))
                                            : false;

                                let cls = "wizard-step";
                                if (isActive) cls += " wizard-step--active";
                                if (isCompleted) cls += " wizard-step--completed";
                                if (isLocked) cls += " wizard-step--locked";

                                return (
                                    <React.Fragment key={step.key}>
                                        {idx > 0 && (
                                            <div
                                                className={`wizard-step-connector${isActive ? " filled" : ""}`}
                                                aria-hidden="true"
                                            />
                                        )}
                                        <SidebarButton
                                            className={cls}
                                            onClick={async () => {
                                                if ((step.key === "LIBRARY" || step.key === "ARRANGE") && await saveDesignEdits()) {
                                                    setArrangeProjectId(step.key === "ARRANGE" ? projectId : null);
                                                    setWizardStep(1);
                                                }
                                                if (step.key === "DESIGNER") {
                                                    handleWizardStepClick(4, { directDesignerEntry: true });
                                                }
                                                if (step.key === "EXPORT") handleWizardStepClick(5);
                                            }}
                                            disabled={isLocked}
                                            title={isLocked ? `${step.label} is not ready yet` : step.label}
                                            aria-current={isActive ? "step" : undefined}
                                        >
                                            <span className="wizard-step-label">{step.label}</span>
                                        </SidebarButton>
                                    </React.Fragment>
                                );
                            })}
                            {shortcuts && <SidebarButton className="workspace-shortcut-toggle"
                                aria-label="Keyboard shortcuts" title="Keyboard shortcuts"
                                aria-expanded={shortcutsOpen} aria-controls="workspace-shortcut-panel"
                                onClick={() => setShortcutPanels(previous => ({
                                    ...previous, [activeWorkflowKey]: shortcutsOpen ? null : projectId
                                }))}><WorkspaceControlIcon kind="keyboard"/></SidebarButton>}
                        </nav>

                        <div className="workspace-quick-actions">
                            <div className="workspace-library-history" role="group" aria-label="History">
                                <SidebarButton className="workspace-quick-btn workspace-history-icon"
                                    onClick={() => photoHistory ? libraryHistoryControls?.undo() : undoDesign(false)}
                                    disabled={!canUseHistory("past")} title="Undo" aria-label="Undo"><WorkspaceControlIcon kind="undo"/></SidebarButton>
                                <SidebarButton className="workspace-quick-btn workspace-history-icon"
                                    onClick={() => photoHistory ? libraryHistoryControls?.redo() : undoDesign(true)}
                                    disabled={!canUseHistory("future")} title="Redo" aria-label="Redo"><WorkspaceControlIcon kind="redo"/></SidebarButton>
                            </div>
                            <SidebarButton
                                className="workspace-quick-btn workspace-save-btn"
                                onClick={saveProject}
                                disabled={!hasProject || Boolean(projectAction)}
                                title="Save Project Metadata"
                            >
                                {projectAction === "SAVING" ? "Saving…" : "Save"}
                            </SidebarButton>
                            <SidebarButton
                                className="workspace-quick-btn workspace-close-project-btn"
                                onClick={closeProject}
                                disabled={!hasProject || Boolean(projectAction)}
                                title="Close project"
                                aria-label="Close project"
                            >
                                ×
                            </SidebarButton>
                        </div>
                    </>
                )}
            </header>

            {hasProject && shortcutsOpen && <section id="workspace-shortcut-panel"
                className="workspace-shortcut-panel" aria-label="Keyboard shortcuts">
                {shortcuts.map(([keys, description]) => <div key={keys}>
                    <kbd>{keys}</kbd><span>{description}</span>
                </div>)}
            </section>}

            {/* Mode-specific Workspace View */}
            <div className="workspace-view-container">
                {!hasProject ? (
                    <div className="welcome-landing-screen project-setup-screen">
                        <section className="project-setup-card" aria-labelledby="project-setup-heading">
                            <div className="project-setup-header">
                                <h1 id="project-setup-heading">New project</h1>
                                <SidebarButton className="project-setup-button" onClick={openProject}
                                    disabled={hasProject || Boolean(projectAction)}>
                                    {projectAction === "OPENING" ? "Opening…" : "Open existing project"}
                                </SidebarButton>
                            </div>
                            <div className="project-setup-section">
                                <label className="project-setup-label" htmlFor="new-project-name">Project name</label>
                                <input id="new-project-name" value={projectName}
                                    onChange={event => setProjectName(event.target.value)}
                                    placeholder="e.g. Rahul & Ananya"
                                    disabled={Boolean(projectAction)} />
                            </div>

                            <div className="project-setup-section">
                                <h2>Album settings</h2>
                            <div className="create-project-album">
                                <div><span>Album type</span><UxpDropdown ariaLabel="Album type" value={albumSetup.type} options={ALBUM_TYPES}
                                    disabled={Boolean(projectAction)} onValueChange={type => updateAlbumSetup({
                                        type, size: type === "layflat" ? "36x12" : "custom",
                                        width: type === "layflat" ? "36" : "", height: type === "layflat" ? "12" : ""
                                    })} /></div>
                                <div><span>Spread size</span><UxpDropdown ariaLabel="Spread size" value={albumSetup.size} options={albumSetup.type === "layflat" ? ALBUM_SIZES : ALBUM_SIZES.slice(-1)}
                                    disabled={Boolean(projectAction)} onValueChange={size => {
                                        if (size === "custom") updateAlbumSetup({size});
                                        else {
                                            const [width, height] = size.split("x");
                                            updateAlbumSetup({size, width, height});
                                        }
                                    }} /></div>
                                {albumSetup.size === "custom" && <>
                                    <div><span>Width (in)</span><input aria-label="Width in inches" inputMode="decimal"
                                        value={albumSetup.width} disabled={Boolean(projectAction)}
                                        onChange={event => updateAlbumSetup({width: event.target.value})} /></div>
                                    <div><span>Height (in)</span><input aria-label="Height in inches" inputMode="decimal"
                                        value={albumSetup.height} disabled={Boolean(projectAction)}
                                        onChange={event => updateAlbumSetup({height: event.target.value})} /></div>
                                </>}
                                <div><span>PPI</span><UxpDropdown ariaLabel="PPI" value={albumSetup.ppi}
                                    options={[200, 250, 300].map(value => ({value: String(value), label: String(value)}))}
                                    disabled={Boolean(projectAction)} onValueChange={ppi => updateAlbumSetup({ppi})} /></div>
                                <div><span>Target main spreads</span><input aria-label="Target main spreads" inputMode="numeric"
                                    maxLength={3} value={albumSetup.targetSpreads} disabled={Boolean(projectAction)}
                                    onChange={event => updateAlbumSetup({targetSpreads: event.target.value})} /></div>
                            </div>
                                <div className="project-setup-template">
                                    <div className="project-setup-template-name">
                                        <span className="project-setup-label">Template set</span>
                                        <span>{albumSetup.templateSet?.name || "Project Templates folder"}</span>
                                    </div>
                                    <SidebarButton className="project-setup-button" disabled={Boolean(projectAction)}
                                        onClick={chooseProjectTemplateSet}>
                                        {albumSetup.templateSet ? "Change folder" : "Link PSD folder"}
                                    </SidebarButton>
                                    {albumSetup.templateSet && <SidebarButton className="project-setup-button"
                                        disabled={Boolean(projectAction)}
                                        onClick={() => updateAlbumSetup({templateSet: null})}>Use project folder</SidebarButton>}
                                </div>
                            </div>

                            <div className="project-setup-section">
                                <h2>Wedding preset</h2>
                                <div className="create-project-album">
                                    <div><span>Coverage</span><UxpDropdown ariaLabel="Coverage" value={coverage}
                                        options={[{value: "", label: "No preset"}, ...WEDDING_COVERAGES]}
                                        disabled={Boolean(projectAction)} onValueChange={setCoverage} /></div>
                                    <div><span>Ceremony tradition</span><UxpDropdown ariaLabel="Ceremony tradition"
                                        value={coverage ? tradition : ""}
                                        options={coverage ? CEREMONY_TRADITIONS : [{value: "", label: "Select coverage first"}]}
                                        disabled={!coverage || Boolean(projectAction)} onValueChange={setTradition} /></div>
                                </div>
                            </div>

                            {projectError && <div className="project-setup-error" role="alert">{projectError}</div>}
                            <div className="project-setup-footer">
                                <SidebarButton className="project-setup-button project-setup-primary"
                                    onClick={createProject} disabled={Boolean(projectAction) || !projectName.trim()}>
                                    {projectAction === "CREATING" ? "Creating project…" : "Create project"}
                                </SidebarButton>
                            </div>
                        </section>
                    </div>
                ) : activeWorkspaceMode === "LIBRARY" && (
                    <div className="library-workspace-container library-workspace-container--production">
                        <PhotoBrowserSection
                            arrangeAlbumOpen={arrangeAlbumOpen}
                            eventToReview={eventToReview?.projectId === projectId ? eventToReview : null}
                            photos={App.getPhotos()}
                            onPhotoClick={onPhotoClick}
                            focusedPhotoId={focusedPhotoId}
                            onFocusPhoto={setFocusedPhotoId}
                            projectId={project?.metadata?.id || null}
                            folderLoaded={photoFolderAvailable}
                            folderMessage={photoFolderMessage}
                            onOpenFolder={openFolder}
                            onRefresh={refreshFolder}
                            onChangePhotoFolder={changePhotoFolder}
                            isLoading={isImportingPhotos}
                            loadingPhotoCount={importedPhotoCount}
                            photoFolderChange={{
                                ...photoFolderChange,
                                onCancel: cancelPhotoFolderChange,
                                onConfirm: confirmPhotoFolderChange,
                                onRecoveryAcceptance: accepted => setPhotoFolderChange(
                                    previous => ({ ...previous, clearRecovery: accepted })
                                )
                            }}
                            onHistoryControlsChange={setLibraryHistoryControls}
                        />
                    </div>
                )}

                {activeWorkspaceMode === "DESIGNER" && (
                    hasProject ? <DesignWorkspace key={project?.metadata?.id}
                        drafts={designDrafts}
                        onDraftBatchChange={changes => editDrafts(previous => ({...previous, ...changes}))} onDraftChange={(id, draft) => editDrafts(previous => {
                            const next = {...previous}; if (draft) next[id] = draft; else delete next[id]; return next;
                        })}
                        projectId={project?.metadata?.id}
                        previewPreparation={previewPreparation}
                        onCancelPreview={App.projectBatchRunning ? () => App.requestBatchCancellation() : null}
                        onPreviewTemplate={async id => {
                            if (albumSheetRenderBusy) return;
                            setAlbumSheetRenderBusy(true); setAlbumMutationError(null);
                            try { await App.previewTemplate(id); }
                            catch (error) { setAlbumMutationError(error.message); }
                            finally { setAlbumSheetRenderBusy(false); }
                        }}
                        sheets={album?.sheets || []} sheet={activeSheet} template={activeTemplate}
                        templates={templateList.map(item => {
                            const cached = designTemplateData.current.get(item.id);
                            return cached?.projectId === projectId ? cached.layout : item;
                        })} photos={manualSections?.photos || designPhotos}
                        allPhotos={workspacePhotos}
                        eventByPhotoKey={manualSections?.eventByPhotoKey}
                        sectionByPhotoId={manualSections?.sectionByPhotoId}
                        reservedPhotoIds={new Set(autoArrangePages.map(page => String(page.photo.id)))}
                        acceptsPhoto={acceptsDesignPhoto}
                        photoDecisions={photoDecisions}
                        selectedPhotoId={designPhotoId} onSelectPhoto={setDesignPhotoId}
                        templateId={albumTemplateId} onSelectTemplate={setAlbumTemplateId}
                        onSetSpecialTemplate={setSpecialAlbumTemplate} onReplaceTemplate={replaceMainSpreadTemplate}
                        onRefreshTemplates={refreshDesignTemplates} importantPhotoIds={importantPhotoIds}
                        typographyTargetRef={setDesignTypographyTarget}
                        onSelectSheet={selectAlbumSheet} onAddSheet={addAlbumSheet}
                        onMoveSheet={moveAlbumSheet} onSwapSpreadPositions={swapMainSpreadPositions} onDuplicateSheet={duplicateAlbumSheet} onRemoveSheet={removeAlbumSheet} onRemoveAllSheets={removeAllAlbumSheets}
                        onRenameSheet={(sheetId, label) => mutateAlbum({intent: AlbumSheetMutationIntent.RENAME, sheetId, label})}
                        onArrange={openAutoArrange}
                        onAssignSlot={assignAlbumSheetSlot} onUnassignSlot={unassignAlbumSheetSlot}
                        onSwapSlots={swapAlbumSheetSlots}
                        onPreviewSwap={async (sheetId, a, b) => {
                            if (await swapAlbumSheetSlots(sheetId, a, b)) await renderAlbumSheet(sheetId);
                        }} onSetSlotCrop={setAlbumSheetSlotCrop}
                        onRenderSheet={renderAlbumSheet} renderBusy={albumSheetRenderBusy}
                        disabled={applyingDrafts || albumMutationLocked || albumMutationBusy || albumSheetRenderBusy} error={albumMutationError}
                        templateTools={
                        <TemplateDocumentPanel
                            simpleDesign={true}
                            typographyPortalTarget={designTypographyTarget}
                            loadTemplates={loadTemplates}
                            getRegisteredProjectTemplates={getRegisteredProjectTemplates}
                            revalidateProjectTemplates={revalidateProjectTemplates}
                            getTemplateRegistryPreflightState={getTemplateRegistryPreflightState}
                            getTemplateRegistryRecoveryCompatibility={getTemplateRegistryRecoveryCompatibility}
                            addCurrentPsdToProject={addCurrentPsdToProject}
                            getActivePhotoshopDocument={getActivePhotoshopDocument}
                            onRegistryChange={refreshRegisteredTemplates}
                            removeRegisteredProjectTemplate={removeRegisteredProjectTemplate}
                            moveRegisteredProjectTemplate={moveRegisteredProjectTemplate}
                            requestBatchCancellation={requestBatchCancellation}
                            openTemplate={openTemplate}
                            planPhotoPlacement={planPhotoPlacement}
                            getCurrentPlacementPlan={getCurrentPlacementPlan}
                            buildPlacementExecutionPlan={buildPlacementExecutionPlan}
                            getCurrentPlacementExecutionPlan={getCurrentPlacementExecutionPlan}
                            getCurrentReplacementRequest={getCurrentReplacementRequest}
                            executeReplacementStep={executeReplacementStep}
                            executeReplacementBatch={executeReplacementBatch}
                            getCurrentExecutionSummary={getCurrentExecutionSummary}
                            getCurrentBatchProgress={getCurrentBatchProgress}
                            getCurrentExecutionLifecycle={getCurrentExecutionLifecycle}
                            executeProject={executeProject}
                            albumSheetForRender={activeSheet}
                            createAlbumSheetRenderRequest={createAlbumSheetRenderRequest}
                            executeAlbumSheetRenderRequest={executeAlbumSheetRenderRequest}
                            resumeProjectBatch={resumeProjectBatch}
                            retryFailedTemplates={retryFailedTemplates}
                            clearRecoveryState={clearRecoveryState}
                            getBatchRecoveryState={getBatchRecoveryState}
                            getCurrentProjectExecutionSummary={getCurrentProjectExecutionSummary}
                            getPhotos={getPhotos}
                            getCurrentTemplate={getCurrentTemplate}
                            applyManualTypography={applyManualTypography}
                            onTypographyAssignmentsApplied={({ assignments, document }) =>
                                setAlbumSheetTypography(assignments, document)
                            }
                            customTextPresets={project?.metadata?.typographyTextPresets || null}
                            saveCustomTextPresets={async catalog => {
                                const saved = await App.saveProject(
                                    { typographyTextPresets: catalog },
                                    { reason: "ALB126_CUSTOM_TEXT_PRESETS" }
                                );
                                forceRefresh(value => value + 1);
                                return saved?.metadata?.typographyTextPresets || catalog;
                            }}
                            setAutoSaveEnabled={setAutoSaveEnabled}
                            getAutoSaveEnabled={getAutoSaveEnabled}
                            setAutoSaveMode={setAutoSaveMode}
                            getAutoSaveMode={getAutoSaveMode}
                            getCurrentAutoSaveResult={getCurrentAutoSaveResult}
                            setExportEnabled={setExportEnabled}
                            getExportEnabled={getExportEnabled}
                            setExportFormat={setExportFormat}
                            getExportFormat={getExportFormat}
                            getCurrentExportResult={getCurrentExportResult}
                            projectId={project?.metadata?.id || null}
                            projectName={project?.metadata?.name || ""}
                            hasProject={hasProject}
                        />
                        }
                    /> : <div className="workspace-empty-state"><h3>No Project Open</h3>
                        <button onClick={() => handleWizardStepClick(1)}>Go to Library & Projects</button></div>
                )}

                {activeWorkspaceMode === "EXPORT" && (
                    <div className="workspace-mode-pane">
                        <div className="workspace-empty-state" style={{ background: "#1c1f26", border: "1px solid #2d333f" }}>
                            <div className="workspace-empty-icon">🖨</div>
                            <div className="workspace-empty-title">Export album</div>
                            <div className="workspace-empty-subtitle">
                                Save editable spreads and export JPEGs in storyboard order. Output uses each PSD template’s dimensions and resolution.
                            </div>
                            {exportPreparation.error && <p role="alert">{exportPreparation.error}</p>}
                            <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                                <button
                                    type="button"
                                    className="workspace-empty-action-btn"
                                    style={{ background: "#8957e5", borderColor: "#a371f7" }}
                                    onClick={() => openExportSettings("album")}
                                    disabled={exportPreparation.busy || albumMutationLocked || albumMutationBusy || !albumForOutput(album, "album")?.sheets.length}
                                >
                                    {exportPreparation.busy ? "Checking PSD templates…" : "Export album"}
                                </button>
                                {albumForOutput(album, "box")?.sheets.length > 0 && <SidebarButton
                                    className="design-flow-action" disabled={exportPreparation.busy || albumMutationLocked}
                                    onClick={() => openExportSettings("box")}>Export Box</SidebarButton>}
                                <button
                                    type="button"
                                    className="workspace-empty-action-btn"
                                    style={{ background: "#21262d", borderColor: "#363c4a", color: "#c9d1d9" }}
                                    onClick={() => handleWizardStepClick(4)}
                                >
                                    🎨 Back to Designer
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {isAutoFlowModalOpen && <AutoFlowModal
                pages={autoArrangePages} target={albumSettings?.targetSpreads}
                events={spreadPlanInputs().eventRows}
                replacing={Boolean(album?.sheets?.length)}
                onClose={() => setIsAutoFlowModalOpen(false)} onPreview={previewSpreadPlan} onGenerate={generateSpreadPlan}
                onEditEvent={id => {
                    setEventToReview({projectId, id});
                    setArrangeProjectId(projectId);
                    setWizardStep(1);
                    setIsAutoFlowModalOpen(false);
                }}
            />}

            <PrintProofModal
                isOpen={isPrintProofModalOpen}
                onClose={() => setIsPrintProofModalOpen(false)}
                album={albumForOutput(album, exportScope)}
                scope={exportScope}
                photos={designPhotos}
                templates={exportTemplates}
                onExportPrint={handleExportPrint}
                onCancel={() => App.requestBatchCancellation()}
                disabled={applyingDrafts || albumMutationLocked || albumMutationBusy || albumSheetRenderBusy}
            />
        </div>
    );

}
