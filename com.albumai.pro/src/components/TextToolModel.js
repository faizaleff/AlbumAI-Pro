// Photoshop CharacterStyle.size and createTextLayer.fontSize are document pixels.
// Keep this compatibility helper until callers no longer use its old name.
export const textPointScale = () => 1;
export function scopedTextChange(scope, activeScope, change) {
    return value => activeScope.current === scope ? change(value) : false;
}
// Draft geometry is in document pixels; placement is normalized to the spread.
export function textMetadata(preview) {
    return preview?.textPreview || {width:preview?.width || 1400,
        height:preview?.height || 1400/(preview?.aspect || 1), resolution:preview?.resolution || 72, layers:[]};
}
export function newTextAssignment(position, preset = {}, text = "Type here") {
    return {layerId:`albumai-text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`,
        create:true,role:"CAPTION",text,preset:{fontSize:48,color:{red:0,green:0,blue:0},alignment:"left",...preset},
        placement:{x:Math.max(0,Math.min(.95,position.x)),y:Math.max(0,Math.min(.95,position.y))}};
}
export function previewTextLayers(preview, assignments = []) {
    const metadata=textMetadata(preview), values=new Map(assignments.map(a=>[String(a.layerId),a]));
    const layers=(metadata.layers || []).filter(layer=>!values.get(String(layer.layerId))?.hidden &&
        (!String(layer.layerId).startsWith("albumai-text-") || values.has(String(layer.layerId))));
    for (const value of assignments) {
        if (!value.create || value.hidden || layers.some(layer=>String(layer.layerId)===String(value.layerId))) continue;
        const size=(value.preset?.fontSize || 48)*textPointScale(metadata);
        layers.push({layerId:value.layerId,layerName:"Text",textContent:value.text,...value.preset,
            x:value.placement?.x || 0,y:value.placement?.y || 0,
            width:Math.min(.85,Math.max(.08,value.text.split(/[\r\n]/).reduce((n,line)=>Math.max(n,line.length),0)*size*.62/metadata.width)),
            height:Math.max(.025,value.text.split(/\r\n?|\n/).length*size*1.3/metadata.height)});
    }
    return layers.map(layer=>{
        const value=values.get(String(layer.layerId));if(!value || value.create)return layer;
        const ratio=(value.preset?.fontSize||layer.fontSize)/(layer.fontSize||12);
        const lines=t=>String(t||"").split(/\r\n?|\n/),old=lines(layer.textContent),next=lines(value.text);
        const widthRatio=Math.max(1,...next.map(l=>l.length))/Math.max(1,...old.map(l=>l.length));
        return {...layer,width:layer.width*ratio*widthRatio,height:layer.height*ratio*next.length/old.length};
    });
}
export function copyTextValue(layer, value) {
    return {text:value.text,preset:{fontFamily:layer.fontFamily,fontSize:layer.fontSize,color:layer.color,
        alignment:["left","center","right"].includes(layer.alignment)?layer.alignment:"left",...layer.previewStyle,...(value.preset||{})}};
}

// Resize changes type size, not a CSS-only stretch. The opposite edge stays fixed.
export function resizeTextBox(drag,dx,dy) {
    const h=drag.handle,horizontal=/[ew]/.test(h),vertical=/[ns]/.test(h);
    const rx=1+dx*(h.includes("w")?-1:1)/Math.max(1,drag.width);
    const ry=1+dy*(h.includes("n")?-1:1)/Math.max(1,drag.height);
    const factor=horizontal&&vertical?(Math.abs(rx-1)>Math.abs(ry-1)?rx:ry):horizontal?rx:ry;
    const size=Math.max(.1,Math.min(1000,drag.fontSize*factor)),ratio=size/drag.fontSize;
    const width=drag.width*ratio,height=drag.height*ratio;
    const position={x:Math.max(0,Math.min(1,drag.position.x+(h.includes("w")?(drag.width-width)/drag.box.width:0))),
        y:Math.max(0,Math.min(1,drag.position.y+(h.includes("n")?(drag.height-height)/drag.box.height:0)))};
    return {width,height,position,value:{...drag.value,placement:position,preset:{...drag.value.preset,fontSize:size}}};
}
