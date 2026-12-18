import {photoReviewKey} from './PhotoReviewKeyboard';
import {useEffect,useRef} from 'react';

export function focusSheetKeys(panel){
    const input=panel?.querySelector?.('[data-sheet-keys]');
    (input||panel)?.focus?.();
    if(input)setTimeout(()=>{if(panel?.querySelector?.('[data-sheet-keys]')===input)input.focus();},30);
}
// UXP may deliver printable characters as input without a keydown event.
export function sheetInputTool(value){return {v:'select',r:'rectangle',e:'ellipse',f:'freehand',h:'hand',z:'zoom'}[String(value).toLowerCase()]||null;}
export const FIT_VIEW={zoom:1,x:0,y:0};
export function zoomSheetView(view,factor,point,centre){
    const zoom=Math.max(.25,Math.min(8,view.zoom*factor)),ratio=zoom/view.zoom;
    return {zoom,x:point.x-centre.x-(point.x-centre.x-view.x)*ratio,y:point.y-centre.y-(point.y-centre.y-view.y)*ratio};
}
export function rulerTicks(length,resolution,unit,screenLength){
    const ppi=Number(resolution)>0?Number(resolution):72;
    const perUnit=unit==='in'?ppi:unit==='cm'?ppi/2.54:1;
    const total=length/perUnit,target=total/Math.max(1,screenLength/65),power=10**Math.floor(Math.log10(target||1));
    const step=[1,2,5,10].map(v=>v*power).find(v=>v>=target)||power*10;
    const majorPixels=screenLength*step/total;
    const divisions=(unit==='in'?[16,8,4,2,1]:[10,5,2,1]).find(n=>majorPixels/n>=4)||1;
    const minor=step/divisions,ticks=[];
    for(let i=0;i<=Math.min(2400,Math.floor(total/minor+1e-8));i++){
        const value=i*minor,major=i%divisions===0;
        ticks.push({position:value/total,label:major?String(Number(value.toFixed(3))):'',level:major?'major':divisions%2===0&&i%divisions===divisions/2?'medium':'minor'});
    }
    return ticks;
}

const navigationOwners=new WeakMap();
export function beginSheetNavigation(panel,event){return navigationOwners.get(panel)?.down(event)===true;}
export function releaseSheetNavigation(panel){navigationOwners.get(panel)?.release();}
// View navigation is independent of sheet/photo geometry and never creates drafts.
export function bindSheetViewport(panel,page,getState,doc=panel.ownerDocument,host=window){
    let space=false,mod=false,alt=false,drag=null,shown=null,pointer=null,releaseTimer=null,releaseExpired=false;
    const cursorStyles=new Map();
    const restoreCursors=()=>{cursorStyles.forEach((value,node)=>{node.style.cursor=value;});cursorStyles.clear();};
    const editable=e=>!e.target?.closest?.('[data-sheet-keys]')&&e.target?.closest?.('input,textarea,select,[contenteditable]');
    const cursor=target=>{
        const s=getState(),held=space?(mod?'zoom':'hand'):null;
        if(held!==shown){shown=held;s.temporaryTool?.(held);}
        const tool=held||s.tool;
        const value=drag?(drag.zooming?(alt?'zoom-out':'zoom-in'):'grabbing'):tool==='zoom'?(alt?'zoom-out':'zoom-in'):tool==='hand'?'grab':'normal';
        panel.setAttribute('data-sheet-cursor',value);
        if(value==='normal')restoreCursors();
        else [panel,page,page.querySelector?.('.design-slot-surface'),target].filter(Boolean).forEach(node=>{if(!node.style)return;if(!cursorStyles.has(node))cursorStyles.set(node,node.style.cursor||'');node.style.cursor=value;});
    };
    const release=()=>{clearTimeout(releaseTimer);releaseTimer=null;releaseExpired=false;space=false;mod=false;alt=false;cursor();};
    // Some macOS UXP controls deliver keydown/repeats but no keyup. A bounded
    // hold prevents a lost release from permanently replacing the selected tool.
    // Never cancel an active pan if repeats stop during native mouse capture.
    const renewSpace=()=>{const delay=space?300:1200;clearTimeout(releaseTimer);releaseExpired=false;releaseTimer=setTimeout(()=>{releaseTimer=null;if(drag)releaseExpired=true;else release();},delay);};
    const centre=()=>{const b=page.getBoundingClientRect(),s=getState();return {x:b.left+b.width/2-s.view.x,y:b.top+b.height/2-s.view.y};};
    const zoom=(factor,p)=>{const s=getState();s.change(zoomSheetView(s.view,factor,p,centre()));};
    const stop=e=>{e.preventDefault();e.stopPropagation();e.stopImmediatePropagation?.();};
    const down=e=>{
        const s=getState();if(s.disabled||editable(e)||e.button>0)return;
        const ruler=e.target?.closest?.('[data-ruler]');
        if(ruler)return; // Ruler gestures distinguish along-axis zoom from guide creation.
        const zooming=(space&&(e.metaKey||e.ctrlKey||mod))||s.tool==='zoom'||(ruler&&(e.metaKey||e.ctrlKey));
        if(!space&&s.tool!=='hand'&&!zooming){focusSheetKeys(panel);return false;}
        stop(e);focusSheetKeys(panel);
        drag={x:e.clientX,y:e.clientY,view:{...s.view},centre:centre(),zooming,axis:ruler?.getAttribute('data-ruler'),alt:e.altKey,moved:false};cursor(e.target);return true;
    };
    const move=e=>{
        if(Number.isFinite(e.clientX)&&Number.isFinite(e.clientY))pointer={x:e.clientX,y:e.clientY};
        cursor(e.target);if(!drag)return;stop(e);const s=getState();if(s.disabled){drag=null;cursor();return;}
        const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.moved=drag.moved||Math.hypot(dx,dy)>3;
        if(drag.zooming)s.change(zoomSheetView(drag.view,Math.exp((drag.axis==='x'?-dy:dx)*.008),{x:drag.x,y:drag.y},drag.centre));
        else s.change({...drag.view,x:drag.view.x+dx,y:drag.view.y+dy});
    };
    const up=e=>{if(panel.contains?.(e.target))focusSheetKeys(panel);if(!drag){cursor();return;}stop(e);const d=drag;drag=null;if(d.zooming&&!d.moved)zoom(d.alt?.8:1.25,{x:e.clientX,y:e.clientY});if(releaseExpired)release();else cursor(e.target);};
    const wheel=e=>{const s=getState();if(s.disabled||editable(e)||e.target?.closest?.('[data-slot-action],[data-ruler]'))return;const delta=Number.isFinite(e.deltaY)?e.deltaY:-Number(e.wheelDeltaY||e.wheelDelta);if(!Number.isFinite(delta)||!delta)return;stop(e);zoom(Math.exp(-Math.max(-120,Math.min(120,delta))*.003),Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)?{x:e.clientX,y:e.clientY}:pointer||centre());};
    const seenKeys=new WeakSet();
    const key=e=>{
        if(seenKeys.has(e))return;seenKeys.add(e);
        const k=photoReviewKey(e);
        // Release can be routed to a different focused control after a mouse action.
        if(k===' '&&e.type==='keyup'){release();return;}
        if(editable(e))return;const s=getState();if(s.disabled)return;
        if(k===' '){renewSpace();space=true;stop(e);}
        else if(e.type==='keydown'&&!['Meta','Control','Alt','Shift'].includes(k))release();
        mod=!!(e.metaKey||e.ctrlKey);alt=!!e.altKey;
        if(k==='Meta'||k==='Control')mod=e.type==='keydown'||(k==='Meta'?!!e.ctrlKey:!!e.metaKey);
        if(k==='Alt')alt=e.type==='keydown';
        if(e.type==='keydown'&&(e.metaKey||e.ctrlKey)){
            if(k==='0'){stop(e);s.change({...FIT_VIEW});}
            else if(k==='+'||k==='='||k==='-'){stop(e);zoom(k==='-'?.8:1.25,centre());}
        }
        if(k==='Escape'||k==='Enter')focusSheetKeys(panel);
        if(k==='Escape'){space=false;mod=false;alt=false;}
        if(k==='Escape'&&drag){stop(e);s.change(drag.view);drag=null;}
        cursor();
    };
    // A capture listener also receives blur from the offscreen keyboard input.
    // Clicking/refocusing inside UXP must not release Space or cancel its drag.
    const blur=e=>{if(e?.target&&e.target!==host&&e.target!==doc)return;drag=null;release();};
    const bindings=[[panel,'mousedown',down],[panel,'click',()=>focusSheetKeys(panel)],[panel,'wheel',wheel],[panel,'mousewheel',wheel],[doc,'mousemove',move],[doc,'mouseup',up],[doc,'keydown',key],[doc,'keyup',key],[host,'keydown',key],[host,'keyup',key],[host,'blur',blur]];
    const input=panel.querySelector?.('[data-sheet-keys]');if(input)bindings.push([input,'keydown',key],[input,'keyup',key]);
    navigationOwners.set(panel,{down,release});bindings.forEach(([node,type,fn])=>node.addEventListener(type,fn,true));cursor();
    return()=>{clearTimeout(releaseTimer);restoreCursors();navigationOwners.delete(panel);bindings.forEach(([node,type,fn])=>node.removeEventListener(type,fn,true));panel.removeAttribute('data-sheet-cursor');getState().temporaryTool?.(null);};
}
export function useSheetViewport(root,enabled,view,change,tool,disabled,temporaryTool){
    const current=useRef(null);current.current={view,change,tool,disabled,temporaryTool};
    useEffect(()=>{
        const page=root.current,panel=page?.closest?.('.design-canvas-scroll');if(!enabled||!panel)return;
        return bindSheetViewport(panel,page,()=>current.current);
    },[enabled]);
    useEffect(()=>{const panel=root.current?.closest?.('.design-canvas-scroll');if(enabled&&panel){focusSheetKeys(panel);panel.setAttribute('data-sheet-cursor',tool==='hand'?'grab':tool==='zoom'?'zoom-in':'normal');}},[enabled,tool]);
}
