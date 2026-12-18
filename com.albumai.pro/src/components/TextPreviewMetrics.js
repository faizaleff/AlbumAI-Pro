// Font sizes stored by Photoshop are document pixels. Resolution is only used
// when an explicitly point-valued paragraph box must be converted to pixels.
export function textStyleDiffers(layer, preset) {
    return Object.entries(preset || {}).some(([key, value]) => {
        if (value == null) return false;
        const captured = layer.previewStyle?.[key] ?? layer[key];
        // Photoshop quantizes style values on capture. A completed render must
        // show its exact glyph sprite, not a draft overlay caused by float noise.
        if (Number.isFinite(value) && Number.isFinite(captured)) return Math.abs(value - captured) > Math.max(.01, Math.abs(value) * .0001);
        return JSON.stringify(value) !== JSON.stringify(captured);
    });
}
export function capturedTextScale(layer, measuredBaseWidth, documentWidth, previewScale) {
    const t=layer.textTransform;
    if(t && [t.xx,t.xy,t.yx,t.yy].every(Number.isFinite)) {
        return {x:Math.max(.01,Math.hypot(t.xx,t.xy)),y:Math.max(.01,Math.hypot(t.yx,t.yy))};
    }
    // Existing cached point-text sprites predate transform capture. Calibrate
    // once against their original string/face, never against the current draft.
    if(layer.spriteSrc && !layer.isParagraphText && measuredBaseWidth>0) {
        const ratio=layer.width*documentWidth*previewScale/measuredBaseWidth;
        if(Number.isFinite(ratio)&&ratio>.05&&ratio<30)return {x:ratio,y:ratio};
    }
    return {x:1,y:1};
}
export function paragraphPreviewWidth(layer,metadata,scale,transformX=1) {
    if(!layer.isParagraphText)return undefined;
    const b=layer.paragraphBounds,unit=layer.paragraphBoundsUnit;
    if(b && (unit==='pixelsUnit'||unit==='pointsUnit')) {
        const px=(b.right-b.left)*(unit==='pointsUnit'?(metadata.resolution||72)/72:1);
        if(px>0)return px*scale*transformX;
    }
    return Math.max(1,layer.width*metadata.width*scale);
}
