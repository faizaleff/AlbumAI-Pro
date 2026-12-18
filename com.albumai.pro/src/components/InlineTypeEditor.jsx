import {inlineTextKey, inlineTextInput} from "./InlineTextKeys";
import {inlineTextRows,caretInTextRows,textRowOffset,textCaretRow,graphemeOffsets} from "./InlineTextLayout";
import React, {useEffect,useLayoutEffect,useRef,useState} from "react";

const activeEditors=new Set();
export function routeInlineTextPointer(event) {
    for(const handle of activeEditors)if(handle(event))return true;
    return false;
}

// Keep native input for keyboard/IME/clipboard; draw only glyphs and selection on
// the spread. UXP has no contenteditable support and paints native textarea chrome.
export function caretAtPoint(text, x, y, lineHeight, measure, alignment="left", width=0,paragraphWidth=0) {
    return caretInTextRows(inlineTextRows(text,measure,paragraphWidth),x,y,lineHeight,measure,alignment,width).offset;
}
export function focusInlineInput(node,range) {
    if(!node||!range)return;
    // Focus must happen in the initiating turn, before the next key can reach
    // Photoshop's shortcuts. The delayed restore is only a host fallback.
    node.focus();
    node.selectionStart=range.start;
    node.selectionEnd=range.end;
}
export function prepareInlineInput(node,text) {
    if(!node)return text;
    // Synchronize after a rejected/changed draft while the editor is idle, or
    // once as it activates. Never replace the native buffer during typing.
    if(node.value!==text)node.value=text;
    return node.value;
}
export function focusPreparedTextInput(previewRoot,layerId) {
    const layer=Array.from(previewRoot?.querySelectorAll?.("[data-preview-text]")||[])
        .find(element=>String(element.getAttribute("data-preview-text"))===String(layerId));
    const node=layer?.querySelector?.(".design-type-input-proxy");
    if(!node)return null;
    // Acquire the native keyboard target during pointer-down, before selection
    // changes cause React to activate the visible editor. The native view is
    // already mounted and prepared, so its first keystrokes stay in the plugin.
    node.focus();
    return ()=>{if(node.ownerDocument?.activeElement===node)node.blur?.();};
}
export function bindInlineInput(node, callbacks) {
    let finished=false;
    const input=e=>callbacks.text(node.value,e);
    const commit=()=>{if(!finished){finished=true;callbacks.commit(node.value);}};
    const key=e=>{
        e.stopPropagation();
        if(callbacks.key?.(e))return;
        if(e.key==="Escape"){e.preventDefault();if(!finished){finished=true;callbacks.cancel();}}
        else if((e.key==="Enter"||e.key==="Return"||e.keyCode===13)&&(e.metaKey||e.ctrlKey)){e.preventDefault();commit();}
    };
    const blur=callbacks.blur||commit;
    const keyup=()=>callbacks.keyup?.();
    const nativeIntent=()=>callbacks.nativeIntent?.();
    node.addEventListener("input",input);node.addEventListener("keydown",key);node.addEventListener("blur",blur);node.addEventListener("keyup",keyup);
    node.addEventListener("paste",nativeIntent);node.addEventListener("compositionstart",nativeIntent);
    return()=>{finished=true;node.removeEventListener("input",input);node.removeEventListener("keydown",key);node.removeEventListener("blur",blur);node.removeEventListener("keyup",keyup);node.removeEventListener("paste",nativeIntent);node.removeEventListener("compositionstart",nativeIntent);};
}
export default function InlineTypeEditor({text,onText,onCommit,onCancel,onMoveStart,scopeElement,focusRequest,initialPoint,lineHeight=20,alignment="left",paragraphWidth=0,style,active=true}) {
    const input=useRef(null),root=useRef(null),measure=useRef(null),latest=useRef(null),desired=useRef(null),suspended=useRef(false),focusTimer=useRef(null),rangeTimer=useRef(null),metrics=useRef(new Map()),initial=useRef(initialPoint),initialText=useRef(text),keyboardEdit=useRef(false),nativeText=useRef(text),caretRow=useRef(null);
    const [selection,setSelection]=useState({start:text.length,end:text.length}),[revision,setRevision]=useState(0);
    latest.current={text,onText,onCommit,onCancel,alignment,lineHeight,paragraphWidth,active};
    const select=(start,end=start)=>{
        const node=input.current;if(!node||!latest.current.active)return;keyboardEdit.current=null;desired.current={start,end};setSelection({start,end});
        clearTimeout(focusTimer.current);clearTimeout(rangeTimer.current);
        focusInlineInput(node,desired.current);suspended.current=false;
        // UXP may finish its pointer-focus transition after mounting the proxy.
        // Reapply the latest range without delaying its initial keyboard focus.
        focusTimer.current=setTimeout(()=>{focusTimer.current=null;focusInlineInput(node,desired.current);rangeTimer.current=setTimeout(()=>{rangeTimer.current=null;
            const range=desired.current;focusInlineInput(node,range);setSelection({...range});suspended.current=false;
        },30);},30);
    };
    useLayoutEffect(()=>{if(active&&focusRequest&&desired.current)select(desired.current.start,desired.current.end);},[focusRequest,active]);
    useLayoutEffect(()=>{
        if(!active)nativeText.current=prepareInlineInput(input.current,text);
    },[active,text]);
    const width=value=>{
        if(!value)return 0;
        if(metrics.current.has(value))return metrics.current.get(value);
        // A wrapped row may be new on this render. Difference of measured hard
        // line prefixes gives a close first layout; exact row metrics follow.
        for(const line of latest.current.text.split("\n")) {
            const at=line.indexOf(value);if(at<0)continue;
            const before=line.slice(0,at),through=line.slice(0,at+value.length);
            if(metrics.current.has(through)&&(!before||metrics.current.has(before)))return metrics.current.get(through)-(metrics.current.get(before)||0);
        }
        return Array.from(value).length*latest.current.lineHeight*.45;
    };
    const layout=()=>{
        const c=latest.current,rows=inlineTextRows(c.text,width,c.paragraphWidth);
        return {rows,width:Math.max(1,c.paragraphWidth||Math.max(0,...rows.map(row=>row.width))),height:Math.max(1,rows.length*c.lineHeight)};
    };
    const point=e=>{
        const box=root.current.getBoundingClientRect(),current=layout();
        const sx=current.width/box.width||1,sy=current.height/box.height||1;
        const hit=caretInTextRows(current.rows,(e.clientX-box.left)*sx,(e.clientY-box.top)*sy,latest.current.lineHeight,width,latest.current.alignment,current.width);
        caretRow.current=hit.row;select(hit.offset);return hit.offset;
    };
    useLayoutEffect(()=>{
        if(!active)return;
        const node=input.current,doc=node.ownerDocument;
        // The native view was prepared while the text was idle. Treat its
        // current value as the stream baseline, without rewriting it during
        // typing (which can race UXP's own native text updates).
        nativeText.current=prepareInlineInput(node,latest.current.text);
        keyboardEdit.current=null;initial.current=initialPoint;caretRow.current=null;
        // UXP may finish the pointer focus transition after React mounts the input.

        // Treat native input as an input stream. Writing value/defaultValue on
        // each React update races UXP's native typing and can duplicate letters.
        const releaseInput=bindInlineInput(node,{keyup:()=>{keyboardEdit.current=false;},nativeIntent:()=>{keyboardEdit.current=false;},key:e=>{
            const c=latest.current,range=desired.current||{start:0,end:0};
            let result;
            if(c.paragraphWidth>0&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&["ArrowUp","Up","ArrowDown","Down","Home","End"].includes(e.key)) {
                const current=layout(),rowIndex=textCaretRow(current.rows,range.start,caretRow.current),row=current.rows[rowIndex];
                const x=textRowOffset(row,current.width,c.alignment)+width(row.text.slice(0,range.start-row.start));
                const target=Math.max(0,Math.min(current.rows.length-1,rowIndex+(["ArrowUp","Up"].includes(e.key)?-1:1)));
                const position=e.key==="Home"?row.start:e.key==="End"?row.end:caretInTextRows(current.rows,x,target*c.lineHeight,c.lineHeight,width,c.alignment,current.width).offset;
                caretRow.current=e.key==="Home"||e.key==="End"?rowIndex:target;
                result={text:c.text,start:e.shiftKey?Math.min(range.start,position):position,end:e.shiftKey?Math.max(range.end,position):position};
            } else {result=inlineTextKey(c.text,range,e);caretRow.current=null;}
            if(!result){keyboardEdit.current=false;return false;}
            initial.current=null;
            e.preventDefault();keyboardEdit.current=result.text!==latest.current.text?{before:latest.current.text,key:e.key}:null;clearTimeout(focusTimer.current);clearTimeout(rangeTimer.current);focusTimer.current=rangeTimer.current=null;
            desired.current={start:result.start,end:result.end};setSelection(desired.current);
            latest.current.text=result.text;latest.current.onText(result.text);return true;
        },text:(value,e)=>{
            initial.current=null;
            const before=nativeText.current;nativeText.current=value;
            if(value===before)return;
            const pending=keyboardEdit.current;keyboardEdit.current=null;
            const result=inlineTextInput(latest.current.text,value,desired.current||{start:0,end:0},before,pending?.key,e);
            latest.current.text=result.text;desired.current={start:result.start,end:result.end};setSelection(desired.current);
            latest.current.onText(result.text);
        },commit:()=>latest.current.onCommit(latest.current.text),cancel:()=>latest.current.onCancel(),blur:()=>{}});
        let anchor=null;
        const down=e=>{
            if(e.__albumInlineHandled)return true;
            if(e.button!=null&&e.button!==0)return false;
            if(e.target?.closest?.("[data-text-controls],[data-text-resize]")){suspended.current=true;return;}
            const box=root.current.getBoundingClientRect();
            const inside=e.clientX>=box.left&&e.clientX<=box.left+box.width&&e.clientY>=box.top&&e.clientY<=box.top+box.height;
            if(!inside){if(!scopeElement?.current?.contains(e.target))latest.current.onCommit(latest.current.text);return;}
            if(e.metaKey||e.ctrlKey){onMoveStart?.(e);return;}
            initial.current=null;
            e.__albumInlineHandled=true;e.preventDefault();e.stopPropagation();anchor=point(e);return true;
        };
        const move=e=>{if(anchor==null)return;e.preventDefault();const end=point(e);select(Math.min(anchor,end),Math.max(anchor,end));};
        const up=()=>{if(anchor!=null&&desired.current)select(desired.current.start,desired.current.end);anchor=null;};
        const all=e=>{const box=root.current.getBoundingClientRect();if(e.clientX<box.left||e.clientX>box.left+box.width||e.clientY<box.top||e.clientY>box.top+box.height)return;e.preventDefault();e.stopPropagation();initial.current=null;select(0,latest.current.text.length);};
        doc.addEventListener("dblclick",all,true);

        activeEditors.add(down);doc.addEventListener("mousedown",down,true);
        doc.addEventListener("mousemove",move);doc.addEventListener("mouseup",up);

        // Bind first, then focus before React yields control to the host.
        if(initialPoint?.selectAll||initialPoint?.detail>=2){initial.current=null;select(0,text.length);}
        else if(initialPoint)point(initialPoint);
        else select(text.length);

        return()=>{activeEditors.delete(down);clearTimeout(focusTimer.current);clearTimeout(rangeTimer.current);initial.current=null;keyboardEdit.current=null;doc.removeEventListener("dblclick",all,true);releaseInput();doc.removeEventListener("mousedown",down,true);doc.removeEventListener("mousemove",move);doc.removeEventListener("mouseup",up);};
    },[active]);
    useLayoutEffect(()=>{
        if(active&&(initialPoint?.selectAll||initialPoint?.detail>=2)){initial.current=null;select(0,latest.current.text.length);}
    },[initialPoint,active]);
    const current=layout(),rows=current.rows;
    const values=active?[...new Set([...text.split("\n"),...rows.map(row=>row.text)].flatMap(line=>graphemeOffsets(line).slice(1).map(end=>line.slice(0,end))))]:[];
    const measureKey=JSON.stringify(values);
    useEffect(()=>{
        if(!active)return;
        let timer,attempts=0;
        const collect=()=>{
            const box=root.current?.getBoundingClientRect(),local=layout();
            // getBoundingClientRect includes the CSS character scale. All
            // pointer/caret math uses untransformed local text coordinates.
            const scaleX=box?.width/local.width||1;
            const next=new Map();
            Array.from(measure.current?.children||[]).forEach(node=>next.set(node.textContent,node.getBoundingClientRect().width/scaleX));
            if(values.length&&values.some(value=>!(next.get(value)>0))&&attempts++<8){timer=setTimeout(collect,60);return;}
            const changed=next.size!==metrics.current.size||[...next].some(([key,value])=>Math.abs(value-(metrics.current.get(key)??-1))>.01);
            metrics.current=next;if(changed)setRevision(v=>v+1);
            if(initial.current){const p=initial.current;initial.current=null;point(p);}
        };
        timer=setTimeout(collect,60);return()=>clearTimeout(timer);
    },[active,measureKey,lineHeight,style?.fontFamily,style?.fontSize,style?.fontWeight,style?.fontStyle,style?.letterSpacing,style?.transform]);
    const a=Math.min(selection.start,text.length),b=Math.min(selection.end,text.length);
    const activeRow=textCaretRow(rows,a,caretRow.current),caretLine=rows[activeRow];
    const caretX=textRowOffset(caretLine,current.width,alignment)+width(caretLine.text.slice(0,a-caretLine.start));
    return <div ref={root} className="design-inline-type" style={active?{...style,width:current.width+"px",height:current.height+"px"}:{position:"absolute",left:0,top:0,width:"1px",height:"1px",pointerEvents:"none"}} data-inline-type={active?"true":undefined}>
        <textarea ref={input} className="design-type-input-proxy" tabIndex={active?1:-1} aria-label={active?"Edit preview text":"Prepared preview text"} defaultValue={initialText.current} maxLength={2000}/>
        {active&&<span className="design-type-visible" aria-hidden="true" style={{display:"block",position:"relative",width:current.width+"px",height:current.height+"px"}}>
            {rows.map((row,index)=>{
                const left=textRowOffset(row,current.width,alignment),start=Math.max(a,row.start),end=Math.min(b,row.end);
                return <span key={index} className="design-type-row" style={{display:"block",position:"absolute",top:index*lineHeight+"px",left:left+"px",width:Math.max(1,row.width)+"px",height:lineHeight+"px",whiteSpace:"pre",font:"inherit",lineHeight:lineHeight+"px"}}>
                    {end>start&&<span className="design-type-selection-block" style={{position:"absolute",top:0,left:width(row.text.slice(0,start-row.start))+"px",width:Math.max(1,width(row.text.slice(0,end-row.start))-width(row.text.slice(0,start-row.start)))+"px",height:lineHeight+"px",background:"rgba(42,127,209,.4)",pointerEvents:"none",zIndex:0}}/>}
                    <span style={{position:"relative",font:"inherit",whiteSpace:"pre"}}>{row.text||"\u200b"}</span>
                </span>;
            })}
            {a===b&&<span className="design-type-caret-line" style={{display:"block",position:"absolute",left:caretX+"px",top:activeRow*lineHeight+"px",width:"2px",minWidth:"2px",height:lineHeight+"px",backgroundColor:"#168bea",pointerEvents:"none",zIndex:4}}/>}
        </span>}
        {active&&<div aria-hidden="true" style={{position:"absolute",left:0,top:0,width:0,height:0,overflow:"hidden",pointerEvents:"none"}}>
            <div ref={measure} className="design-type-measure" style={{left:0,top:0,width:"10000px",height:"1px",whiteSpace:"nowrap"}}>{values.map(value=><span key={value} style={{whiteSpace:"pre",flexShrink:0}}>{value}</span>)}</div>
        </div>}
    </div>;
}
