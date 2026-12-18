import {unstable_batchedUpdates} from "react-dom";
import React, {useEffect,useRef,useState} from "react";
import SidebarButton from "./SidebarButton";
import {changeSlotFrame} from "../project/SlotLayout";

export default function SlotFrameEditor({region,onChange,onDone,onDelete,disabled,onLive,ready=true}) {
    const root=useRef(null),current=useRef(null),[live,setLive]=useState(null);
    current.current={region,onChange,disabled,onLive};
    useEffect(()=>{
        const node=root.current,doc=node?.ownerDocument;if(!node||!doc)return;
        let drag=null;
        const down=e=>{
            if(!ready || current.current.disabled || e.button>0 || e.target?.closest?.('[data-slot-action]'))return;
            const box=node.parentElement.getBoundingClientRect();
            drag={x:e.clientX,y:e.clientY,box,frame:current.current.region,handle:e.target.getAttribute('data-slot-handle')||'move'};
            e.preventDefault();e.stopPropagation();
        };
        const move=e=>unstable_batchedUpdates(()=>{if(!drag)return;e.preventDefault();const next=changeSlotFrame(drag.frame,drag.handle,(e.clientX-drag.x)/drag.box.width,(e.clientY-drag.y)/drag.box.height);setLive(next);current.current.onLive?.(next);});
        const up=e=>unstable_batchedUpdates(()=>{if(!drag)return;const d=drag;drag=null;setLive(null);current.current.onLive?.(null);if(!current.current.disabled)current.current.onChange(changeSlotFrame(d.frame,d.handle,(e.clientX-d.x)/d.box.width,(e.clientY-d.y)/d.box.height));});
        const cancel=()=>{drag=null;setLive(null);current.current.onLive?.(null);};
        const key=e=>{if(e.key==='Escape'){cancel();onDone();}};
        node.addEventListener('mousedown',down);doc.addEventListener('mousemove',move);doc.addEventListener('mouseup',up);doc.addEventListener('keydown',key);
        window.addEventListener('blur',cancel);
        return()=>{node.removeEventListener('mousedown',down);doc.removeEventListener('mousemove',move);doc.removeEventListener('mouseup',up);doc.removeEventListener('keydown',key);window.removeEventListener('blur',cancel);};
    },[region.id,ready]);
    const f=live||region;
    return <div ref={root} data-slot-editor="true" className="design-slot-frame" style={{left:f.x*100+'%',top:f.y*100+'%',width:f.width*100+'%',height:f.height*100+'%'}}>
        <div data-slot-action="true" className="design-slot-actions" style={{top:f.y<.08?'3px':'-27px'}}>
            <SidebarButton disabled={disabled} title="Finish slot editing" aria-label="Finish slot editing" onClick={onDone}>✓</SidebarButton>
            <SidebarButton disabled={disabled} title="Delete slot" aria-label="Delete slot" onClick={onDelete}>×</SidebarButton>
        </div>
        {['nw','n','ne','e','se','s','sw','w'].map(h=><span key={h} data-slot-handle={h} className={'design-slot-handle handle-'+h}/>) }
        <span className="design-slot-frame-label">{ready?"Move / resize slot":"Prepare slot editing below"}</span>
    </div>;
}
