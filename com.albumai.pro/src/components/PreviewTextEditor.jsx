import { ToolbarIcon } from "./LibraryToolbar";
import {textOverlayPosition} from "./TextOverlayLayout";
import {registerTextGeometry} from "./TextPreviewGeometry";
import {capturedTextScale, textStyleDiffers} from "./TextPreviewMetrics";
import SidebarButton from "./SidebarButton";
import {resizeTextFrame, sourceTextBox} from "../typography/TextBoxGeometry";
import InlineTypeEditor from "./InlineTypeEditor";
import {installedTextFonts, previewFontStyle} from "../services/TextFontCatalog";
import React, {useEffect, useLayoutEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";

export function textDraftValue(layer, assignments = []) {
    return assignments.find(item => String(item.layerId) === String(layer.layerId)) ||
        {layerId:layer.layerId,role:"CAPTION",text:layer.textContent,preset:null,placement:null};
}
export function textDraftPosition(layer, value) {
    if (Number.isFinite(value.placement?.x) && Number.isFinite(value.placement?.y)) return value.placement;
    const anchor=value.placement?.anchor;
    if (!anchor) return layer.paragraphFrame || {x:layer.x,y:layer.y};
    return {x:anchor.endsWith("_LEFT")?.04:anchor.endsWith("_RIGHT")?Math.max(0,.96-layer.width):(1-layer.width)/2,
        y:anchor.startsWith("TOP_")?.04:Math.max(0,.96-layer.height)};
}

// Expand the actual hit-test box to include the popup. Both children remain at
// their frame-local positions, so opening an upward picker never moves its bar.
export function textControlsPortalLayout(layout, open) {
    const {bar,menu}=layout;
    const left=Math.min(bar.left,open?menu.left:bar.left),top=Math.min(bar.top,open?menu.top:bar.top);
    const right=Math.max(bar.left+bar.width,open?menu.left+menu.width:bar.left+bar.width);
    const bottom=Math.max(bar.top+bar.height,open?menu.top+menu.height:bar.top+bar.height);
    return {left,top,width:right-left,height:bottom-top,
        bar:{...bar,left:bar.left-left,top:bar.top-top},menu:{...menu,left:menu.left-left,top:menu.top-top}};
}

export function PreviewTextLayer({layer, metadata, assignments, selected, disabled, readOnly, onSelect, onChange, textTool, onContext, editRequest, managed=false, livePosition, onRestore}) {
    const root=useRef(null),current=useRef(null),editAt=useRef(null),probe=useRef(null),baseProbe=useRef(null),session=useRef(null);
    const [measured,setMeasured]=useState(null),[baseWidth,setBaseWidth]=useState(0);
    const [live,setLive]=useState(null),[editing,setEditing]=useState(false),[text,setText]=useState("");
    const [scale,setScale]=useState(.1),[resize,setResize]=useState(null),[fontOpen,setFontOpen]=useState(false),[colorPopup,setColorPopup]=useState(false),[controls,setControls]=useState(null),[focusRequest,setFocusRequest]=useState(0);
    useEffect(()=>{
        if(!selected)return;
        const place=()=>{
            const el=root.current;if(!el)return;
            const frame=el.parentElement.getBoundingClientRect(),surface=el.closest?.(".design-preview-surface")||el.parentElement;
            const viewport=surface.getBoundingClientRect(),a=el.getBoundingClientRect();
            const width=Math.max(0,Math.min(440,viewport.width-16));
            const bar={left:8,top:4,width,height:32},menu={left:8,top:40,width:230,height:180};
            const anchor={left:a.left-viewport.left,top:a.top-viewport.top,width:a.width,height:a.height};
            if(menu.left<anchor.left+anchor.width&&menu.left+menu.width>anchor.left&&menu.top<anchor.top+anchor.height&&menu.top+menu.height>anchor.top) {
                const placed=textOverlayPosition(anchor,[bar],{width:viewport.width,height:viewport.height},menu);
                menu.left=placed.left;menu.top=placed.top;
            }
            const next={bar,menu,
                actions:{left:Math.max(0,Math.min(frame.width-68,a.left-frame.left+a.width-68)),top:Math.max(0,a.top-frame.top-24),width:68,height:22}};
            setControls(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);
        };
        place();const timer=setInterval(place,150);return()=>clearInterval(timer);
    },[selected,measured,livePosition]);
    const saved=textDraftValue(layer,assignments),value=resize?.value||saved,position=resize?.position||livePosition||live||textDraftPosition(layer,value);
    useEffect(()=>{if(selected&&!session.current)session.current={value:JSON.parse(JSON.stringify(saved)),assigned:assignments.some(a=>String(a.layerId)===String(layer.layerId))};if(!selected)session.current=null;},[selected]);
    current.current={value,disabled,editing,onSelect,onChange,position,textTool,text,fontSize:value.preset?.fontSize||layer.fontSize||12,edit:point=>edit(point)};
    useEffect(()=>{
        const element=root.current;if(!element)return;
        const size=()=>{const width=element.parentElement.getBoundingClientRect().width;setScale(width/metadata.width);};
        size();const timer=setInterval(size,150);return()=>clearInterval(timer);
    },[metadata.width]);
    useEffect(()=>registerTextGeometry(root.current?.parentElement,layer.layerId,()=>root.current),[layer.layerId]);
    useEffect(()=>{setEditing(false);setMeasured(null);setBaseWidth(0);},[layer.layerId]);
    useEffect(()=>{if(!selected)setEditing(false);},[selected]);
    useEffect(()=>{if(!textTool && editing)commit();},[textTool]);

    const edit=point=>{
        if(disabled||readOnly)return;
        const selectAll=point?.selectAll||point?.detail>=2||point?.type==="dblclick";
        if(editing&&!selectAll)return;
        editAt.current=point?.clientX!=null?{clientX:point.clientX,clientY:point.clientY,selectAll}:selectAll?{selectAll:true}:null;
        if(editing){setFocusRequest(n=>n+1);return;}
        onSelect?.(layer.layerId);setText(point?.blank?"":value.text.replace(/\r/g,"\n"));setEditing(true);
    };
    useLayoutEffect(()=>{if(editRequest && selected && (!editRequest.id || String(editRequest.id)===String(layer.layerId)))edit({...editRequest.point,blank:editRequest.blank});},[editRequest]);
    const commit=(next=text)=>{if(!editing)return;if(next.length<=2000&&next!==value.text.replace(/\r/g,"\n"))onChange({...value,text:next.trim()?next:value.text,hidden:!next.trim()});setEditing(false);onSelect?.(null);};
    const change=(next,refocus=true)=>{onChange({...next,...(editing?{text:text.trim()?text:value.text}:{})});if(refocus)setFocusRequest(n=>n+1);};
    useEffect(()=>{
        const element=root.current;if(!element||readOnly)return;const doc=element.ownerDocument;let drag=null;
        const down=e=>{const handle=e.target?.closest?.("[data-text-resize]");if(!handle||current.current.disabled)return;
            e.preventDefault();e.stopPropagation();const c=current.current;
            drag={handle:handle.getAttribute("data-text-resize"),x:e.clientX,y:e.clientY,box:element.parentElement.getBoundingClientRect(),
                width:Math.min(element.getBoundingClientRect().width,(1-c.position.x)*element.parentElement.getBoundingClientRect().width),height:Math.min(element.getBoundingClientRect().height,(1-c.position.y)*element.parentElement.getBoundingClientRect().height),position:c.position,
                value:{...c.value,...(c.editing?{text:c.text.trim()?c.text:c.value.text}: {})},fontSize:c.fontSize};};
        const move=e=>{if(!drag)return;e.preventDefault();e.stopPropagation();const next=resizeTextFrame(drag,e.clientX-drag.x,e.clientY-drag.y);drag.next=next;setResize(next);};
        const up=()=>{if(!drag)return;const next=drag.next;drag=null;setResize(null);if(next)current.current.onChange(next.value);};
        const cancel=e=>{if(!e||e.key==="Escape"){drag=null;setResize(null);}};
        element.addEventListener("mousedown",down,true);doc.addEventListener("mousemove",move,true);doc.addEventListener("mouseup",up,true);doc.addEventListener("keydown",cancel);
        return()=>{element.removeEventListener("mousedown",down,true);doc.removeEventListener("mousemove",move,true);doc.removeEventListener("mouseup",up,true);doc.removeEventListener("keydown",cancel);};
    },[layer.layerId,readOnly]);
    const preset={...layer.previewStyle,...value.preset},color=preset.color||layer.color;
    const styled=textStyleDiffers(layer,value.preset);
    const changed=(value.textBox && (!layer.textBox || Math.abs(value.textBox.width-layer.textBox.width)*metadata.width>1 || Math.abs(value.textBox.height-layer.textBox.height)*metadata.height>1)) || !layer.spriteSrc || value.text.replace(/\r/g,"\n")!==layer.textContent.replace(/\r/g,"\n")||styled;
    const original=metadata.layers?.find(item=>String(item.layerId)===String(layer.layerId))||layer;
    const basePreset={...original.previewStyle,fontFamily:original.fontFamily,fontSize:original.fontSize};
    const baseFace=installedTextFonts().find(font=>font.id===original.fontFamily);
    const capturedScale=capturedTextScale(original,baseWidth,metadata.width,scale);
    const pointScale=scale*capturedScale.y;
    const fontSize=(preset.fontSize||layer.fontSize||12)*pointScale;
    const fontName=preset.fontFamily||layer.fontFamily;
    const fontFace=installedTextFonts().find(font=>font.id===fontName);
    const faceStyle=previewFontStyle(fontFace||{id:fontName},preset);
    const horizontal=(preset.horizontalScale||100)/100*capturedScale.x/capturedScale.y;
    const vertical=(preset.verticalScale||100)/100;
    const frameBox=value.textBox || sourceTextBox(original,metadata);
    const paragraphWidth=frameBox?frameBox.width*metadata.width*scale/horizontal:undefined;
    const lineHeight=preset.leading>0?preset.leading*pointScale:fontSize*1.15;
    const textStyle={...faceStyle,fontSize:fontSize+"px",lineHeight:lineHeight+"px",
        textDecoration:preset.underline?"underline":"none",letterSpacing:preset.tracking!=null?(preset.tracking/1000)+"em":"0px",
        textAlign:preset.alignment?.startsWith("justify")?"justify":preset.alignment||"left"};
    const glyphStyle={...textStyle,transformOrigin:"top left",transform:`scale(${horizontal}, ${vertical})`,
        width:(paragraphWidth||Math.max(1,(measured?.width||layer.width*metadata.width*scale)/horizontal))+"px",
        whiteSpace:paragraphWidth?"pre-wrap":"pre"};
    const displayText=(editing?text:value.text).replace(/\r/g,"\n");
    const measuringStyle={...textStyle,width:paragraphWidth?paragraphWidth+"px":"auto",whiteSpace:paragraphWidth?"pre-wrap":"pre"};
    useEffect(()=>{
        let timer,attempts=0,stable=0,previous=null;
        const measure=()=>{
            attempts++;
            const b=baseProbe.current?.getBoundingClientRect();if(b?.width>0)setBaseWidth(old=>Math.abs(old-b.width)<.1?old:b.width);
            const r=probe.current?.getBoundingClientRect();
            if(b?.width>0 && r && Number.isFinite(r.width) && r.height>0) {
                const next={width:Math.max(2,r.width*horizontal),height:Math.max(lineHeight,r.height)*vertical};
                setMeasured(old=>old&&Math.abs(old.width-next.width)<.1&&Math.abs(old.height-next.height)<.1?old:next);
                stable=previous&&Math.abs(previous.base-b.width)<.1&&Math.abs(previous.width-next.width)<.1&&Math.abs(previous.height-next.height)<.1?stable+1:0;
                previous={base:b.width,...next};
            } else stable=0;
            // Native layout can settle after React commits. Retry briefly, but
            // do not keep every unchanged storyboard text measuring forever.
            if(stable<2 && attempts<8)timer=setTimeout(measure,60);
        };
        measure();return()=>clearTimeout(timer);
    },[displayText,scale,fontName,fontSize,lineHeight,horizontal,vertical,paragraphWidth,preset.tracking,preset.fauxBold,preset.fauxItalic,
        layer.layerId,original.textContent,original.fontFamily,original.fontSize,basePreset.tracking,basePreset.fauxBold,basePreset.fauxItalic]);
    const useGlyphs=editing||changed;
    const boxWidth=frameBox?frameBox.width*metadata.width*scale:useGlyphs&&measured?measured.width:layer.width*metadata.width*scale;
    const boxHeight=frameBox?frameBox.height*metadata.height*scale:useGlyphs&&measured?measured.height:layer.height*metadata.height*scale;
    const portalLayout=controls&&textControlsPortalLayout(controls,fontOpen||colorPopup),previewTarget=root.current?.parentElement;
    const portalTarget=root.current?.closest?.(".design-preview-surface")||previewTarget;
    const visibleWidth=Math.max(1,Math.min(boxWidth,(1-position.x)*metadata.width*scale)),visibleHeight=Math.max(1,Math.min(boxHeight,(1-position.y)*metadata.height*scale));
    const frameValue={...value,textBox:frameBox||{width:boxWidth/(metadata.width*scale),height:boxHeight/(metadata.height*scale)},placement:{x:position.x,y:position.y}};
    const accept=()=>{commit();setFontOpen(false);onSelect?.(null);};
    const discard=()=>{setEditing(false);setFontOpen(false);const old=session.current?.value||saved;
        const newlyCreated=old.create&&!metadata.layers?.some(l=>String(l.layerId)===String(old.layerId));
        if(onRestore)onRestore(layer.layerId,newlyCreated||!session.current?.assigned?null:old);else onChange(old.create?{...old,hidden:true}:old);onSelect?.(null);};
    const remove=()=>{setEditing(false);onChange({...value,hidden:true});onSelect?.(null);};
    return <div ref={root} data-preview-text={layer.layerId} className={"design-preview-text"+(selected&&!readOnly?" is-selected":"")+(editing?" is-typing":"")}
        role={readOnly?undefined:"button"} tabIndex={readOnly?-1:0} aria-label={"Edit text: "+layer.textContent}
        onClick={e=>{e.stopPropagation();if(!disabled&&!e.target?.closest?.("textarea,input,select,[data-inline-type],[data-text-controls],[data-text-resize]")){onSelect?.(layer.layerId);if(textTool)edit(e);}}}
        onContextMenu={e=>{if(readOnly||disabled||e.target?.closest?.("textarea,input"))return;e.preventDefault();e.stopPropagation();onSelect?.(layer.layerId);onContext?.(layer.layerId);}}
        onDoubleClick={edit} onKeyDown={e=>{e.stopPropagation();if(e.key==="Enter"&&!editing){e.preventDefault();edit();}}}
        style={{left:position.x*100+"%",top:position.y*100+"%",width:boxWidth+"px",height:boxHeight+"px",
            pointerEvents:readOnly?"none":"auto",...textStyle,cursor:textTool?"text":undefined,
            color:color?`rgb(${color.red},${color.green},${color.blue})`:"#000"}}>
        <div className="design-text-measure-clip" aria-hidden="true"><div className="design-text-measure-host">
        <span ref={baseProbe} className="design-text-size-probe" aria-hidden="true" style={{...previewFontStyle(baseFace||{id:original.fontFamily},basePreset),
            fontSize:(original.fontSize||12)*scale+"px",letterSpacing:(original.previewStyle?.tracking||0)/1000+"em",lineHeight:"1.15",whiteSpace:"pre"}}>{original.textContent||" "}</span>
        <span ref={probe} className="design-text-size-probe" aria-hidden="true" style={measuringStyle}>{displayText||"\u200b"}</span>
        </div></div>
        <div className="design-text-content" style={{position:"relative",width:"100%",height:"100%",overflow:"hidden"}}>
        {!readOnly&&<InlineTypeEditor active={editing} text={editing?text:displayText} onText={setText} onCommit={commit} onCancel={()=>setEditing(false)}
            scopeElement={root} focusRequest={focusRequest} initialPoint={editAt.current} style={glyphStyle} paragraphWidth={paragraphWidth} alignment={preset.alignment||"left"} lineHeight={lineHeight}/>}
        {!editing&&(changed?<span className="design-text-glyphs" style={glyphStyle}>{value.text.replace(/\r/g,"\n")}</span>:<img src={layer.spriteSrc} alt="" draggable={false} style={frameBox?{position:"absolute",left:((layer.x-position.x)*metadata.width*scale)+"px",top:((layer.y-position.y)*metadata.height*scale)+"px",width:layer.width*metadata.width*scale+"px",height:layer.height*metadata.height*scale+"px"}:{width:"100%",height:"100%"}}/>)}
        </div>
        {selected&&!readOnly&&!disabled&&<>
            {portalTarget&&portalLayout&&createPortal(
                <div data-text-controls="true" data-design-toolbar="true" className="design-text-local-controls" style={{top:portalLayout.top+"px",left:portalLayout.left+"px",width:portalLayout.width+"px",height:portalLayout.height+"px"}}>
                    <PreviewTextSettings layer={layer} assignments={[frameValue]} onChange={change} fonts={installedTextFonts()} bar={portalLayout.bar} menu={portalLayout.menu} open={fontOpen} onOpen={setFontOpen} onPopupChange={setColorPopup} onClose={()=>{setFontOpen(false);setFocusRequest(n=>n+1);}} onCommand={remove}/>
                </div>,portalTarget)}
            {previewTarget&&controls&&createPortal(<div data-text-controls="true" data-design-toolbar="true" className="design-text-box-actions" style={{position:"absolute",left:controls.actions.left+"px",top:controls.actions.top+"px",width:"68px",height:"22px"}}>
                <SidebarButton title="Apply text to draft" aria-label="Apply text edit" onClick={accept}>✓</SidebarButton>
                <SidebarButton title="Delete text" aria-label="Delete text" onClick={remove}>⌫</SidebarButton>
                <SidebarButton title="Discard text edit" aria-label="Discard text edit" onClick={discard}>×</SidebarButton>
            </div>,previewTarget)}
            {["nw","n","ne","e","se","s","sw","w"].map(handle=><div key={handle} data-text-resize={handle} className={"design-text-handle handle-"+handle} style={{...(handle.includes("s")?{top:visibleHeight-4+"px",bottom:"auto"}:{}),...(handle.includes("e")?{left:visibleWidth-4+"px",right:"auto"}:{}),...(handle==="w"||handle==="e"?{top:visibleHeight/2-4+"px",marginTop:0}:{}),...(handle==="n"||handle==="s"?{left:visibleWidth/2-4+"px",marginLeft:0}:{})}} title="Drag to resize text box"/>)}
        </>}
    </div>;
}

function AlignmentIcon({align}) {
    return <span className="design-type-align-icon" aria-hidden="true">{[12,8,12,8].map((w,i)=>
        <span key={i} style={{width:w+"px",left:(align==="right"?14-w:align==="center"?(16-w)/2:2)+"px",top:(4+i*3)+"px"}}/>
    )}</span>;
}
export function PreviewTextSettings({layer, assignments, disabled, onChange, fonts=[], onCommand,bar,menu,open=false,onOpen=()=>{},onClose=()=>{},onPopupChange=()=>{}}) {
    const [query,setQuery]=useState(""),[colorOpen,setColorOpen]=useState(false);
    if(!layer)return null;
    const value=textDraftValue(layer,assignments),preset={...layer.previewStyle,...value.preset};
    const font=preset.fontFamily||layer.fontFamily||"",face=fonts.find(f=>f.id===font);
    const update=(patch,refocus=true)=>onChange({...value,preset:{...preset,...patch}},refocus);
    const color=preset.color||layer.color||{red:0,green:0,blue:0},hex="#"+[color.red,color.green,color.blue].map(n=>Math.round(n).toString(16).padStart(2,"0")).join("");
    const setColor=value=>{if(/^#[0-9a-f]{6}$/i.test(value))update({color:{red:parseInt(value.slice(1,3),16),green:parseInt(value.slice(3,5),16),blue:parseInt(value.slice(5,7),16)}},false);};
    const matches=fonts.filter(f=>(f.family+" "+f.style).toLowerCase().includes(query.toLowerCase())).slice(0,60);
    return <div data-design-toolbar="true" className="design-local-type-controls-frame">
        <div className="design-local-type-bar" style={bar?{position:"absolute",left:bar.left+"px",top:bar.top+"px",width:bar.width+"px",height:bar.height+"px"}:undefined}>
            <SidebarButton className="design-local-font" aria-label="Text font" title={face?face.family+" · "+face.style:font} disabled={disabled||!fonts.length} onClick={()=>{setQuery("");setColorOpen(false);onPopupChange(false);open?onClose():onOpen(true);}}>{face?.family||font||"Font"} ▾</SidebarButton>
            <input className="design-type-font-size" aria-label="Font size in pixels" title="Font size (px)" type="number" min="0.1" max="1000" step="1" value={Math.round((preset.fontSize||layer.fontSize||48)*100)/100} onChange={e=>{const n=Number(e.target.value);if(n>0&&n<=1000)update({fontSize:n},false);}}/>
            <span className="design-type-unit">px</span><span className="design-type-divider"/>
            <SidebarButton className="design-local-type-button" title="Text color" aria-label="Text color" onClick={()=>{setColorOpen(!colorOpen);onPopupChange(!colorOpen);onOpen(false);}}><span className="design-type-color-dot" style={{backgroundColor:hex}}/></SidebarButton>
            <span className="design-type-divider"/>
            {[["fauxBold","B","Bold"],["fauxItalic","I","Italic"],["underline","U","Underline"]].map(([key,label,title])=><SidebarButton key={key} className={"design-local-type-button design-type-"+key} title={title} aria-label={title} aria-pressed={!!preset[key]} onClick={()=>update({[key]:!preset[key]})}>{label}</SidebarButton>)}
            <span className="design-type-divider"/>
            {["left","center","right"].map(align=><SidebarButton key={align} className="design-local-type-button" disabled={disabled}
                title={"Align "+align} aria-label={"Align "+align} aria-pressed={(preset.alignment||"left")===align} onClick={()=>update({alignment:align})}><AlignmentIcon align={align}/></SidebarButton>)}

        </div>
        {colorOpen&&<div className="design-type-color-menu" style={{position:"absolute",top:"36px",left:"180px"}}>
            <input aria-label="Text color hex" defaultValue={hex} onChange={e=>setColor(e.target.value)} maxLength={7}/>
            {["#000000","#ffffff","#d94444","#285fbc","#8061d5","#bd9048"].map(c=><SidebarButton key={c} title={c} onClick={()=>{setColor(c);setColorOpen(false);onPopupChange(false);}}><span style={{backgroundColor:c}}/></SidebarButton>)}
        </div>}
        {open&&<div className="design-local-font-menu" style={menu?{left:menu.left+"px",top:menu.top+"px",width:menu.width+"px",height:menu.height+"px"}:undefined} onKeyDown={e=>{e.stopPropagation();if(e.key==="Escape"){e.preventDefault();onClose();}}}>
            <div className="design-local-font-search album-search"><ToolbarIcon kind="Search"/><input aria-label="Search fonts" placeholder="Search fonts…" value={query} onChange={e=>setQuery(e.target.value)}/></div>
            <div className="design-local-font-list">{matches.map(f=><SidebarButton key={f.id} title={f.family+" · "+f.style} aria-pressed={font===f.id} onClick={()=>{update({fontFamily:f.id});onClose();}}>{f.family} · {f.style}</SidebarButton>)}{!matches.length&&<span>No fonts found</span>}</div>
        </div>}
    </div>;
}
