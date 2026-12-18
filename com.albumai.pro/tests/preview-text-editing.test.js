import {inlineTextKey,inlineTextInput} from "../src/components/InlineTextKeys";
import {textOverlayPosition} from "../src/components/TextOverlayLayout";
import {bindPreviewTextInteractions,textAtPoint,ownsPreviewTextGesture} from "../src/components/PreviewTextInteractions";
import InlineTypeEditor, {caretAtPoint,bindInlineInput,focusInlineInput,prepareInlineInput} from "../src/components/InlineTypeEditor";
import assert from "assert";
import React from "react";
import ReactDOMServer from "react-dom/server";
import {captureTextPreview,previewTextCandidates} from "../src/services/TextPreviewCapture";
import {textDraftValue,textDraftPosition,textControlsPortalLayout,PreviewTextLayer} from "../src/components/PreviewTextEditor";
import {normalizeTypographyAssignmentIntent} from "../src/typography/TypographyAssignmentIntent";
import PhotoshopTypographyAdapter from "../src/typography/PhotoshopTypographyAdapter";
import {resizeTextBox,newTextAssignment,previewTextLayers,textPointScale,scopedTextChange} from "../src/components/TextToolModel";
import {createTypographyInventory,createTypographyPlan} from "../src/typography/TypographyPlan";
import {PreviewTextSettings} from "../src/components/PreviewTextEditor";
import ProjectExecutor from "../src/project/ProjectExecutor";
import {createAlbumSheetRenderRequest} from "../src/project/AlbumSheetRenderBridge";
let count=0;
function check(value,label){assert(value,label);count++;}
async function run(){
    const focusEvents=[];
    focusInlineInput({focus:()=>focusEvents.push("focus"),set selectionStart(value){focusEvents.push("start:"+value);},set selectionEnd(value){focusEvents.push("end:"+value);}}, {start:0,end:7});
    check(focusEvents.join(",")==="focus,start:0,end:7","typing proxy focuses and selects synchronously before another host keystroke can arrive");
    let nativeBuffer="Discarded draft",bufferWrites=0;
    const preparedNode={get value(){return nativeBuffer;},set value(value){nativeBuffer=value;bufferWrites++;}};
    check(prepareInlineInput(preparedNode,"Saved title")==="Saved title"&&bufferWrites===1,"idle native typing buffer synchronizes when Reject restores different text");
    prepareInlineInput(preparedNode,"Saved title");
    check(bufferWrites===1,"activation does not rewrite an already prepared native typing buffer");
    let typing={text:"Type here",start:2,end:2};
    typing=inlineTextKey(typing.text,typing,{key:"Backspace"});
    check(typing.text==="Tpe here"&&typing.start===1,"Backspace uses the visible caret even when native selection differs");
    typing=inlineTextKey(typing.text,typing,{key:"ArrowRight"});
    typing=inlineTextKey(typing.text,typing,{key:"Backspace"});
    check(typing.text==="Te here","right arrow moves deletion to the next character");
    typing=inlineTextKey(typing.text,typing,{key:"x"});
    check(typing.text==="Txe here","typing inserts at the edited caret");
    check(inlineTextKey("A😀B",{start:3,end:3},{key:"Backspace"}).text==="AB","Backspace deletes one whole grapheme");
    check(inlineTextKey("Title",{start:0,end:5},{key:"Backspace"}).text==="","selected title can be cleared entirely");
    check(inlineTextKey("Title",{start:2,end:2},{key:"Enter"}).text==="Ti\ntle","Enter inserts a newline without ending the editor");
    const typed=inlineTextInput("Type here","Type herex",{start:2,end:2});
    check(typed.text==="Tyxpe here"&&typed.start===3,"native typing after a font focus change follows the visible caret");
    const pasted=inlineTextInput("Title","Wedding",{start:0,end:5});
    check(pasted.text==="Wedding"&&pasted.start===7,"paste can replace all selected text");
    let stream={text:"",start:0,end:0},nativeBefore="";
    for(const value of ["H","e","el","ell","ello","ello\n","ello\nW","ello\nWo","ello\nWor","ello\nWorl","ello\nWorld"]){
        stream=inlineTextInput(stream.text,value,stream,nativeBefore);nativeBefore=value;
    }
    check(stream.text==="Hello\nWorld","native replacements and rapid input do not duplicate letters in the logical text");
    let echo={text:"Wedding",start:7,end:7},echoBefore="Wedding";
    for(const nativeAfter of ["Wedding ","Wedding  "]) {
        echo=inlineTextKey(echo.text,echo,{key:" "});
        echo=inlineTextInput(echo.text,nativeAfter,echo,echoBefore," ");echoBefore=nativeAfter;
    }
    check(echo.text==="Wedding  "&&echo.start===9,"repeated Space keydown/input echoes produce exactly the spaces typed");
    check(inlineTextInput("a","a",{start:1,end:1},"","a").text==="a","printable keydown followed by matching native input does not duplicate the character");
    check(inlineTextInput("a","b",{start:1,end:1},"","a").text==="ab","a different next native character is preserved while a previous key echo is pending");
    check(inlineTextInput("a","ab",{start:1,end:1},"","a").text==="ab","coalesced native input removes only its matching key echo and keeps the following character");
    check(inlineTextInput("a","apple",{start:1,end:1},"","a",{inputType:"insertFromPaste"}).text==="aapple","paste beginning with a pending key is not mistaken for a native echo");
    check(inlineTextInput("a","a",{start:1,end:1},"","a",{isComposing:true}).text==="aa","composition input remains independent of a pending printable key");
    check(inlineTextInput("a","x",{start:1,end:1},"longer native field"," ").text==="ax","shorter native replacements are not discarded merely because a different key is pending");
    check(inlineTextKey("Hello\nWorld",{start:11,end:11},{key:"ArrowUp"}).start===5,"multiline navigation preserves column");
    const frame={width:600,height:400},popup={width:220,height:206};
    const intersects=(p,size,r)=>p.left<r.left+r.width&&p.left+size.width>r.left&&p.top<r.top+r.height&&p.top+size.height>r.top;
    for(const anchor of [{left:20,top:20,width:100,height:35},{left:450,top:330,width:120,height:40},{left:240,top:190,width:120,height:40}]) {
        const p=textOverlayPosition(anchor,[],frame,popup);
        check(!intersects(p,popup,anchor),"font picker does not cover selected text near canvas edges or centre");
        check(p.left>=0&&p.top>=0&&p.left+220<=600&&p.top+206<=400,"font picker stays inside preview");
    }
    const title={left:100,top:50,width:200,height:35},caption={left:100,top:100,width:100,height:25};
    const bar=textOverlayPosition(caption,[title],frame,{width:220,height:26});
    check(!intersects(bar,{width:220,height:26},title)&&!intersects(bar,{width:220,height:26},caption),"caption toolbar avoids neighbouring title as well as the edited caption");
    for(const menu of [{left:60,top:32,width:220,height:180},{left:60,top:276,width:220,height:180}]) {
        const layout={bar:{left:60,top:244,width:220,height:26},menu};
        const closed=textControlsPortalLayout(layout,false),open=textControlsPortalLayout(layout,true);
        check(closed.left+closed.bar.left===open.left+open.bar.left,"opening the font picker preserves the toolbar's preview-frame x position");
        check(closed.top+closed.bar.top===open.top+open.bar.top,"opening an upward or downward picker preserves the toolbar's preview-frame y position");
        for(const key of ["bar","menu"]) {
            const child=open[key];
            check(child.left>=0&&child.top>=0&&child.left+child.width<=open.width&&child.top+child.height<=open.height,
                "portal wrapper fully contains the "+key+" native hit area when the picker opens above or below");
        }
    }
    const measure=t=>Array.from(t).length*10;
    check(caretAtPoint("Hello",16,0,20,measure)===2,"click chooses an inline caret without a form box");
    check(caretAtPoint("One\nTwo",12,25,20,measure)===5,"multiline caret chooses the clicked line");
    check(caretAtPoint("Hi",44,0,20,measure,"center",100)===0,"centred text caret accounts for alignment");
    check([0,2].includes(caretAtPoint("😀x",6,0,20,measure)),"caret does not split a surrogate pair");
    const inline=ReactDOMServer.renderToStaticMarkup(<InlineTypeEditor text="Our wedding" onText={()=>{}} onCommit={()=>{}} onCancel={()=>{}}/>);
    check(inline.includes("design-type-caret")&&inline.includes("design-type-input-proxy")&&inline.includes("Our wedding"),"inline editor separates visible glyphs/caret from native keyboard input");
    const prepared=ReactDOMServer.renderToStaticMarkup(<InlineTypeEditor active={false} text="Prepared title"/>);
    check(prepared.includes("design-type-input-proxy")&&!prepared.includes("design-type-visible")&&!prepared.includes("design-type-measure")&&!prepared.includes("data-inline-type"),"idle preview prepares its native keyboard view without painting text or owning pointer gestures");
    const spreadScope={current:"project:spread-a"}, editsA=[], editsB=[];
    const editA=scopedTextChange("project:spread-a",spreadScope,value=>editsA.push(value));
    const editB=scopedTextChange("project:spread-b",spreadScope,value=>editsB.push(value));
    editA({layerId:4,text:"Only A"});
    spreadScope.current="project:spread-b";
    check(editA({layerId:4,text:"Late blur"})===false,"old spread blur cannot commit after navigating to another spread with the same layer ID");
    editB({layerId:4,text:"Only B"});
    check(editsA.length===1&&editsB.length===1&&editsA[0].text==="Only A"&&editsB[0].text==="Only B","same template text layer remains isolated per spread");
    const created=newTextAssignment({x:.2,y:.3},{fontFamily:"TestPS",fontSize:80,fauxBold:true,tracking:40,leading:90,underline:true},"New title");
    const normalized=normalizeTypographyAssignmentIntent(created);
    check(normalized?.create && normalized.preset.tracking===40,"new text retains identity and character styles");
    check(!normalizeTypographyAssignmentIntent({...created,layerId:7}),"creation cannot target an existing numeric layer ID");
    check(!normalizeTypographyAssignmentIntent({...created,preset:{tracking:1001}}),"tracking is bounded");
    check(!normalizeTypographyAssignmentIntent({...created,preset:{fauxBold:"yes"}}),"style flags reject invalid values");
    const createPlan=createTypographyPlan({templateId:"text",inventory:createTypographyInventory([]),assignments:[created]});
    check(createPlan.state==="READY","text-free templates accept explicit creation");
    check(createTypographyPlan({templateId:"text",inventory:createTypographyInventory([]),assignments:[{...created,create:undefined}]}).state==="BLOCKED","missing existing targets still fail closed");
    const basePreview={width:1000,height:500,resolution:300,aspect:2};
    const synthetic=previewTextLayers(basePreview,[created]);
    check(synthetic.length===1&&synthetic[0].x===.2,"text-free preview immediately shows a new draft");
    check(!previewTextLayers(basePreview,[{...created,hidden:true}]).length,"removed new text is hidden without rendering");
    const captured={...basePreview,textPreview:{...basePreview,layers:[{...synthetic[0],spriteSrc:"GLYPHS"}]}};
    check(previewTextLayers(captured,[created]).length===1,"rendered managed text is not duplicated");
    check(!previewTextLayers(captured,[]).length,"rejecting creation removes its cached glyph overlay");
    const sizeMarkup=ReactDOMServer.renderToStaticMarkup(<PreviewTextLayer layer={synthetic[0]} metadata={basePreview} assignments={[created]} readOnly/>);
    check(sizeMarkup.includes("font-size:8px"),"initial preview scale 0.1 is applied once to 80 document pixels without multiplying by ppi");
    check([72,200,300].every(resolution=>textPointScale({resolution})===1),"cached text size remains document pixels at every document resolution");
    check(Math.abs(45.36*textPointScale({resolution:200})*.2-9.072)<1e-9,"45.36 document-pixel text at 200ppi becomes 9.072 CSS pixels in a 20% preview");
    const otherResolution=previewTextLayers({...basePreview,resolution:72},[created])[0];
    check(otherResolution.width===synthetic[0].width&&otherResolution.height===synthetic[0].height,"draft text bounds use document pixels and do not change when only ppi metadata changes");
    const controls=ReactDOMServer.renderToStaticMarkup(<PreviewTextSettings layer={synthetic[0]} metadata={basePreview} assignments={[created]}
        fonts={[{id:"TestPS",family:"Test family",style:"Regular"}]} />);
    check(!controls.includes("Character")&&!controls.includes("Paragraph")&&controls.includes("design-local-type-bar"),"type controls are local and compact, without an inspector form");
    check(controls.includes("Text font")&&controls.includes("Test family")&&controls.includes("Align center")&&controls.includes("Font size in pixels")&&controls.includes("Bold")&&controls.includes("Text color"),"top toolbar exposes font, size, color, emphasis and alignment");
    const extended={...created,preset:{...created.preset,horizontalScale:120,verticalScale:90,baselineShift:3,leftIndent:12,rightIndent:5,firstLineIndent:4,spaceBefore:8,spaceAfter:10,hyphenation:true,ligatures:true}};
    const framed={...created,textBox:{width:.4,height:.2}};
    check(normalizeTypographyAssignmentIntent(framed)?.textBox.width===.4,"text frame persists independently of font size");
    for(const textBox of [{width:0,height:.2},{width:1.1,height:.2},{width:.2,height:NaN},{width:.2,height:.2,extra:1}])
        check(!normalizeTypographyAssignmentIntent({...created,textBox}),"invalid text frames fail before native mutation");
    check(normalizeTypographyAssignmentIntent(extended)?.preset.leftIndent===12,"character and paragraph options persist in the validated draft");
    check(!normalizeTypographyAssignmentIntent({...created,preset:{horizontalScale:0}}),"zero-width type scale is rejected");
    check(!normalizeTypographyAssignmentIntent({...created,preset:{spaceAfter:-1}}),"negative paragraph spacing is rejected");
    let creates=0,rollbacks=[],translation;
    const native={id:91,name:"",visible:true,bounds:{left:0,top:0,right:100,bottom:40},textItem:{contents:"",characterStyle:{},paragraphStyle:{}},translate:async(x,y)=>{translation=[x._value,y._value];}};
    const hostDoc={id:99,width:1000,height:500,layers:[],createTextLayer:async options=>{creates++;native.name=options.name;hostDoc.layers=[native];return native;}};
    const createAdapter=new PhotoshopTypographyAdapter({documentManager:{byId:()=>hostDoc,activeId:99},layerManager:{scan(){},byId(){return null;}},
        fontCatalog:{hasExact:async font=>font==="TestPS"},executeModal:{run:async fn=>fn({hostControl:{suspendHistory:async()=>1,resumeHistory:async(id,commit)=>rollbacks.push(commit)}})},
        photoshopApp:{SolidColor:class {constructor(){this.rgb={};}}},photoshopConstants:{Justification:{LEFT:"left"},Underline:{LEFTINVERTICAL:"underline",NONE:"none"}}});
    const appliedNew=await createAdapter.execute({plan:{...createPlan,steps:[extended]},expectedDocumentId:99});
    check(appliedNew.status==="SUCCESS"&&creates===1&&native.textItem.contents==="New title","Apply creates a real Photoshop text layer in one transaction");
    check(native.textItem.characterStyle.horizontalScale===120&&native.textItem.paragraphStyle.leftIndent===12&&native.textItem.paragraphStyle.hyphenation===true,"Apply writes character and paragraph changes to the correct Photoshop properties");
    check(translation[0]===200&&translation[1]===150&&native.textItem.characterStyle.tracking===40,"new text uses document-relative placement and character style");
    check(hostDoc.activeLayers[0].id===91&&rollbacks[0]===true,"logical draft IDs resolve to the new native layer identity");
    let descriptor={transform:{xx:2,xy:0,yx:0,yy:2},textShape:[{char:{_value:"box"},bounds:{left:0,top:0,right:100,bottom:50}}]};
    native.textItem.isParagraphText=false;
    native.textItem.convertToParagraphText=async()=>{native.textItem.isParagraphText=true;};
    createAdapter.photoshopAction={batchPlay:async commands=>commands.map(command=>{
        if(command._obj==="get")return {textKey:descriptor};
        check(command._target[0]._ref==="layer"&&command._target[0]._id===91&&command._target[1]._id===99,"native text frame update targets exact layer and document");
        descriptor={...descriptor,textShape:command.to.textShape};return {};
    })};
    await createAdapter.applyTextStep({layerId:91,text:"New title",textBox:{width:.3,height:.2},placement:{x:.2,y:.3},layer:{photoshopLayer:native}},
        {width:1000,height:500},hostDoc);
    check(native.textItem.isParagraphText&&descriptor.textShape[0].bounds.right===150,"point text converts to a paragraph frame with scale-aware width");
    check(descriptor.textShape[0].bounds.bottom===50,"height is applied independently of font size");
    check(native.textItem.textClickPoint.x===200&&native.textItem.textClickPoint.y===150,"frame position uses paragraph origin rather than glyph alignment");
    const missing=await createAdapter.execute({plan:{...createPlan,steps:[{...created,preset:{fontFamily:"Missing"}}]},expectedDocumentId:99});
    check(missing.status==="FAILED"&&creates===1,"unavailable fonts fail before creating a layer");
    const originalCreate=hostDoc.createTextLayer;delete hostDoc.createTextLayer;
    check((await createAdapter.execute({plan:createPlan,expectedDocumentId:99})).status==="FAILED","unsupported Photoshop hosts fail before mutation");
    hostDoc.createTextLayer=originalCreate;
    native.translate=async()=>{throw Error("rejected placement");};
    check((await createAdapter.execute({plan:createPlan,expectedDocumentId:99})).status==="FAILED"&&rollbacks.at(-1)===false,"failed creation placement rolls back the history transaction");
    const assignment={layerId:7,role:"TITLE",text:"Our day",placement:{x:.25,y:.4}};
    check(normalizeTypographyAssignmentIntent(assignment)?.placement.x===.25,"free text placement is persisted");
    for(const placement of [{x:NaN,y:0},{x:-1,y:0},{x:0,y:2},{x:.2,y:.3,anchor:"TOP_LEFT"},{x:.2}])
        check(!normalizeTypographyAssignmentIntent({...assignment,placement}),"malformed placement is rejected");
    const adapter=Object.create(PhotoshopTypographyAdapter.prototype);
    assert.deepStrictEqual(adapter.placementTarget({left:0,top:0,right:100,bottom:50},{width:1000,height:500},{x:.25,y:.4}),{left:250,top:200});count++;
    check(adapter.placementTarget({left:0,top:0,right:100,bottom:50},{width:1000,height:500},{anchor:"TOP_LEFT"}).left===24,"legacy anchor placement remains available");
    const layer={layerId:7,layerName:"Heading",textContent:"Original",x:.1,y:.1,width:.3,height:.1,fontSize:20,spriteSrc:"data:image/png;base64,GLYPHS"};
    check(textDraftValue(layer,[]).text==="Original","unmodified text uses PSD contents");
    check(textDraftValue(layer,[assignment]).text==="Our day","existing assignments restored");
    assert.deepStrictEqual(textDraftPosition(layer,assignment),{x:.25,y:.4});count++;
    const original=ReactDOMServer.renderToStaticMarkup(<PreviewTextLayer layer={layer} metadata={{width:1000,resolution:72}} assignments={[]} readOnly/>);
    check(original.includes("GLYPHS")&&!original.includes("design-text-glyphs"),"unchanged styled glyphs retain original Photoshop pixels");
    const changed=ReactDOMServer.renderToStaticMarkup(<PreviewTextLayer layer={layer} metadata={{width:1000,resolution:72}} assignments={[assignment]} readOnly/>);
    check(changed.includes("Our day")&&!changed.includes("GLYPHS")&&changed.includes("left:25%"),"draft replaces old glyphs and uses moved bounds");
    function target(){const listeners={};return {listeners,addEventListener:(name,fn)=>listeners[name]=fn,removeEventListener:name=>delete listeners[name]};}
    const keyboard=target();keyboard.value="Typed text";let keyboardCommits=[],keyboardCancel=0;
    const releaseKeyboard=bindInlineInput(keyboard,{text:()=>{},commit:v=>keyboardCommits.push(v),cancel:()=>keyboardCancel++});
    keyboard.listeners.keydown({key:"Enter",metaKey:true,stopPropagation(){},preventDefault(){}});
    keyboard.listeners.blur();
    check(keyboardCommits.length===1&&keyboardCommits[0]==="Typed text","native Cmd Enter and blur commit once using current input text");
    releaseKeyboard();
    const releaseCancel=bindInlineInput(keyboard,{text:()=>{},commit:v=>keyboardCommits.push(v),cancel:()=>keyboardCancel++});
    keyboard.listeners.keydown({key:"Escape",stopPropagation(){},preventDefault(){}});keyboard.listeners.blur();
    check(keyboardCancel===1&&keyboardCommits.length===1,"native Escape cancels without committing on blur");releaseCancel();
    const doc=target();doc.defaultView=target();const element=target();element.ownerDocument=doc;
    element.parentElement={getBoundingClientRect:()=>({width:1000,height:500})};
    let selected=0,moves=[],live=null,taps=0;
    const hitRoot=target();hitRoot.ownerDocument=doc;
    hitRoot.getBoundingClientRect=()=>({left:20,top:30,width:1000,height:500});
    const gestures=[];let hitState={scope:"one",layers:[layer],assignments:[],textTool:true,
        select:id=>gestures.push(["select",id]),edit:id=>gestures.push(["edit",id]),add:p=>gestures.push(["add",p]),
        change:v=>gestures.push(["change",v]),live:v=>gestures.push(["live",v])};
    const stopHit=bindPreviewTextInteractions(hitRoot,()=>hitState);
    const hitEvent=(x,y)=>({button:0,clientX:x,clientY:y,target:{closest:()=>null},stopPropagation(){},preventDefault(){}});
    check(textAtPoint([layer],[],hitRoot.getBoundingClientRect(),150,100)===layer,"composite hit resolves existing text from spread coordinates");
    check(ownsPreviewTextGesture(hitRoot,hitEvent(150,100))&&!ownsPreviewTextGesture(hitRoot,hitEvent(0,0)),"photo coordinator yields only within text preview");
    hitRoot.listeners.mousedown(hitEvent(150,100));doc.listeners.mouseup(hitEvent(150,100));
    check(gestures.filter(g=>g[0]==="edit").length===1,"composite click selects and starts editing once");
    hitRoot.listeners.mousedown(hitEvent(150,100));doc.listeners.mousemove(hitEvent(250,150));doc.listeners.mouseup(hitEvent(250,150));
    check(gestures.filter(g=>g[0]==="change").length===1&&gestures.filter(g=>g[0]==="edit").length===1,"text drag commits once without starting editor");
    check(gestures.some(g=>g[0]==="live"&&g[1]?.x===.2),"drag updates temporary position before commit");
    let blockedControl=false;const controlClick={...hitEvent(250,150),target:{closest:()=>({})},preventDefault(){blockedControl=true;}};
    hitRoot.listeners.click(controlClick);
    check(!blockedControl,"text controls accept the first click after a drag with no synthesized click");
    hitRoot.listeners.mousedown(hitEvent(700,300));doc.listeners.mouseup(hitEvent(700,300));
    check(gestures.filter(g=>g[0]==="add").length===1,"Type click on blank preview adds once");
    hitRoot.listeners.mousedown(hitEvent(150,100));doc.listeners.mousemove(hitEvent(250,150));doc.listeners.keydown({key:"Escape"});doc.listeners.mouseup(hitEvent(250,150));
    check(gestures.filter(g=>g[0]==="change").length===1,"Escape cancels temporary text movement");
    hitState={...hitState,textTool:false};
    check(!ownsPreviewTextGesture(hitRoot,hitEvent(700,300))&&ownsPreviewTextGesture(hitRoot,hitEvent(150,100)),"Move keeps photo gestures outside text bounds");
    hitState={...hitState,regions:[{x:.1,y:.1,width:.2,height:.2}]};
    const beforeBlank=gestures.filter(g=>g[0]==="add").length;
    hitRoot.listeners.mousedown(hitEvent(700,300));doc.listeners.mouseup(hitEvent(700,300));
    check(gestures.filter(g=>g[0]==="add").length===beforeBlank&&!ownsPreviewTextGesture(hitRoot,hitEvent(700,300)),"blank canvas outside slots never creates text without Type tool");
    stopHit();check(!ownsPreviewTextGesture(hitRoot,hitEvent(150,100)),"unmounted text preview releases gesture ownership");
    for(const handle of ["nw","n","ne","e","se","s","sw","w"]){
        const resized=resizeTextBox({handle,width:100,height:40,position:{x:.2,y:.3},box:{width:1000,height:500},fontSize:50,value:assignment},handle.includes("w")?-20:20,handle.includes("n")?-8:8);
        check(Math.abs(resized.value.preset.fontSize-60)<.01&&resized.value.text===assignment.text,"resize "+handle+" scales type without replacing text");
        check(Math.abs(resized.width/resized.height-2.5)<.001,"resize "+handle+" preserves type proportions");
    }
    const textLayer={id:7,name:"Heading",kind:"text",visible:true,locked:false,bounds:{left:0,top:0,right:4,bottom:2},textItem:{contents:"Hello",characterStyle:{font:"Test",size:12},paragraphStyle:{justification:"left"}}};
    const photo={id:9,kind:"smartObject",visible:true},document={id:41,width:1400,height:700,resolution:72,layers:[textLayer,photo]};
    const candidates=[{...layer,bounds:textLayer.bounds,visible:true,locked:false}];
    check(previewTextCandidates(document,candidates).length===1,"topmost editable text is separated");
    check(previewTextCandidates({...document,layers:[photo,textLayer]},candidates).length===0,"text below photos safely falls back instead of changing stacking order");
    let disposed=0,hiddenDuringBackground=false;
    const api={getPixels:async options=>{
        if(!options.layerID)hiddenDuringBackground=!textLayer.visible;
        return {sourceBounds:options.sourceBounds,imageData:{width:4,height:2,components:4,getData:async()=>new Uint8Array(32).fill(255),dispose:()=>disposed++}};
    },encodeImageData:async()=>"CLEAN"};
    const text=await captureTextPreview(api,document,async()=>{check(!textLayer.visible,"brush covers omit text glyphs");return {9:"mask"};});
    check(text.layers.length===1&&text.src.endsWith("CLEAN")&&text.layers[0].spriteSrc.startsWith("data:image/png;base64,iVBOR"),"text capture produces clean background and transparent PNG glyphs");
    check(textLayer.visible&&hiddenDuringBackground&&disposed===2,"capture restores layer visibility and releases images");
    await assert.rejects(captureTextPreview(api,document,async()=>{throw Error("cover failed");}),/cover failed/);
    check(textLayer.visible,"failed capture also restores original text visibility");
    const request=createAlbumSheetRenderRequest({projectId:"text-project",sheetId:"sheet",selectedPhotoIds:["unrelated"],
        album:{schemaVersion:1,sheets:[{id:"sheet",templateId:"template",slots:[],typographyAssignments:[assignment]}]},
        registry:[{id:"template",registrationOrder:0,validationState:"READY",validationSchemaVersion:1}]});
    check(request.accepted&&request.request.selectedPhotoIds.length===0,"text-only request ignores selected library photos");
    const forbidden=()=>{throw Error("text-only render must not place photos");};
    let applied=null;
    const executor=new ProjectExecutor({templateRegistry:{register(){}},photoPlacementEngine:{plan:forbidden},placementExecutionPlanBuilder:{build:forbidden},replacementBatchExecutor:{execute:forbidden},
        manualTypographyWorkflow:{execute:async args=>{applied=args.assignments;return {status:"SUCCESS"};}}});
    executor.activateContext=async()=>{};
    const result=await executor.executeTemplate({project:{},photos:[{id:"unrelated",selected:true}],template:{id:41,name:"Text.psd",smartObjects:[]},autoSaveEnabled:false,exportEnabled:false,
        sheetContext:{sheetId:"sheet",sheetLabel:"Text",sheetOrder:0,slots:[],typographyAssignments:[assignment]}});
    check(result.status==="COMPLETED"&&applied[0].text==="Our day","text-only render executes typography without photo placement");
    const queue=await executor.execute({project:{},photos:[{id:"unrelated",selected:true}],selectedPhotoIds:[],templates:[{id:41,name:"Text.psd",smartObjects:[]}],
        autoSaveEnabled:false,exportEnabled:false,sheetContext:{sheetId:"sheet",sheetLabel:"Text",sheetOrder:0,slots:[],typographyAssignments:[assignment]}});
    check(queue.status==="COMPLETED","text-only spread passes queue selection gates");
    console.info(`Preview text editing PASS — ${count} checks`);
}
run().catch(error=>{console.error(error);process.exitCode=1;});
