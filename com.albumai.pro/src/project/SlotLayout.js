// Spread-local geometry; an absent override inherits the source PSD slot.
export function normalizeSlotLayout(value) {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > 500) throw new Error("Invalid slot layout");
    const seen = new Set();
    return value.map(item => {
        const id = String(item?.id ?? "");
        if (!/^[A-Za-z0-9_-]{1,120}$/.test(id) || seen.has(id)) throw new Error("Invalid slot identity");
        seen.add(id);
        if(item.kind==='layer'){
            const result={id,kind:'layer'};
            for(const flag of ['hidden','locked','deleted'])if(item[flag]!=null){if(typeof item[flag]!=='boolean')throw new Error('Invalid layer state');result[flag]=item[flag];}
            if(item.order!=null){if(!Number.isInteger(item.order)||item.order<0||item.order>499)throw new Error('Invalid layer order');result.order=item.order;}
            return Object.freeze(result);
        }
        if (item.deleted === true && !item.added) return Object.freeze({id, deleted:true});
        const {x,y,width,height} = item;
        if (![x,y,width,height].every(Number.isFinite) || x < 0 || y < 0 || width < .005 || height < .005 || x+width > 1.000001 || y+height > 1.000001) throw new Error("Invalid slot bounds");
        const shape=item.shape || 'rectangle';
        if(!['rectangle','ellipse','freehand'].includes(shape))throw new Error('Invalid slot shape');
        let points;
        if(shape==='freehand'){
            if(!Array.isArray(item.points)||item.points.length<3||item.points.length>256)throw new Error('Invalid slot path');
            points=Object.freeze(item.points.map(p=>{if(![p?.x,p?.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1))throw new Error('Invalid slot path');return Object.freeze({x:p.x,y:p.y});}));
        }
        for(const flag of ['hidden','locked','orientationEdited'])if(item[flag]!=null&&typeof item[flag]!=='boolean')throw new Error('Invalid slot layer state');
        if(item.order!=null&&(!Number.isInteger(item.order)||item.order<0||item.order>499))throw new Error('Invalid slot layer order');
        return Object.freeze({id,x,y,width,height,...(item.hidden!=null?{hidden:item.hidden}:{}),...(item.locked!=null?{locked:item.locked}:{}),...(item.order!=null?{order:item.order}:{}),...(item.added ? {added:true} : {}),...(item.orientationEdited ? {orientationEdited:true} : {}),...(shape!=='rectangle'?{shape}:{}),...(points?{points}:{})});
    });
}
export function layoutRegions(regions = [], layout = []) {
    const changes = new Map(layout.filter(item=>item.kind!=='layer').map(item => [String(item.id), item]));
    const known = new Set(regions.map(item => String(item.id)));
    return regions.filter(item => !changes.get(String(item.id))?.deleted).map(item => ({...item,...changes.get(String(item.id))}))
        .concat(layout.filter(item => item.added && !item.deleted && !known.has(String(item.id))))
        .map((r,index)=>({...r,_baseOrder:index})).sort((a,b)=>(a.order??a._baseOrder)-(b.order??b._baseOrder));
}
// Older Auto Arrange plans centered a photo-shaped frame inside a PSD slot.
export function isPhotoFittedSlotFrame(frame, slot, photoAspect, canvasAspect) {
    if (!frame || !slot || frame.added || frame.deleted || frame.orientationEdited || frame.shape || frame.points ||
        !(photoAspect > 0 && canvasAspect > 0)) return false;
    const slotAspect = slot.width * canvasAspect / slot.height;
    if (!((photoAspect < 0.9 && slotAspect >= 1) || (photoAspect > 1.1 && slotAspect <= 1))) return false;
    const width = Math.min(slot.width, slot.height * photoAspect / canvasAspect);
    const height = Math.min(slot.height, slot.width * canvasAspect / photoAspect);
    const tolerance = 0.0005;
    return Math.abs(frame.width - width) < tolerance && Math.abs(frame.height - height) < tolerance &&
        Math.abs(frame.x - slot.x - (slot.width - width) / 2) < tolerance &&
        Math.abs(frame.y - slot.y - (slot.height - height) / 2) < tolerance;
}

export function orientSlotFrame(frame, area, canvasAspect, orientation) {
    if (!frame || !area || !(canvasAspect > 0)) return null;
    const current = frame.width * canvasAspect / frame.height;
    const ratio = {portrait: 2 / 3, landscape: 3 / 2, square: 1, rotate: 1 / current}[orientation];
    if (!(ratio > 0)) return null;
    const width = Math.min(area.width, area.height * ratio / canvasAspect);
    const height = Math.min(area.height, area.width * canvasAspect / ratio);
    if (width < .005 || height < .005) return null;
    return {...frame, x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2,
        width, height, orientationEdited: true};
}

export function changeSlotFrame(frame, handle, dx, dy) {
    let {x,y,width,height}=frame;
    if (handle === "move") return {...frame,x:Math.max(0,Math.min(1-width,x+dx)),y:Math.max(0,Math.min(1-height,y+dy))};
    let r=x+width,b=y+height;
    if(handle.includes("w"))x=Math.max(0,Math.min(r-.01,x+dx));
    if(handle.includes("e"))r=Math.min(1,Math.max(x+.01,r+dx));
    if(handle.includes("n"))y=Math.max(0,Math.min(b-.01,y+dy));
    if(handle.includes("s"))b=Math.min(1,Math.max(y+.01,b+dy));
    return {...frame,x,y,width:r-x,height:b-y};
}
export function setSlotFrame(layout, frame) {
    const {id,x,y,width,height,added,shape,points,hidden,locked,order,orientationEdited}=frame;
    return normalizeSlotLayout([...layout.filter(item => String(item.id)!==String(id)),{id,x,y,width,height,...(hidden!=null?{hidden}:{}),...(locked!=null?{locked}:{}),...(order!=null?{order}:{}),...(added?{added:true}:{}),...(orientationEdited?{orientationEdited:true}:{}),...(shape?{shape}:{}),...(points?{points}:{})}]);
}

export function restorePsdSlotFrames(layout, regions) {
    const originals = new Map(regions.map(region => [String(region.id), region]));
    let changed = false;
    const restored = layout.flatMap(item => {
        const frame = originals.get(String(item.id));
        if (!frame || frame.supported === false || item.kind === "layer" || item.added ||
            item.deleted || item.locked || item.shape || item.orientationEdited ||
            !["x", "y", "width", "height"].some(key => Math.abs(item[key] - frame[key]) > 1e-7)) return [item];
        changed = true;
        if (item.hidden == null && item.locked == null && item.order == null) return [];
        const {x, y, width, height} = frame;
        return [{...item, x, y, width, height}];
    });
    return changed ? restored : layout;
}

export function slotGroupBounds(frames){
    if(!frames.length)return null;
    const x=Math.min(...frames.map(f=>f.x)),y=Math.min(...frames.map(f=>f.y));
    return {x,y,width:Math.max(...frames.map(f=>f.x+f.width))-x,height:Math.max(...frames.map(f=>f.y+f.height))-y};
}
export function transformSlotGroup(frames,before,after){
    return frames.map(f=>({...f,x:after.x+(f.x-before.x)*after.width/before.width,y:after.y+(f.y-before.y)*after.height/before.height,
        width:f.width*after.width/before.width,height:f.height*after.height/before.height}));
}
export function pointInSlot(region,x,y){
    const u=(x-region.x)/region.width,v=(y-region.y)/region.height;
    if(u<0||u>1||v<0||v>1)return false;
    if(region.shape==='ellipse')return (u-.5)**2+(v-.5)**2<=.25;
    if(region.shape!=='freehand')return true;
    let inside=false;const p=region.points||[];
    for(let i=0,j=p.length-1;i<p.length;j=i++)if((p[i].y>v)!==(p[j].y>v)&&u<(p[j].x-p[i].x)*(v-p[i].y)/(p[j].y-p[i].y)+p[i].x)inside=!inside;
    return inside;
}
export function snapSlotFrame(frame,handle,regions,guides,settings,tolerance){
    if(!settings.snap)return {frame,lines:[]};
    const targets={x:[],y:[]},lines=[];
    if(settings.page){targets.x.push(0,.5,1);targets.y.push(0,.5,1);}
    if(settings.guides)for(const g of guides)targets[g.axis].push(g.position);
    for(const r of regions){
        if(settings.edges){targets.x.push(r.x,r.x+r.width);targets.y.push(r.y,r.y+r.height);}
        if(settings.centres){targets.x.push(r.x+r.width/2);targets.y.push(r.y+r.height/2);}
    }
    const out={...frame};
    for(const axis of ['x','y']){
        const size=axis==='x'?'width':'height',lo=axis==='x'?'w':'n',hi=axis==='x'?'e':'s';
        const offsets=handle==='move'?[0,frame[size]/2,frame[size]]:handle.includes(lo)?[0]:handle.includes(hi)?[frame[size]]:[];
        let best=null;
        for(const offset of offsets)for(const target of targets[axis]){const delta=target-frame[axis]-offset;if(Math.abs(delta)<=tolerance[axis]&&(!best||Math.abs(delta)<Math.abs(best.delta)))best={delta,target};}
        if(!best)continue;
        if(handle==='move')out[axis]+=best.delta;
        else if(handle.includes(lo)){out[axis]+=best.delta;out[size]-=best.delta;}
        else out[size]+=best.delta;
        if(out[axis]<0||out[axis]+out[size]>1||out[size]<(handle==='move'?frame[size]:.005)){out[axis]=frame[axis];out[size]=frame[size];}else lines.push({axis,position:best.target});
    }
    return {frame:out,lines};
}

// Canonical photo-slot identities after spread-local additions/removals. Native
// IDs for new slots exist only during Photoshop execution, never in the album.
export function effectivePhotoSlotIds(template, sheet) {
    const ids=new Set((template?.smartObjects || []).map(slot=>String(slot.layerId ?? slot.id)));
    for(const change of normalizeSlotLayout(sheet?.slotLayout)) {
        if(change.kind==='layer')continue;
        if(change.deleted)ids.delete(change.id);
        else if(change.added)ids.add(change.id);
    }
    return ids;
}
