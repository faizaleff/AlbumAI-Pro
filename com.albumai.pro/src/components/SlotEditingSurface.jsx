import SidebarButton from "./SidebarButton";
import {photoReviewKey,bindPhotoReviewKeys} from './PhotoReviewKeyboard';
import {rulerTicks,focusSheetKeys,zoomSheetView,FIT_VIEW,beginSheetNavigation} from './SheetViewport';
import React,{useEffect,useRef,useState} from 'react';
import {createPortal,unstable_batchedUpdates} from 'react-dom';
import {changeSlotFrame,slotGroupBounds,transformSlotGroup,snapSlotFrame,pointInSlot} from '../project/SlotLayout';

const clamp=n=>Math.max(0,Math.min(1,n));
export function drawnSlot(points,shape,aspect=1,square=false){
    if(points.length<2)return null;
    let first=points[0],last=points[points.length-1];
    if(shape!=='freehand'){
        if(square){const length=Math.min(Math.abs(last.x-first.x),Math.abs(last.y-first.y)/aspect);last={x:first.x+Math.sign(last.x-first.x)*length,y:first.y+Math.sign(last.y-first.y)*length*aspect};}
        points=[first,last];
    }
    const bounds=slotGroupBounds(points.map(p=>({...p,width:0,height:0})));
    if(bounds.width<.005||bounds.height<.005)return null;
    const result={...bounds,shape};
    if(shape==='freehand'){
        if(points.length<3)return null;
        const step=Math.max(1,Math.ceil(points.length/255));
        result.points=points.filter((p,i)=>i%step===0).map(p=>({x:clamp((p.x-bounds.x)/bounds.width),y:clamp((p.y-bounds.y)/bounds.height)}));
        if(result.points.length<3)return null;
        const origin=result.points[0];
        if(!result.points.some((p,i)=>i>1&&Math.abs((result.points[1].x-origin.x)*(p.y-origin.y)-(result.points[1].y-origin.y)*(p.x-origin.x))>1e-5))return null;
    }
    return result;
}
function readGuides(key){try{const value=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(value)?value.filter(g=>['x','y'].includes(g.axis)&&Number.isFinite(g.position)&&g.position>=0&&g.position<=1).slice(0,100):[];}catch(_){return [];}}

// One gesture owner for slot selection, group transforms, drawing and guides.
export default function SlotEditingSurface({regions,selectedIds,onSelection,onFrames,onLive,onCreate,onDone,onDelete,tool='select',settings,scope,width,height,resolution,onSettings,onTool,disabled,ready,view=FIT_VIEW,onView,onContext,navigationOnly=false}){
    const root=useRef(null),state=useRef(null),rulerDown=useRef(null),[rulerFrame,setRulerFrame]=useState(null),[gesture,setGesture]=useState(null),[lines,setLines]=useState([]),[rulerMenu,setRulerMenu]=useState(null);
    const key='albumai-slot-guides:'+scope;
    useEffect(()=>{
        if(!rulerMenu)return;
        const close=e=>{if(e.type==='keydown'?e.key==='Escape':!e.target?.closest?.('.design-ruler-menu'))setRulerMenu(null);};
        document.addEventListener('mousedown',close,true);document.addEventListener('keydown',close,true);
        return()=>{document.removeEventListener('mousedown',close,true);document.removeEventListener('keydown',close,true);};
    },[rulerMenu]);
    const context=e=>{
        e.preventDefault();e.stopPropagation();if(disabled||!rulerFrame)return;
        const b=rulerFrame.host.getBoundingClientRect();
        setRulerMenu({x:Math.max(0,Math.min(b.width-154,e.clientX-b.left)),y:Math.max(0,Math.min(b.height-138,e.clientY-b.top))});
    };
    const [guides,setGuides]=useState(()=>readGuides(key));
    const saveGuides=value=>{setGuides(value);try{localStorage.setItem(key,JSON.stringify(value));}catch(_){}};
    state.current={regions,selectedIds,onSelection,onFrames,onLive,onCreate,onDone,onDelete,tool,settings,guides,saveGuides,width,height,onSettings,onTool,disabled,ready,view,onView,navigationOnly};
    // Rulers belong to the viewport, while zero and tick spacing follow the fitted spread.
    useEffect(()=>{
        const node=root.current,host=node?.closest?.('.design-canvas-scroll');
        if(!host)return;
        let previous='';
        const measure=()=>{
            const page=node.getBoundingClientRect(),panel=host.getBoundingClientRect();
            const geometry={left:page.left-panel.left,top:page.top-panel.top,width:page.width,height:page.height};
            const signature=JSON.stringify(geometry);
            if(signature!==previous){previous=signature;setRulerFrame({host,...geometry});}
        };
        measure();window.addEventListener('resize',measure);
        const timer=setInterval(measure,150);
        return()=>{clearInterval(timer);window.removeEventListener('resize',measure);};
    },[settings.rulers]);
    useEffect(()=>{
        const node=root.current,doc=node?.ownerDocument;if(!node||!doc)return;let drag=null;
        let pendingFrame = null, pendingPointer;
        const clearPending = () => {
            if (pendingFrame !== null) window.cancelAnimationFrame(pendingFrame);
            pendingFrame = null;
            pendingPointer = null;
        };
        const point=(e,b)=>({x:clamp((e.clientX-b.left)/b.width),y:clamp((e.clientY-b.top)/b.height)});
        const down=e=>{
            const s=state.current;if(e.defaultPrevented||s.disabled||e.button>0||e.target?.closest?.('[data-slot-action]'))return;
            if(beginSheetNavigation(node.closest?.('.design-canvas-scroll'),e))return;
            if(s.navigationOnly&&!e.target?.closest?.('[data-ruler],[data-guide]'))return;
            e.preventDefault();e.stopPropagation();focusSheetKeys(node.closest?.('.design-canvas-scroll')||node);
            const box=node.getBoundingClientRect(),p=point(e,box),ruler=e.target.closest?.('[data-ruler]'),axis=ruler?.getAttribute('data-ruler')||e.target.getAttribute('data-ruler'),guideId=e.target.getAttribute('data-guide');
            if(axis){
                const rect=ruler?.getBoundingClientRect?.()||{bottom:e.clientY+10,right:e.clientX+10};
                drag={kind:'ruler',axis,box,rect,start:{x:e.clientX,y:e.clientY},view:{...s.view},mode:null};return;
            }
            if(guideId!=null&&s.settings.lockGuides)return;
            if(axis||guideId!=null){
                const existing=guideId!=null?s.guides[Number(guideId)]:null;
                if(existing&&e.detail>=2){s.saveGuides(s.guides.filter((g,i)=>i!==Number(guideId)));return;}
                drag={kind:'guide',box,axis:existing?.axis||axis,index:existing?Number(guideId):-1,position:p[existing?.axis||axis]};setGesture({...drag});return;
            }
            if(s.tool==='hand'||s.tool==='zoom')return;
            if(s.tool!=='select'){
                if(!s.ready)return;
                let start=p;
                if(s.settings.snap){const snap=snapSlotFrame({...p,width:0,height:0},'move',s.regions,s.guides,s.settings,{x:6/box.width,y:6/box.height});start={x:snap.frame.x,y:snap.frame.y};}
                drag={kind:'draw',box,start,points:[start],shape:s.tool};return;
            }
            const handle=e.target.getAttribute('data-slot-handle');
            const hit=[...s.regions].reverse().find(r=>!r.hidden&&!r.locked&&pointInSlot(r,p.x,p.y));
            let ids=s.selectedIds;
            if(!handle){
                if(e.shiftKey&&hit){ids=ids.includes(String(hit.id))?ids.filter(id=>id!==String(hit.id)):[...ids,String(hit.id)];s.onSelection(ids);return;}
                if(hit){if(!ids.includes(String(hit.id)))ids=[String(hit.id)];s.onSelection(ids);}
                else {drag={kind:'marquee',box,start:p,current:p,base:e.shiftKey?ids:[]};if(!e.shiftKey)s.onSelection([]);return;}
            }
            if(!s.ready)return;
            const frames=s.regions.filter(r=>!r.hidden&&!r.locked&&ids.includes(String(r.id))),bounds=slotGroupBounds(frames);
            if(bounds)drag={kind:'transform',box,start:p,frames,bounds,handle:handle||'move',next:frames};
        };
        const update=e=>{
            if(!drag)return;const s=state.current;if(s.disabled){cancel();return;}
            const p=point(e,drag.box);e.preventDefault();
            if(drag.kind==='ruler'){
                const intoPage=drag.axis==='y'?e.clientY>drag.rect.bottom+3:e.clientX>drag.rect.right+3;
                const along=drag.axis==='y'?e.clientX-drag.start.x:e.clientY-drag.start.y;
                if(intoPage){
                    if(drag.mode==='zoom')s.onView?.(drag.view);
                    drag.mode='guide';drag.position=(drag.axis==='x'?(e.clientX-drag.box.left)/drag.box.width:(e.clientY-drag.box.top)/drag.box.height);
                }else if(Math.abs(along)>4){
                    drag.mode='zoom';const centre={x:drag.box.left+drag.box.width/2-drag.view.x,y:drag.box.top+drag.box.height/2-drag.view.y};
                    s.onView?.(zoomSheetView(drag.view,Math.exp(along*.008),centre,centre));
                }else {if(drag.mode==='zoom')s.onView?.(drag.view);drag.mode=null;}
                setGesture({...drag});return;
            }
            if(drag.kind==='guide'){drag.position=(drag.axis==='x'?(e.clientX-drag.box.left)/drag.box.width:(e.clientY-drag.box.top)/drag.box.height);setGesture({...drag});return;}
            if(drag.kind==='marquee'){drag.current=p;setGesture({...drag});return;}
            if(drag.kind==='draw'){
                if(drag.shape==='freehand'){const last=drag.points[drag.points.length-1];if(Math.hypot((p.x-last.x)*drag.box.width,(p.y-last.y)*drag.box.height)>2)drag.points.push(p);}
                else drag.points=[drag.start,p];
                let shape=drawnSlot(drag.points,drag.shape,drag.box.width/drag.box.height,e.shiftKey);
                if(shape&&drag.shape!=='freehand'&&!e.shiftKey){const handle=(p.y<drag.start.y?'n':'s')+(p.x<drag.start.x?'w':'e');const snap=snapSlotFrame(shape,handle,s.regions,s.guides,s.settings,{x:6/drag.box.width,y:6/drag.box.height});shape=snap.frame;setLines(snap.lines);}
                drag.result=shape;setGesture({...drag});return;
            }
            const proposed=changeSlotFrame(drag.bounds,drag.handle,p.x-drag.start.x,p.y-drag.start.y);
            const snap=snapSlotFrame(proposed,drag.handle,s.regions.filter(r=>!drag.frames.some(f=>String(f.id)===String(r.id))),s.guides,s.settings,{x:6/drag.box.width,y:6/drag.box.height});
            const frames=transformSlotGroup(drag.frames,drag.bounds,snap.frame);
            if(frames.some(f=>f.width<.005||f.height<.005))return;
            drag.next=frames;s.onLive(frames);setLines(snap.lines);setGesture({...drag});
        };
        const move=e=>{
            if (drag?.kind === 'transform' && window.requestAnimationFrame) {
                e.preventDefault();
                pendingPointer = {clientX:e.clientX,clientY:e.clientY,shiftKey:e.shiftKey,preventDefault(){}};
                if (pendingFrame === null) pendingFrame = window.requestAnimationFrame(() => {
                    const pointer = pendingPointer;
                    pendingFrame = null;
                    pendingPointer = null;
                    if (pointer) unstable_batchedUpdates(() => update(pointer));
                });
                return;
            }
            unstable_batchedUpdates(()=>{if(!drag&&state.current.tool==='select'&&(!node.closest?.('.design-canvas-scroll')?.getAttribute?.('data-sheet-cursor')||node.closest?.('.design-canvas-scroll')?.getAttribute?.('data-sheet-cursor')==='normal')){const b=node.getBoundingClientRect(),p=point(e,b);node.style.cursor=state.current.regions.some(r=>!r.locked&&!r.hidden&&pointInSlot(r,p.x,p.y))?'move':'default';}update(e);});
        };
        const up=e=>unstable_batchedUpdates(()=>{
            clearPending();
            if(!drag)return;update(e);const d=drag;if(!d)return;drag=null;const s=state.current;setGesture(null);setLines([]);s.onLive(null);
            if(d.kind==='transform'&&d.next.some((f,i)=>['x','y','width','height'].some(k=>Math.abs(f[k]-d.frames[i][k])>1e-9)))s.onFrames(d.next);
            if(d.kind==='draw'&&d.result)s.onCreate(d.result);
            if(d.kind==='marquee'){const b=slotGroupBounds([d.start,d.current].map(p=>({...p,width:0,height:0})));s.onSelection([...new Set([...d.base,...s.regions.filter(r=>!r.hidden&&!r.locked&&r.x>=b.x&&r.y>=b.y&&r.x+r.width<=b.x+b.width&&r.y+r.height<=b.y+b.height).map(r=>String(r.id))])]);}
            if(d.kind==='ruler'&&d.mode==='guide'&&!s.settings.lockGuides&&e.clientX>=d.box.left&&e.clientX<=d.box.left+d.box.width&&e.clientY>=d.box.top&&e.clientY<=d.box.top+d.box.height&&s.guides.length<100)s.saveGuides([...s.guides,{axis:d.axis,position:d.position}]);
            if(d.kind==='guide'){const next=s.guides.filter((g,i)=>i!==d.index);if(d.position>=0&&d.position<=1&&next.length<100)next.push({axis:d.axis,position:d.position});s.saveGuides(next);}
        });
        const cancel=()=>{clearPending();if(drag?.kind==='ruler'&&drag.mode==='zoom')state.current.onView?.(drag.view);drag=null;setGesture(null);setLines([]);state.current.onLive(null);};
        const keydown=e=>{
            if(e.defaultPrevented||(!e.target?.closest?.('[data-sheet-keys]')&&e.target?.closest?.('input,textarea,select,[contenteditable]')))return;
            const s=state.current;if(s.disabled)return;
            const normalized=photoReviewKey(e),key=normalized.toLowerCase(),command=e.metaKey||e.ctrlKey;
            if(command&&key==='r'){e.preventDefault();s.onSettings?.({...s.settings,rulers:!s.settings.rulers});return;}
            if(s.navigationOnly)return;
            if(normalized==='Escape'){e.preventDefault();cancel();s.onSelection([]);return;}
            if(normalized==='Enter'||normalized==='Return'){e.preventDefault();if(drag?.kind==='transform')s.onFrames(drag.next);cancel();s.onSelection([]);return;}
            if((normalized==='Delete'||normalized==='Backspace'||normalized==='BackSpace')&&s.selectedIds.length){e.preventDefault();s.onDelete(s.selectedIds.filter(id=>s.regions.some(r=>String(r.id)===id&&!r.locked)));return;}
            if(command&&key==='a'){e.preventDefault();s.onSelection(s.regions.filter(r=>!r.hidden&&!r.locked).map(r=>String(r.id)));return;}
            if(!command&&!e.altKey&&{v:'select',r:'rectangle',e:'ellipse',f:'freehand',h:'hand',z:'zoom'}[key]){e.preventDefault();s.onTool?.({v:'select',r:'rectangle',e:'ellipse',f:'freehand',h:'hand',z:'zoom'}[key]);return;}
            if(normalized.startsWith('Arrow')&&s.selectedIds.length){
                e.preventDefault();const frames=s.regions.filter(r=>s.selectedIds.includes(String(r.id))&&!r.hidden&&!r.locked),bounds=slotGroupBounds(frames);if(!bounds)return;
                const step=e.shiftKey?10:1,dx=(normalized==='ArrowRight'?step:normalized==='ArrowLeft'?-step:0)/(s.width||1000),dy=(normalized==='ArrowDown'?step:normalized==='ArrowUp'?-step:0)/(s.height||1000);
                s.onFrames(transformSlotGroup(frames,bounds,changeSlotFrame(bounds,'move',dx,dy)));
            }
        };
        rulerDown.current=down;
        const keyInput=node.closest?.('.design-canvas-scroll')?.querySelector?.('[data-sheet-keys]');
        const releaseKeys=bindPhotoReviewKeys(keydown,[doc,window,...(keyInput?[keyInput]:[])]);
        node.addEventListener('mousedown',down);doc.addEventListener('mousemove',move);doc.addEventListener('mouseup',up);window.addEventListener('blur',cancel);
        return()=>{clearPending();rulerDown.current=null;node.removeEventListener('mousedown',down);doc.removeEventListener('mousemove',move);doc.removeEventListener('mouseup',up);releaseKeys();window.removeEventListener('blur',cancel);state.current.onLive(null);};
    },[]);
    const selected=(navigationOnly?[]:regions).filter(r=>!r.hidden&&!r.locked&&selectedIds.includes(String(r.id))),bounds=slotGroupBounds(selected);
    const boxStyle=b=>({left:b.x*100+'%',top:b.y*100+'%',width:b.width*100+'%',height:b.height*100+'%'});
    const drawing=gesture?.kind==='draw'?gesture.result:null;
    const marquee=gesture?.kind==='marquee'?slotGroupBounds([gesture.start,gesture.current].map(p=>({...p,width:0,height:0}))):null;
    return <div ref={root} data-slot-editor="true" className={'design-slot-surface '+(navigationOnly?'navigation-only ':'')+(tool==='select'?'':tool==='hand'||tool==='zoom'?'':'is-drawing')} tabIndex="0" onContextMenu={e=>{if(navigationOnly||disabled||e.target?.closest?.('[data-ruler],[data-guide],[data-slot-action]'))return;const b=root.current.getBoundingClientRect(),x=(e.clientX-b.left)/b.width,y=(e.clientY-b.top)/b.height;const hit=[...regions].sort((a,b)=>(b.order??regions.indexOf(b))-(a.order??regions.indexOf(a))).find(r=>!r.hidden&&pointInSlot(r,x,y));if(hit)onContext?.(hit.id,e);}}>
        {selected.map(r=><div key={r.id} className="design-slot-selection" style={boxStyle(r)}/>)}
        {ready&&bounds&&tool==='select'&&<div className="design-slot-group" style={boxStyle(bounds)}>
            {['nw','n','ne','e','se','s','sw','w'].map(h=><span key={h} data-slot-handle={h} className={'design-slot-handle handle-'+h}/>)}
            <span className="design-slot-frame-label">{selected.length>1?selected.length+' slots':'Move / resize slot'}</span>
        </div>}
        {marquee&&<div className="design-slot-marquee" style={boxStyle(marquee)}/>}
        {drawing&&drawing.shape!=='freehand'&&<div className="design-slot-marquee" style={{...boxStyle(drawing),borderRadius:drawing.shape==='ellipse'?'50%':0}}/>}
        {gesture?.kind==='draw'&&gesture.shape==='freehand'&&<svg className="design-slot-path" viewBox="0 0 1000 1000" preserveAspectRatio="none"><polyline points={gesture.points.map(p=>p.x*1000+','+p.y*1000).join(' ')} fill="none" stroke="#56c5ff" strokeWidth="2"/></svg>}
        {rulerFrame&&createPortal(<div className="design-viewport-guides" data-slot-editor="true">
            {settings.showGuides&&guides.map((g,i)=><div key={i} data-guide={i} onMouseDown={e=>rulerDown.current?.(e)} title="Drag guide" className={'design-guide axis-'+g.axis+(settings.lockGuides?' is-locked':'')} style={{[g.axis==='x'?'left':'top']:(g.axis==='x'?rulerFrame.left+rulerFrame.width*g.position:rulerFrame.top+rulerFrame.height*g.position)+'px'}}/>)}
            {[...lines,...((gesture?.kind==='guide'||gesture?.kind==='ruler'&&gesture.mode==='guide'&&!settings.lockGuides)?[{axis:gesture.axis,position:gesture.position}]:[])].map((g,i)=><div key={'live-'+i} className={'design-guide snap-line axis-'+g.axis} style={{[g.axis==='x'?'left':'top']:(g.axis==='x'?rulerFrame.left+rulerFrame.width*g.position:rulerFrame.top+rulerFrame.height*g.position)+'px'}}/>)}
        </div>,rulerFrame.host)}
        {settings.rulers&&rulerFrame&&createPortal(<div className="design-viewport-rulers" data-slot-editor="true">
            <div className="design-ruler horizontal" data-ruler="y" title="Drag along to zoom · Drag into sheet for a guide · Right-click for units" onContextMenu={context}
                onMouseDown={e=>rulerDown.current?.(e)}>{rulerTicks(width||100,resolution,settings.unit,rulerFrame.width).map((tick,i)=><span key={i} className={"tick-"+tick.level} style={{left:rulerFrame.left+rulerFrame.width*tick.position-10+'px'}}>{tick.label}</span>)}</div>
            <div className="design-ruler vertical" data-ruler="x" title="Drag along to zoom · Drag into sheet for a guide · Right-click for units" onContextMenu={context}
                onMouseDown={e=>rulerDown.current?.(e)}>{rulerTicks(height||100,resolution,settings.unit,rulerFrame.height).map((tick,i)=><span key={i} className={"tick-"+tick.level} style={{top:rulerFrame.top+rulerFrame.height*tick.position-10+'px'}}><i>{tick.label}</i></span>)}</div>
            <div className="design-ruler-corner" onContextMenu={context}>{settings.unit||"px"}</div>
        </div>,rulerFrame.host)}
        {rulerMenu&&rulerFrame&&createPortal(<div className="design-ruler-menu" data-slot-action="true" role="menu" style={{left:rulerMenu.x,top:rulerMenu.y}}>
            {[["in","Inches"],["cm","Centimeters"],["px","Pixels"]].map(([unit,label])=><SidebarButton className="design-menu-item" key={unit} role="menuitemradio" aria-checked={settings.unit===unit} onClick={()=>{onSettings({...settings,unit});setRulerMenu(null);}}>{settings.unit===unit?'✓ ':''}{label}</SidebarButton>)}
            <SidebarButton className="design-menu-item" onClick={()=>{onSettings({...settings,rulers:false});setRulerMenu(null);}}>Hide rulers</SidebarButton>
        </div>,rulerFrame.host)}
        {gesture?.kind==='guide'&&<span className="design-guide-position">{Math.round(gesture.position*(gesture.axis==='x'?width:height))} px</span>}
    </div>;
}
