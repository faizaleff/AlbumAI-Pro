// Text frames use normalized page dimensions; native textShape bounds use points
// unless Photoshop explicitly supplies pixels. Font size remains independent.
export function normalizeTextBox(box) {
    return box && Object.keys(box).length===2 && [box.width,box.height].every(n=>Number.isFinite(n)&&n>0&&n<=1)
        ? Object.freeze({width:box.width,height:box.height}) : null;
}
export function nativeTextBox(descriptor,dimensions) {
    const shape=descriptor?.textShape?.[0],b=shape?.bounds;
    if(!b)return null;
    const number=n=>typeof n==='number'?n:n?._value;
    const unit=b.right?._unit || 'pointsUnit';
    if(!['pointsUnit','pixelsUnit'].includes(unit))return null;
    const factor=unit==='pixelsUnit'?1:(dimensions.resolution||72)/72;
    const t=descriptor.transform||{xx:1,xy:0,yx:0,yy:1};
    const inner=shape.transform||{xx:1,xy:0,yx:0,yy:1};
    const sx=Math.hypot(t.xx,t.xy)*Math.hypot(inner.xx,inner.xy),sy=Math.hypot(t.yx,t.yy)*Math.hypot(inner.yx,inner.yy);
    const width=(number(b.right)-number(b.left))*factor*sx,height=(number(b.bottom)-number(b.top))*factor*sy;
    return width>0&&height>0?{width,height,sx,sy,factor,unit,left:number(b.left),top:number(b.top)}:null;
}
export function resizedNativeTextShape(descriptor,box,dimensions) {
    const metrics=nativeTextBox(descriptor,dimensions);
    if(!metrics || !normalizeTextBox(box))throw new Error('Text frame is unavailable.');
    const shape=JSON.parse(JSON.stringify(descriptor.textShape[0]));
    const value=(original,n)=>typeof original==='number'?n:{...original,_value:n};
    shape.bounds.right=value(shape.bounds.right,metrics.left+box.width*dimensions.width/(metrics.factor*metrics.sx));
    shape.bounds.bottom=value(shape.bounds.bottom,metrics.top+box.height*dimensions.height/(metrics.factor*metrics.sy));
    return shape;
}
export function sourceTextBox(layer,metadata) {
    if(layer.textBox)return layer.textBox;
    if(!layer.isParagraphText)return null;
    const b=layer.paragraphBounds;
    const boxed=b&&nativeTextBox({transform:layer.textTransform,textShape:[{transform:layer.paragraphTransform,bounds:Object.fromEntries(Object.entries(b).map(([k,v])=>[k,layer.paragraphBoundsUnit==='pixelsUnit'?{_unit:'pixelsUnit',_value:v}:v]))}]},metadata);
    return boxed?{width:boxed.width/metadata.width,height:boxed.height/metadata.height}:{width:layer.width,height:layer.height};
}
export function resizeTextFrame(drag,dx,dy) {
    const h=drag.handle,frame=drag.box;
    let left=drag.position.x*frame.width,top=drag.position.y*frame.height,right=left+drag.width,bottom=top+drag.height;
    if(h.includes('w'))left=Math.max(0,Math.min(right-16,left+dx));
    if(h.includes('e'))right=Math.min(frame.width,Math.max(left+16,right+dx));
    if(h.includes('n'))top=Math.max(0,Math.min(bottom-16,top+dy));
    if(h.includes('s'))bottom=Math.min(frame.height,Math.max(top+16,bottom+dy));
    const position={x:left/frame.width,y:top/frame.height},textBox={width:(right-left)/frame.width,height:(bottom-top)/frame.height};
    return {width:right-left,height:bottom-top,position,value:{...drag.value,placement:position,textBox}};
}
