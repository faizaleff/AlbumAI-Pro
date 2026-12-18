import {routeInlineTextPointer,focusPreparedTextInput} from "./InlineTypeEditor";
import {textDraftPosition,textDraftValue} from "./PreviewTextEditor";
import {readTextGeometry} from "./TextPreviewGeometry";

// UXP may hit the composite image rather than a transparent overlay. Resolve
// text against the captured spread coordinates before the photo gestures run.
export function textAtPoint(layers, assignments, box, x, y, previewRoot) {
    if(!(box.width>0&&box.height>0))return null;
    const px=(x-box.left)/box.width,py=(y-box.top)/box.height;
    return [...layers].reverse().find(layer=>{
        const measured=readTextGeometry(previewRoot,layer.layerId,box);
        const p=measured||textDraftPosition(layer,textDraftValue(layer,assignments));
        return px>=p.x&&px<=p.x+(measured?.width??layer.width)&&py>=p.y&&py<=p.y+(measured?.height??layer.height);
    })||null;
}
const registeredPreviews = new WeakMap();
export function ownsPreviewTextGesture(root, event) {
    const state=root && registeredPreviews.get(root)?.();
    if(event.target?.closest?.("[data-text-controls],[data-text-resize]"))return true;
    if(!state || state.disabled)return false;
    const box=root.getBoundingClientRect(),x=event.clientX,y=event.clientY;
    if(x<box.left||x>box.left+box.width||y<box.top||y>box.top+box.height)return false;
    return !!(state.textTool || textAtPoint(state.layers,state.assignments,box,x,y,root));
}
export function bindPreviewTextInteractions(root, getState) {
    registeredPreviews.set(root,getState);
    const doc=root.ownerDocument;let gesture=null,suppress=false;
    const clear=(keepFocus=false)=>{if(keepFocus!==true)gesture?.releaseFocus?.();gesture=null;getState()?.live(null);};
    const down=e=>{
        // A new press is a new action, even if UXP omitted the prior drag click.
        suppress=false;
        if(routeInlineTextPointer(e))return;
        const s=getState();
        if(!s||s.disabled||gesture||(e.button!=null&&e.button!==0)||e.target?.closest?.("input,textarea,select,[data-text-controls],[data-text-resize]"))return;
        if(e.target?.closest?.("[data-inline-type]")&&!e.metaKey&&!e.ctrlKey)return;
        const box=root.getBoundingClientRect();
        const layer=textAtPoint(s.layers,s.assignments,box,e.clientX,e.clientY,root);
        if(!layer&&!s.textTool)return;
        e.stopPropagation();e.preventDefault();
        const value=layer&&textDraftValue(layer,s.assignments);
        const measured=layer&&readTextGeometry(root,layer.layerId,box);
        const releaseFocus=layer&&!e.metaKey&&!e.ctrlKey?focusPreparedTextInput(root,layer.layerId):null;
        gesture={scope:s.scope,layer,value,box,width:measured?.width??layer?.width,height:measured?.height??layer?.height,
            start:value&&textDraftPosition(layer,value),x:e.clientX,y:e.clientY,next:null,releaseFocus};
        if(layer)s.select(layer.layerId);
    };
    const move=e=>{
        if(!gesture)return;
        const s=getState();if(s.disabled||s.scope!==gesture.scope){clear();return;}
        const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
        if(Math.hypot(dx,dy)<3&&!gesture.next)return;
        e.preventDefault();e.stopPropagation();
        if(!gesture.layer){gesture.moved=true;return;}
        gesture.releaseFocus?.();gesture.releaseFocus=null;
        gesture.next={x:Math.max(0,Math.min(Math.max(0,1-gesture.width),gesture.start.x+dx/gesture.box.width)),
            y:Math.max(0,Math.min(Math.max(0,1-gesture.height),gesture.start.y+dy/gesture.box.height))};
        s.live({id:gesture.layer.layerId,...gesture.next});
    };
    const up=e=>{
        if(!gesture)return;const g=gesture,s=getState();clear(true);suppress=true;
        e?.stopPropagation?.();
        if(s.disabled||s.scope!==g.scope){g.releaseFocus?.();return;}
        if(g.next)s.change({...g.value,placement:g.next});
        else if(g.layer){e?.preventDefault?.();focusPreparedTextInput(root,g.layer.layerId);s.edit(g.layer.layerId,{clientX:g.x,clientY:g.y,selectAll:e?.detail>=2});}
        else if(!g.moved)s.add({x:(g.x-g.box.left)/g.box.width,y:(g.y-g.box.top)/g.box.height});
    };
    const click=e=>{if(e.target?.closest?.("[data-text-controls]")){suppress=false;return;}if(suppress){suppress=false;e.preventDefault();e.stopPropagation();}};
    const key=e=>{if(e.key==="Escape"&&gesture){clear();suppress=true;}};
    const context=e=>{
        if(e.target?.closest?.("textarea,input"))return;
        const s=getState();if(!s||s.disabled)return;
        const layer=textAtPoint(s.layers,s.assignments,root.getBoundingClientRect(),e.clientX,e.clientY,root);
        if(layer){e.preventDefault();e.stopPropagation();s.select(layer.layerId);s.context?.(layer.layerId);}
    };
    const bindings=[[root,"mousedown",down],[doc,"mousemove",move],[doc,"mouseup",up],[root,"click",click],[root,"contextmenu",context],[doc,"keydown",key]];
    bindings.forEach(([node,type,fn])=>node.addEventListener(type,fn,true));
    doc.defaultView?.addEventListener("blur",clear);
    return()=>{registeredPreviews.delete(root);clear();bindings.forEach(([node,type,fn])=>node.removeEventListener(type,fn,true));doc.defaultView?.removeEventListener("blur",clear);};
}
