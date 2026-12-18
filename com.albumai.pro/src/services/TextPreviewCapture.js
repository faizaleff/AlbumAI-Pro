import {nativeTextBox} from "../typography/TextBoxGeometry";
import {textStyleNumbers,textStyleFlags,paragraphNumbers} from "../typography/TextStyleFields";
import TemplateLayerTreeReader from "./TemplateLayerTreeReader";
import {samplePreviewPixel} from "./SlotShapePreview";
import {rgbaPng, previewBase64} from "../utils/PreviewPixels";

function readBoolean(read) {
    try { const value=read(); return typeof value === "boolean" ? value : undefined; }
    catch (_) { return undefined; }
}
function textTransform(value) {
    if (!value || ![value.xx,value.xy,value.yx,value.yy].every(Number.isFinite)) return null;
    return {xx:value.xx,xy:value.xy,yx:value.yx,yy:value.yy,
        tx:Number.isFinite(value.tx)?value.tx:0,ty:Number.isFinite(value.ty)?value.ty:0};
}
function textShapeBounds(value) {
    if (!value) return null;
    const bounds={},units=new Set();
    for (const key of ["left","top","right","bottom"]) {
        const source=value[key],number=typeof source === "number" ? source : source?._value ?? source?.value;
        if (!Number.isFinite(number)) return null;
        bounds[key]=number;units.add(typeof source === "number" ? "unitless" : source._unit || source.units || "unitless");
    }
    if (units.size!==1 || bounds.right<=bounds.left || bounds.bottom<=bounds.top) return null;
    return {paragraphBounds:bounds,paragraphBoundsUnit:[...units][0]};
}

// Preserve host layout separately from the tight sprite bounds. Text that has
// been transformed in Photoshop can have a very different effective size from
// CharacterStyle.size, and paragraph bounds describe wrapping, not glyph ink.
export function textLayoutMetadata(textItem, descriptor) {
    const shape=descriptor?.textShape?.[0],kind=shape?.char?._value || shape?.char;
    const paragraph=textShapeBounds(shape?.bounds),result={};
    const isParagraph=readBoolean(()=>textItem?.isParagraphText),isPoint=readBoolean(()=>textItem?.isPointText);
    if (isParagraph!=null) result.isParagraphText=isParagraph;
    else if (kind==="box" || kind==="paint" || kind==="point" || paragraph) result.isParagraphText=kind==="box" || !!paragraph;
    if (isPoint!=null) result.isPointText=isPoint;
    else if (result.isParagraphText!=null) result.isPointText=!result.isParagraphText;
    const transform=textTransform(descriptor?.transform),shapeTransform=textTransform(shape?.transform);
    if (transform) result.textTransform=transform;
    if (paragraph) Object.assign(result,paragraph);
    if (shapeTransform) result.paragraphTransform=shapeTransform;
    return result;
}

// Only a topmost, ungrouped text stack can be separated without changing PSD
// compositing order. Other text remains available through the classic editor.
export function previewTextCandidates(doc, descriptors) {
    const result = [];
    for (const layer of doc.layers || []) {
        if (!layer.visible) continue;
        const item = descriptors.find(item => item.layerId === layer.id);
        if (!item) break;
        const b = item.bounds;
        if (result.length >= 24 || (layer.blendMode && layer.blendMode !== "normal") ||
            (Number.isFinite(layer.opacity) && layer.opacity !== 100) ||
            item.locked || !item.textContent?.trim() || !b ||
            ![b.left,b.top,b.right,b.bottom].every(Number.isFinite) ||
            b.right <= b.left || b.bottom <= b.top) break;
        result.push({layer, item});
    }
    return result;
}

export async function captureTextPreview(api, doc, captureCovers, cancelled = () => false, actions = null) {
    const tree = new TemplateLayerTreeReader(); tree.read(doc);
    const candidates = previewTextCandidates(doc, tree.textLayers());
    if (!candidates.length) return null;
    const width = Number(doc.width), height = Number(doc.height), layers = [];
    const check = () => { if (cancelled()) throw new Error("Preview interrupted"); };
    // Capture the original glyphs, including styling, before hiding text.
    for (const {layer, item} of candidates) {
        let pixels;
        try {
            check();
            let descriptor;
            if (actions?.batchPlay) {
                try {
                    const [response]=await actions.batchPlay([{_obj:"get",_target:[
                        {_property:"textKey"},{_ref:"layer",_id:layer.id},{_ref:"document",_id:doc.id}]}],{});
                    descriptor=response?.textKey;
                } catch (_) { /* Older hosts still retain the original glyph sprite. */ }
            }
            check();
            const layout=textLayoutMetadata(layer.textItem,descriptor);
            const frame=layout.isParagraphText&&nativeTextBox(descriptor,{width,height,resolution:Number(doc.resolution)||72});
            if(frame) {
                const point=layer.textItem.textClickPoint;
                if(point && Number.isFinite(point.x) && Number.isFinite(point.y))layout.paragraphFrame={x:(point.x+frame.left*frame.factor*frame.sx)/width,y:(point.y+frame.top*frame.factor*frame.sy)/height};
                layout.textBox={width:frame.width/width,height:frame.height/height};
            }
            const b = item.bounds, w = Math.max(1, Math.min(1000, Math.ceil((b.right-b.left)*1400/width)));
            const h = Math.max(1, Math.round(w*(b.bottom-b.top)/(b.right-b.left)));
            pixels = await api.getPixels({documentID: doc.id, layerID: layer.id, sourceBounds: b,
                targetSize:{width:w},colorSpace:"RGB",colorProfile:"sRGB IEC61966-2.1",componentSize:8,applyAlpha:false});
            if (pixels.imageData.components !== 4) throw new Error("Text preview requires transparent glyph pixels.");
            const bytes = await pixels.imageData.getData({chunky:true}), rgba = new Uint8Array(w*h*4);
            for (let y=0;y<h;y++) for(let x=0;x<w;x++) {
                const dx=b.left+(x+.5)*(b.right-b.left)/w, dy=b.top+(y+.5)*(b.bottom-b.top)/h;
                for(let c=0;c<3;c++) rgba[(y*w+x)*4+c]=samplePreviewPixel(pixels,bytes,dx,dy,0,c);
                rgba[(y*w+x)*4+3]=pixels.imageData.components===4 ? samplePreviewPixel(pixels,bytes,dx,dy,0,3) : 255;
            }
            const managed = /^AlbumAI Text \[(albumai-text-[a-z0-9-]+)\]$/.exec(layer.name || "");
            const previewStyle={};
            for(const key of [...Object.keys(textStyleNumbers),...textStyleFlags]) {
                if(key==="underline")continue;
                try {
                    const style=paragraphNumbers.includes(key)||key==="hyphenation"?layer.textItem.paragraphStyle:layer.textItem.characterStyle;
                    const value=style[key];
                    if(typeof value==="boolean"||Number.isFinite(value))previewStyle[key]=value;
                } catch (_) { /* Missing host style is kept as Original. */ }
            }
            layers.push({...item, ...layout, previewStyle, ...(managed ? {layerId:managed[1]} : {}), x:b.left/width,y:b.top/height,width:(b.right-b.left)/width,height:(b.bottom-b.top)/height,
                spriteSrc:"data:image/png;base64,"+previewBase64(await rgbaPng(rgba,w,h,check,true))});
        } finally { pixels?.imageData?.dispose(); }
    }
    const hidden = []; let background;
    try {
        for(const {layer} of candidates) { const visible=layer.visible; layer.visible=false; hidden.push({layer,visible}); }
        check();
        background = await api.getPixels({documentID:doc.id,sourceBounds:{left:0,top:0,right:width,bottom:height},
            targetSize:{width:1400},colorSpace:"RGB",colorProfile:"sRGB IEC61966-2.1",componentSize:8,applyAlpha:true});
        const src="data:image/jpeg;base64,"+await api.encodeImageData({imageData:background.imageData,base64:true});
        const covers=await captureCovers();
        return {src,width,height,resolution:Number(doc.resolution)||72,layers:layers.reverse(),covers};
    } finally {
        background?.imageData?.dispose();
        let restoreError;
        for(const {layer,visible} of hidden.reverse()) {
            try { layer.visible=visible; } catch (error) { restoreError=error; }
        }
        if (restoreError) {
            const error=new Error("Could not restore text layer visibility after preview capture.");
            error.code="TEXT_PREVIEW_RESTORE_FAILED";error.cause=restoreError;throw error;
        }
    }
}
