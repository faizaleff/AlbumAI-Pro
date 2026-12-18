import {paragraphNumbers} from "./TextStyleFields";
import {nativeTextBox,resizedNativeTextShape} from "./TextBoxGeometry";
import { app, constants, action } from "photoshop";

import DocumentManager from "../core/document/DocumentManager";
import LayerManager from "../core/layers/LayerManager";
import ExecuteModal from "../core/photoshop/ExecuteModal";
import Logger from "../core/photoshop/Logger";

const PLACEMENT_ANCHORS = new Set([
    "TOP_LEFT",
    "TOP_CENTER",
    "TOP_RIGHT",
    "BOTTOM_LEFT",
    "BOTTOM_CENTER",
    "BOTTOM_RIGHT"
]);

export function normalizePhotoshopText(value) {
    return String(value ?? "").replace(/\r\n?|\n/g, "\r");
}

export const TypographyExecutionStatus = Object.freeze({
    SUCCESS: "SUCCESS",
    FAILED: "FAILED"
});

export const TypographyExecutionReason = Object.freeze({
    PLAN_NOT_READY: "PLAN_NOT_READY",
    DOCUMENT_NOT_FOUND: "DOCUMENT_NOT_FOUND",
    TARGET_NOT_FOUND: "TARGET_NOT_FOUND",
    TARGET_NOT_TEXT_LAYER: "TARGET_NOT_TEXT_LAYER",
    TARGET_NOT_EDITABLE: "TARGET_NOT_EDITABLE",
    FONT_UNAVAILABLE: "FONT_UNAVAILABLE",
    HISTORY_UNAVAILABLE: "HISTORY_UNAVAILABLE",
    PHOTOSHOP_REJECTED: "PHOTOSHOP_REJECTED",
    VERIFICATION_FAILED: "VERIFICATION_FAILED",
    PLACEMENT_UNAVAILABLE: "PLACEMENT_UNAVAILABLE"
});

class PhotoshopFontCatalog {

    hasExact(fontFamily) {

        const fonts = app?.fonts;

        if (!fonts) return false;

        if (typeof fonts.getByPostScriptName === "function") {
            try {
                return Boolean(fonts.getByPostScriptName(fontFamily));
            } catch {
                return false;
            }
        }

        try {
            return [...fonts].some(font => font?.postScriptName === fontFamily);
        } catch {
            return false;
        }

    }

}

/**
 * Fail-closed Photoshop boundary for a READY ALB-118 typography plan.
 * The adapter performs no role inference and targets only exact document and
 * layer identities already validated by the detached domain plan.
 */
export default class PhotoshopTypographyAdapter {

    constructor({
        documentManager = new DocumentManager(),
        layerManager = new LayerManager(),
        executeModal = ExecuteModal,
        fontCatalog = new PhotoshopFontCatalog(),
        photoshopApp = app,
        photoshopConstants = constants,
        photoshopAction = action
    } = {}) {

        this.documentManager = documentManager;
        this.layerManager = layerManager;
        this.executeModal = executeModal;
        this.fontCatalog = fontCatalog;
        this.photoshopApp = photoshopApp;
        this.photoshopConstants = photoshopConstants;
        this.photoshopAction = photoshopAction;

    }

    async execute({ plan, expectedDocumentId } = {}) {

        const startedAt = new Date().toISOString();
        let failedLayerId = null;

        try {
            const context = await this.preflight(plan, expectedDocumentId);

            if (context.steps.length === 0) {
                return this.result({
                    status: TypographyExecutionStatus.SUCCESS,
                    plan,
                    expectedDocumentId,
                    completedLayerIds: [],
                    startedAt
                });
            }

            const completedLayerIds = await this.executeTransaction(context, layerId => {
                failedLayerId = layerId;
            });

            return this.result({
                status: TypographyExecutionStatus.SUCCESS,
                plan,
                expectedDocumentId,
                completedLayerIds,
                startedAt
            });
        } catch (error) {
            failedLayerId ??= error?.layerId ?? null;
            const reasonCode = this.reason(error);
            Logger.warn(
                `[AlbumAI:typography] EXECUTION_FAILED doc=${expectedDocumentId ?? "none"} ` +
                `layer=${failedLayerId ?? "none"} reason=${reasonCode}`
            );
            return this.result({
                status: TypographyExecutionStatus.FAILED,
                plan,
                expectedDocumentId,
                failedLayerId,
                reasonCode,
                startedAt
            });
        }

    }

    async preflight(plan, expectedDocumentId) {

        if (!plan || plan.state !== "READY" || !Array.isArray(plan.steps)) {
            throw this.failure(TypographyExecutionReason.PLAN_NOT_READY);
        }

        if (expectedDocumentId == null) {
            throw this.failure(TypographyExecutionReason.DOCUMENT_NOT_FOUND);
        }

        const document = this.documentManager.byId(expectedDocumentId);

        if (!document) {
            throw this.failure(TypographyExecutionReason.DOCUMENT_NOT_FOUND);
        }

        if (this.documentManager.activeId !== document.id) {
            await this.documentManager.activate(document);
        }

        if (this.documentManager.activeId !== expectedDocumentId) {
            throw this.failure(TypographyExecutionReason.DOCUMENT_NOT_FOUND);
        }

        this.layerManager.scan(document);
        const steps = [];
        const dimensions = this.dimensions(document);

        if (plan.steps.some(step => step.placement || step.textBox) && !dimensions) {
            throw this.failure(TypographyExecutionReason.PLACEMENT_UNAVAILABLE);
        }

        for (const step of plan.steps) {
            if (step.create === true) {
                if (!/^albumai-text-[a-z0-9-]+$/.test(step.layerId) || typeof document.createTextLayer !== "function")
                    throw this.failure(TypographyExecutionReason.PHOTOSHOP_REJECTED, step.layerId);
                if (step.preset?.fontFamily && !await this.fontCatalog.hasExact(step.preset.fontFamily))
                    throw this.failure(TypographyExecutionReason.FONT_UNAVAILABLE, step.layerId);
                steps.push({...step}); continue;
            }
            const layer = this.layerManager.byId(step.layerId);

            if (!layer) {
                throw this.failure(TypographyExecutionReason.TARGET_NOT_FOUND, step.layerId);
            }
            if (layer.kind !== "textLayer") {
                throw this.failure(TypographyExecutionReason.TARGET_NOT_TEXT_LAYER, step.layerId);
            }
            if (!layer.photoshopLayer?.textItem) {
                throw this.failure(TypographyExecutionReason.TARGET_NOT_TEXT_LAYER, step.layerId);
            }
            if (layer.visible === false || layer.locked === true) {
                throw this.failure(TypographyExecutionReason.TARGET_NOT_EDITABLE, step.layerId);
            }
            if (step.preset?.fontFamily &&
                !await this.fontCatalog.hasExact(step.preset.fontFamily)) {
                throw this.failure(TypographyExecutionReason.FONT_UNAVAILABLE, step.layerId);
            }
            if (step.placement) {
                const bounds = this.bounds(layer.photoshopLayer?.bounds ?? layer.bounds);
                if (typeof layer.photoshopLayer?.translate !== "function" ||
                    !bounds ||
                    !this.placementTarget(bounds, dimensions, step.placement)) {
                    throw this.failure(
                        TypographyExecutionReason.PLACEMENT_UNAVAILABLE,
                        step.layerId
                    );
                }
            }

            steps.push({ ...step, layer });
        }

        return { document, expectedDocumentId, plan, steps, dimensions };

    }

    async executeTransaction(context, stepStarted) {

        return this.executeModal.run(async executionContext => {
            const hostControl = executionContext?.hostControl;

            if (typeof hostControl?.suspendHistory !== "function" ||
                typeof hostControl?.resumeHistory !== "function") {
                throw this.failure(TypographyExecutionReason.HISTORY_UNAVAILABLE);
            }

            const suspensionId = await hostControl.suspendHistory({
                documentID: context.expectedDocumentId,
                name: "Apply Album Typography"
            });
            const completedLayerIds = [];

            try {
                for (const step of context.steps) {
                    stepStarted(step.layerId);
                    try {
                        await this.applyTextStep(
                            step,
                            context.dimensions,
                            context.document
                        );
                    } catch (error) {
                        Logger.warn(
                            `[AlbumAI:typography] STEP_REJECTED doc=${context.expectedDocumentId} ` +
                            `layer=${step.layerId} error=${this.describeError(error)}`
                        );
                        throw error;
                    }
                    completedLayerIds.push(step.layerId);
                }

                await hostControl.resumeHistory(suspensionId, true);
                return completedLayerIds;
            } catch (error) {
                try {
                    await hostControl.resumeHistory(suspensionId, false);
                } catch (rollbackError) {
                    Logger.error(
                        `[AlbumAI:typography] ROLLBACK_FAILED doc=${context.expectedDocumentId} ` +
                        `error=${this.describeError(rollbackError)}`
                    );
                }
                throw error;
            }
        }, { commandName: "Apply Album Typography" });

    }

    async applyTextStep(step, dimensions, document) {

        if (step.create) {
            if (step.hidden) return;
            const name = `AlbumAI Text [${step.layerId}]`;
            // Each spread render starts from its source template; only reuse our exact managed identity.
            const existing = Array.from(document.layers || []).find(layer => layer.name === name && layer.textItem);
            const native = existing || await document.createTextLayer({name, contents:normalizePhotoshopText(step.text),
                ...(step.preset?.fontFamily ? {fontName:step.preset.fontFamily} : {}), fontSize:step.preset?.fontSize || 48});
            const top = Array.from(document.layers || [])[0];
            if (top && top.id !== native.id && native.move && this.photoshopConstants?.ElementPlacement?.PLACEBEFORE)
                await native.move(top, this.photoshopConstants.ElementPlacement.PLACEBEFORE);
            step = {...step, layer:{photoshopLayer:native}};
        }
        if (step.hidden) { step.layer.photoshopLayer.visible=false; return; }
        const textItem = step.layer.photoshopLayer.textItem;
        const preset = step.preset;

        const photoshopText = normalizePhotoshopText(step.text);
        // Font/size-only changes must not rewrite the text. Besides retaining
        // character runs, this avoids unnecessary native layout recalculation
        // for text layers with an existing Photoshop transform.
        if (normalizePhotoshopText(textItem.contents) !== photoshopText) textItem.contents = photoshopText;

        if (preset) {
            for (const key of ["fauxBold", "fauxItalic", "tracking", "horizontalScale", "verticalScale", "baselineShift", "ligatures"]) if (preset[key] != null) textItem.characterStyle[key]=preset[key];
            for (const key of [...paragraphNumbers,"hyphenation"]) if(preset[key]!=null)textItem.paragraphStyle[key]=preset[key];
            if (preset.leading != null) {
                textItem.characterStyle.useAutoLeading = preset.leading === 0;
                if (preset.leading > 0) textItem.characterStyle.leading=preset.leading;
            }
            if (preset.underline != null) {
                const underline=this.photoshopConstants?.Underline;
                if (!underline) throw this.failure(TypographyExecutionReason.PHOTOSHOP_REJECTED,step.layerId);
                textItem.characterStyle.underline=preset.underline ? underline.LEFTINVERTICAL : underline.NONE;
            }
            if (preset.fontFamily) {
                textItem.characterStyle.font = preset.fontFamily;
            }
            if (preset.fontSize != null) {
                this.setBaseFontSize(textItem, preset.fontSize, step.layerId);
            }
            if (preset.color) {
                const SolidColor = this.photoshopApp?.SolidColor;

                if (typeof SolidColor !== "function") {
                    throw this.failure(TypographyExecutionReason.PHOTOSHOP_REJECTED, step.layerId);
                }

                const color = new SolidColor();
                color.rgb.red = preset.color.red;
                color.rgb.green = preset.color.green;
                color.rgb.blue = preset.color.blue;
                textItem.characterStyle.color = color;
            }
            if (preset.alignment) {
                textItem.paragraphStyle.justification = this.justification(
                    preset.alignment,
                    step.layerId
                );
            }
        }

        if (normalizePhotoshopText(textItem.contents) !== photoshopText) {
            throw this.failure(
                TypographyExecutionReason.VERIFICATION_FAILED,
                step.layerId
            );
        }

        if (step.textBox) await this.applyTextBox(step, dimensions, document);

        if (step.placement && !step.textBox) {
            this.activatePlacementLayer(document, step);
            const bounds = this.bounds(step.layer.photoshopLayer.bounds ?? step.layer.bounds);
            const target = bounds && this.placementTarget(
                bounds,
                dimensions,
                step.placement
            );
            if (!target) {
                throw this.failure(
                    TypographyExecutionReason.PLACEMENT_UNAVAILABLE,
                    step.layerId
                );
            }
            const horizontal = this.pixelValue(target.left - bounds.left);
            const vertical = this.pixelValue(target.top - bounds.top);

            try {
                await step.layer.photoshopLayer.translate(horizontal, vertical);
            } catch (error) {
                Logger.warn(
                    `[AlbumAI:typography] TRANSLATE_REJECTED layer=${step.layerId} ` +
                    `dx=${horizontal._value} dy=${vertical._value} ` +
                    `error=${this.describeError(error)}`
                );
                throw error;
            }
        }

        // Photoshop may derive a fresh layer name when text contents change.
        // Preview capture uses this marker to match rendered glyphs to the
        // existing draft instead of synthesizing a second copy of the text.
        if (step.create) step.layer.photoshopLayer.name = `AlbumAI Text [${step.layerId}]`;

    }

    async applyTextBox(step, dimensions, document) {
        const native=step.layer.photoshopLayer,item=native.textItem;
        if(!item.isParagraphText)await item.convertToParagraphText();
        const target=[{_property:"textKey"},{_ref:"layer",_id:native.id},{_ref:"document",_id:document.id}];
        const get=async()=>{const [r]=await this.photoshopAction.batchPlay([{_obj:"get",_target:target}],{});if(!r?.textKey)throw this.failure(TypographyExecutionReason.VERIFICATION_FAILED,step.layerId);return r.textKey;};
        const dimensionsWithResolution={...dimensions,resolution:Number(document.resolution)||72};
        const before=await get(),shape=resizedNativeTextShape(before,step.textBox,dimensionsWithResolution);
        const [result]=await this.photoshopAction.batchPlay([{_obj:"set",_target:[{_ref:"layer",_id:native.id},{_ref:"document",_id:document.id}],
            to:{_obj:"textLayer",textShape:[shape,...before.textShape.slice(1)]}}],{});
        if(result?._obj==="error") {
            Logger.warn(`[AlbumAI:typography] FRAME_REJECTED layer=${step.layerId} code=${result.result} message=${result.message}`);
            throw this.failure(TypographyExecutionReason.PHOTOSHOP_REJECTED,step.layerId);
        }
        const after=await get(),actual=nativeTextBox(after,dimensionsWithResolution);
        if(!actual || Math.abs(actual.width-step.textBox.width*dimensions.width)>1 || Math.abs(actual.height-step.textBox.height*dimensions.height)>1)
            throw this.failure(TypographyExecutionReason.VERIFICATION_FAILED,step.layerId);
        if(step.placement && Number.isFinite(step.placement.x)) {
            // Anchor the paragraph frame, not the changing glyph-ink bounds.
            item.textClickPoint={x:step.placement.x*dimensions.width-actual.left*actual.factor*actual.sx,
                y:step.placement.y*dimensions.height-actual.top*actual.factor*actual.sy};
        }
    }

    setBaseFontSize(textItem, requestedSize, layerId) {

        // Captured/draft sizes are untransformed document pixels. Photoshop
        // can divide a size assignment by the existing text transform while
        // its getter still reports the base size. Verify the actual native
        // result instead of assuming that the setter and getter are symmetric.
        const target = this.number(requestedSize);
        const tolerance = Math.max(0.01, target * 0.0001);
        const matches = value => Number.isFinite(value) && value > 0 && Math.abs(value - target) <= tolerance;
        if (!Number.isFinite(target) || target <= 0) {
            throw this.failure(TypographyExecutionReason.VERIFICATION_FAILED, layerId);
        }
        if (matches(this.number(textItem.characterStyle.size))) return;

        textItem.characterStyle.size = target;
        const actual = this.number(textItem.characterStyle.size);
        if (matches(actual)) return;
        if (!Number.isFinite(actual) || actual <= 0) {
            throw this.failure(TypographyExecutionReason.VERIFICATION_FAILED, layerId);
        }

        // Compensate once using the measured host conversion, retaining the
        // original transform. Failure to converge rolls back the transaction.
        const corrected = target * (target / actual);
        if (!Number.isFinite(corrected) || corrected <= 0) {
            throw this.failure(TypographyExecutionReason.VERIFICATION_FAILED, layerId);
        }
        textItem.characterStyle.size = corrected;
        if (!matches(this.number(textItem.characterStyle.size))) {
            throw this.failure(TypographyExecutionReason.VERIFICATION_FAILED, layerId);
        }

    }

    dimensions(document) {

        const width = this.number(document?.width);
        const height = this.number(document?.height);

        return width > 0 && height > 0 ? { width, height } : null;

    }

    bounds(bounds) {

        const normalized = {
            left: this.number(bounds?.left),
            top: this.number(bounds?.top),
            right: this.number(bounds?.right),
            bottom: this.number(bounds?.bottom)
        };

        return Object.values(normalized).every(Number.isFinite) &&
            normalized.right > normalized.left &&
            normalized.bottom > normalized.top ? normalized : null;

    }

    number(value) {

        if (typeof value === "number") return value;
        if (typeof value?.value === "number") return value.value;
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : NaN;

    }

    pixelValue(value) {

        return {
            _unit: "pixelsUnit",
            _value: Math.round(value * 1000) / 1000
        };

    }

    activatePlacementLayer(document, step) {

        try {
            document.activeLayers = [step.layer.photoshopLayer];
            const activeLayers = Array.from(document.activeLayers || []);

            if (activeLayers.length !== 1 || activeLayers[0]?.id !== step.layer.photoshopLayer.id) {
                throw this.failure(
                    TypographyExecutionReason.TARGET_NOT_FOUND,
                    step.layerId
                );
            }
        } catch (error) {
            if (error?.typographyReasonCode) throw error;
            throw this.failure(
                TypographyExecutionReason.PHOTOSHOP_REJECTED,
                step.layerId
            );
        }

    }

    placementTarget(bounds, dimensions, placement) {
        if (placement && typeof placement === "object" &&
            Object.keys(placement).length === 2 &&
            Object.keys(placement).every(key => key === "x" || key === "y") &&
            [placement.x,placement.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1))
            return {left:placement.x*dimensions.width,top:placement.y*dimensions.height};
        const anchor = typeof placement === "string" ? placement : placement?.anchor;
        if (!PLACEMENT_ANCHORS.has(anchor)) return null;

        const margin = Math.max(24, Math.round(Math.min(
            dimensions.width,
            dimensions.height
        ) * 0.04));
        const width = bounds.right - bounds.left;
        const height = bounds.bottom - bounds.top;
        if (width > dimensions.width - (margin * 2) ||
            height > dimensions.height - (margin * 2)) {
            return null;
        }
        const horizontal = anchor.endsWith("_LEFT")
            ? margin
            : anchor.endsWith("_RIGHT")
                ? dimensions.width - margin - width
                : (dimensions.width - width) / 2;
        const vertical = anchor.startsWith("TOP_")
            ? margin
            : dimensions.height - margin - height;

        return { left: horizontal, top: vertical };

    }

    justification(alignment, layerId) {

        const values = this.photoshopConstants?.Justification;
        const mapping = {
            left: values?.LEFT,
            center: values?.CENTER,
            right: values?.RIGHT,
            justify: values?.FULLYJUSTIFIED,
            justifyLeft: values?.LEFTJUSTIFIED, justifyCenter: values?.CENTERJUSTIFIED, justifyRight: values?.RIGHTJUSTIFIED
        };
        const value = mapping[alignment];

        if (value == null) {
            throw this.failure(TypographyExecutionReason.PHOTOSHOP_REJECTED, layerId);
        }

        return value;

    }

    describeError(error) {

        if (error instanceof Error) {
            const details = [
                `${error.name || "Error"}:${error.message || "unknown"}`,
                error.number != null ? `number=${error.number}` : null,
                error.code != null ? `code=${error.code}` : null
            ].filter(Boolean);
            return details.join(" ");
        }
        if (typeof error === "string") return error;

        try {
            return JSON.stringify(error) || "unknown";
        } catch {
            return "unserializable";
        }

    }

    failure(reasonCode, layerId = null) {

        const error = new Error(reasonCode);
        error.typographyReasonCode = reasonCode;
        error.layerId = layerId;
        return error;

    }

    reason(error) {

        return Object.values(TypographyExecutionReason).includes(
            error?.typographyReasonCode
        ) ? error.typographyReasonCode : TypographyExecutionReason.PHOTOSHOP_REJECTED;

    }

    result({
        status,
        plan,
        expectedDocumentId,
        completedLayerIds = [],
        failedLayerId = null,
        reasonCode = null,
        startedAt
    }) {

        return deepFreeze({
            status,
            templateId: plan?.templateId ?? null,
            documentId: expectedDocumentId ?? null,
            completedLayerIds,
            failedLayerId,
            reasonCode,
            startedAt,
            finishedAt: new Date().toISOString()
        });

    }

}

function deepFreeze(value) {

    if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
    Object.values(value).forEach(item => deepFreeze(item));
    return Object.freeze(value);

}
