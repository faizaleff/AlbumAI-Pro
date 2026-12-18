import assert from 'assert';
import {normalizeSlotLayout,layoutRegions,changeSlotFrame,restorePsdSlotFrames,setSlotFrame} from '../src/project/SlotLayout';
import {inspectAlbum,applyAlbumSheetMutation,AlbumSheetMutationIntent,createAlbumSheetHistory,applyAlbumSheetHistoryMutation,undoAlbumSheetHistory} from '../src/project/AlbumSheetSchema';
import {applySlotLayout} from '../src/services/ApplySlotLayout';


const original={id:12,x:.2,y:.2,width:.3,height:.4};
assert.deepStrictEqual(changeSlotFrame(original,'move',2,-2),{...original,x:.7,y:0});
const resized=changeSlotFrame(original,'se',.15,.1);
assert(Math.abs(resized.width-.45)<1e-9&&Math.abs(resized.height-.5)<1e-9);
assert(changeSlotFrame(original,'nw',1,1).width>=.00999);
assert.deepStrictEqual(original,{id:12,x:.2,y:.2,width:.3,height:.4});
const otherPsdFrames = [13,14,15,16].map(id => ({...original,id}));
const marked = {...resized,id:13,hidden:true,order:2};
const deliberate = [{...resized,id:14,orientationEdited:true},{...resized,id:15,locked:true},
    {id:16,deleted:true},{...resized,id:'custom',added:true}];
const restored = restorePsdSlotFrames([resized,marked,...deliberate],[original,...otherPsdFrames]);
assert.deepStrictEqual(restored,[{...original,id:13,hidden:true,order:2},...deliberate]);
assert.strictEqual(restorePsdSlotFrames(restored,[original,...otherPsdFrames]),restored);
for(const value of [[{id:12,x:NaN,y:0,width:.3,height:.3}],[{id:12,x:.9,y:0,width:.3,height:.3}],[{id:12,deleted:true},{id:12,deleted:true}]])assert.throws(()=>normalizeSlotLayout(value));
const layout=setSlotFrame([{id:'13',deleted:true}],{...resized});
const added=setSlotFrame(layout,{id:'slot-new',added:true,x:.1,y:.1,width:.2,height:.2});
assert.deepStrictEqual(layoutRegions([original,{id:13,x:0,y:0,width:.1,height:.1}],added).map(r=>String(r.id)),['12','slot-new']);
const album=inspectAlbum({schemaVersion:1,sheets:[{id:'one',templateId:'template',slots:[{slotId:12,photoId:'p'}],slotLayout:added},{id:'two',templateId:'template'}]});
assert(album.valid);assert.deepStrictEqual(album.album.sheets[0].slotLayout,normalizeSlotLayout(added));
assert(!album.album.sheets[1].slotLayout);
const copied=applyAlbumSheetMutation(album.album,{intent:AlbumSheetMutationIntent.DUPLICATE,sheetId:'one',newSheetId:'copy'});
assert(copied.accepted);assert.deepStrictEqual(copied.album.sheets[1].slotLayout,album.album.sheets[0].slotLayout);assert.notStrictEqual(copied.album.sheets[1].slotLayout,album.album.sheets[0].slotLayout);
const history=createAlbumSheetHistory(album.album);
const deleted=applyAlbumSheetHistoryMutation(history,{intent:AlbumSheetMutationIntent.SET_SHEETS,sheets:album.album.sheets.map(s=>s.id==='one'?{...s,slots:[],slotLayout:[{id:'12',deleted:true},{id:'13',deleted:true}]}:s)});
assert(deleted.accepted);assert.deepStrictEqual(undoAlbumSheetHistory(deleted.history).history.present,history.present);
console.log('PASS slot layout: bounded move/resize, invalid geometry, add/delete, independent spreads, duplication and Undo');

async function nativeLayout() {
    const commands=[];

    const rect={id:12,name:'Slot',kind:'smartObject',visible:true,bounds:{left:200,top:100,right:500,bottom:300},
        async scale(w,h){assert.equal(doc.activeLayers[0],this,'transform must target the edited slot, not the slot left active by preview capture');this.bounds.right=this.bounds.left+300*w/100;this.bounds.bottom=this.bounds.top+200*h/100;},
        async translate(x,y){assert.equal(doc.activeLayers[0],this);for(const k of ['left','right'])this.bounds[k]+=x;for(const k of ['top','bottom'])this.bounds[k]+=y;}};
    const doc={id:901,width:1000,height:500,layers:[rect],activeLayers:[rect],selection:{async selectRectangle(b){this.b=b;},async selectEllipse(b){this.ellipse=b;},async selectPolygon(p){this.polygon=p;},async deselect(){}},
        async createLayer(){const layer={id:33,name:'New',kind:'smartObject',visible:true,bounds:{left:100,top:50,right:300,bottom:150}};this.layers.unshift(layer);this.activeLayers=[layer];return layer;}};
    try {
        doc.activeLayers=[{id:99,name:'Unrelated preview layer'}];
        const deps={host:{activeDocument:doc},modal:async fn=>fn(),anchor:"topLeft",actions:{batchPlay:async list=>{commands.push(...list);for(const c of list)if(c._obj==='select'&&c._target?.[0]?._ref==='layer')doc.activeLayers=[doc.layers.find(l=>l.id===c._target[0]._id)];return list.map(c=>c._obj==='get'?{hasUserMask:true}:{});}}};
        const template={id:901,document:{id:901},smartObjects:[{layerId:12}],name:'T'};
        const context={slots:[{slotId:12,photoId:'p'},{slotId:'slot-new',photoId:'q'}],slotLayout:[{id:12,x:.1,y:.2,width:.6,height:.2},{id:'slot-new',added:true,x:.1,y:.1,width:.2,height:.2}]};
        const result=await applySlotLayout(template,context,deps);
        assert.deepStrictEqual(rect.bounds,{left:100,top:100,right:700,bottom:200});
        assert.equal(result.sheetContext.slots[1].slotId,33);assert.equal(context.slots[1].slotId,'slot-new');
        assert.equal(template.smartObjects.length,1);
        assert(commands.some(c=>c._obj==='set'&&c.to?.userMaskLinked===true));
        assert(commands.some(c=>c._obj==='newPlacedLayer'));
        await applySlotLayout(template,{slots:[],slotLayout:[{id:12,deleted:true}]},deps);assert.equal(rect.visible,false);
        await applySlotLayout(template,{slots:[],slotLayout:[{id:'circle',added:true,shape:'ellipse',x:.2,y:.1,width:.3,height:.4}]},deps);
        assert.deepStrictEqual(doc.selection.ellipse,{left:200,top:50,right:500,bottom:250});
        await applySlotLayout(template,{slots:[],slotLayout:[{id:'path',added:true,shape:'freehand',points:[{x:0,y:0},{x:1,y:0},{x:0,y:1}],x:.2,y:.1,width:.3,height:.4}]},deps);
        assert.deepStrictEqual(doc.selection.polygon,[{x:200,y:50},{x:500,y:50},{x:200,y:250}]);
        await assert.rejects(()=>applySlotLayout({...template,document:{id:902}},context,deps),/document changed/);
        console.log('PASS native slot layout adapter: absolute transform, mask linking, new-slot ID mapping, deletion, source isolation and active-document guard');
    } finally {}
}
nativeLayout().catch(error=>{console.error(error);process.exitCode=1;});

// Exercise the real workspace callbacks without a browser or a live album.
import React from 'react';
import {DesignWorkspace} from '../src/components/SpreadCanvas';
import {PsdPreviews} from '../src/services/TemplateDocumentReader';
import {createAlbumSheetRenderRequest,validateAlbumSheetRenderRequest} from '../src/project/AlbumSheetRenderBridge';
const registry=[{id:'template',name:'T.psd',registrationOrder:0,validationState:'READY',validationSchemaVersion:1}];
const requestContext={projectId:'qa',sheetId:'one',registry,album:{schemaVersion:1,sheets:[{id:'one',templateId:'template',slots:[],slotLayout:[{id:'slot-new',added:true,x:.1,y:.1,width:.2,height:.2}]}]},selectedPhotoIds:['do-not-place']};
const request=createAlbumSheetRenderRequest(requestContext);
assert(request.accepted);assert.deepStrictEqual(request.request.selectedPhotoIds,[]);
assert(Object.isFrozen(request.request.sheet.slotLayout));
assert(!validateAlbumSheetRenderRequest(request.request,{...requestContext,album:{schemaVersion:1,sheets:[{...requestContext.album.sheets[0],slotLayout:[{id:'slot-new',added:true,x:.2,y:.1,width:.2,height:.2}]}]}}).accepted);
const dispatcher=React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher,previousDispatcher=dispatcher.current;
let cursor=0,state=[],drafts={};
const hooks={useRef(value){const i=cursor++;return state[i]||(state[i]={current:value});},useState(value){const i=cursor++;if(!(i in state))state[i]=typeof value==='function'?value():value;return[state[i],value=>{state[i]=typeof value==='function'?value(state[i]):value;}];},useMemo(fn){cursor++;return fn();},useCallback(fn){cursor++;return fn;},useEffect(){}};
const nodes=value=>Array.isArray(value)?value.flatMap(nodes):value&&typeof value==='object'?[value,...nodes(value.props?.children)]:[];
const sourceSheet={id:'workspace',templateId:'template',slots:[{slotId:12,photoId:'p',cropFocus:'center'}]};
const template={id:'template',name:'T.psd',smartObjects:[{layerId:12}]};
PsdPreviews.set(PsdPreviews.key('test-workspace',null,template),{status:'ready',template:true,src:'data:image/jpeg;base64,test',aspect:1,width:1000,height:1000,regions:[original],layoutPreview:{src:'data:image/jpeg;base64,test',masks:{}}},false);
const render=()=>{cursor=0;dispatcher.current=hooks;try{return nodes(DesignWorkspace({projectId:'test-workspace',sheets:[sourceSheet],sheet:sourceSheet,template,templates:[template],photos:[{id:'p',width:600,height:400}],drafts,onDraftChange:(id,d)=>{drafts=d?{[id]:d}:{};},onSelectSheet:()=>{}}));}finally{dispatcher.current=previousDispatcher;}};
const previewProps=()=>render().find(n=>n.type?.name==='InteractiveSpreadPreview').props;
const doubleClick=()=>render().find(n=>n.props?.['data-photo-tool']==='move').props.onDoubleClick({target:{closest:()=>null},preventDefault(){},stopPropagation(){}});
doubleClick();assert.equal(previewProps().slotEditId,'layout');doubleClick();assert.equal(previewProps().slotEditId,null);
previewProps().onEditSlot(12);assert.equal(previewProps().slotEditId,12);
previewProps().onSlotFrame(resized);assert.equal(drafts.workspace.slotLayout[0].width,resized.width);assert(!sourceSheet.slotLayout);
const savedDraft=JSON.stringify(drafts);doubleClick();assert.equal(previewProps().slotEditId,null);assert.equal(JSON.stringify(drafts),savedDraft,'returning to preview keeps the draft');doubleClick();
render().find(n=>n.props?.['aria-label']==='Ellipse / circle (E)').props.onClick();
assert.equal(previewProps().slotDrawTool,'ellipse');
previewProps().onCreateSlot({shape:'ellipse',x:.4,y:.4,width:.2,height:.2});
assert.equal(drafts.workspace.slotLayout.filter(r=>r.added&&r.shape==='ellipse').length,1);
previewProps().onDeleteSlot(12);assert(render().some(n=>n.props?.['aria-label']==='Delete slot?'));
assert(drafts.workspace.slots.some(s=>s.slotId===12));
render().find(n=>n.props?.children==='Cancel').props.onClick();assert(!render().some(n=>n.props?.['aria-label']==='Delete slot?'));
previewProps().onDeleteSlot(12);render().find(n=>n.props?.children==='Delete slot').props.onClick();
assert(!drafts.workspace.slots.some(s=>s.slotId===12));assert(drafts.workspace.slotLayout.some(s=>s.id==='12'&&s.deleted));assert.equal(sourceSheet.slots.length,1);
console.log('PASS workspace: double-click callback, resize draft, Add slot and guarded Delete slot; render request preserves geometry and rejects stale layout');

import {captureSlotLayoutPreview,layoutMaskCover} from '../src/services/SlotLayoutPreview';
import encodeJpeg from 'jpeg-js/lib/encoder';
import {inflateSync} from 'zlib';
async function previewChecks(){
    const data=new Uint8Array(8*4*4);for(let i=0;i<data.length;i+=4){data[i]=20;data[i+1]=60;data[i+2]=100;data[i+3]=255;}
    const src='data:image/jpeg;base64,'+Buffer.from(encodeJpeg({width:8,height:4,data},100).data).toString('base64');
    const mask={width:2,height:1,alpha:Buffer.from([0,255]).toString('base64')};
    const png=Buffer.from((await layoutMaskCover({src,masks:{12:mask}},{id:12,x:0,y:0,width:1,height:1})).split(',')[1],'base64');
    const chunks=[];for(let offset=8;offset<png.length;){const length=png.readUInt32BE(offset);if(png.toString('ascii',offset+4,offset+8)==='IDAT')chunks.push(png.subarray(offset+8,offset+8+length));offset+=length+12;}
    const pixels=inflateSync(Buffer.concat(chunks));assert.equal(pixels[4],255);assert.equal(pixels[1+7*4+3],0);assert(Math.abs(pixels[1]-20)<3);
    const layer={id:12,visible:true},doc={id:1,width:100,height:100,layers:[layer]};
    const api={getPixels:async options=>{if(options.layerID)return {imageData:{components:3,dispose(){}}};assert.equal(layer.visible,false);throw new Error('capture failed');}};
    await assert.rejects(()=>captureSlotLayoutPreview(api,doc,[{slotLayerId:12,slotBounds:{left:0,top:0,right:100,bottom:100}}],{batchPlay:async()=>[{}]}),/capture failed/);
    assert.equal(layer.visible,true);
    console.log('PASS layout preview: moved mask alpha uses stationary artwork; capture failure restores native visibility');
}
previewChecks().catch(error=>{console.error(error);process.exitCode=1;});

// Geometry must survive group editing, Save/Apply and native shape creation.
import {slotGroupBounds,transformSlotGroup,snapSlotFrame,pointInSlot} from '../src/project/SlotLayout';
import {drawnSlot} from '../src/components/SlotEditingSurface';
const group=[{id:'a',x:.1,y:.1,width:.2,height:.2},{id:'b',x:.4,y:.3,width:.1,height:.2}];
const gb=slotGroupBounds(group);
const grouped=transformSlotGroup(group,gb,{x:.2,y:.2,width:.2,height:.2});
assert(Math.abs(grouped[0].width-.1)<1e-9);assert(Math.abs(grouped[1].x-.35)<1e-9);
assert.deepStrictEqual(group[0],{id:'a',x:.1,y:.1,width:.2,height:.2});
const settings={snap:true,page:true,edges:true,centres:false,guides:true};
const snapped=snapSlotFrame({x:.296,y:.102,width:.1,height:.1},'move',[{x:.4,y:.5,width:.2,height:.2}],[{axis:'y',position:.1}],settings,{x:.01,y:.01});
assert(Math.abs(snapped.frame.x-.3)<1e-9);assert.equal(snapped.frame.y,.1);
assert.deepStrictEqual(snapSlotFrame(original,'move',[],[],{snap:false},{x:.01,y:.01}).frame,original);
const snappedResize=snapSlotFrame({x:.1,y:.1,width:.397,height:.2},'e',[],[],settings,{x:.01,y:.01});assert.equal(snappedResize.frame.width,.4);
const circle=drawnSlot([{x:.1,y:.1},{x:.5,y:.6}],'ellipse',2,true);
assert(Math.abs(circle.height-circle.width*2)<1e-9);
const triangle=drawnSlot([{x:.1,y:.1},{x:.4,y:.1},{x:.1,y:.5}],'freehand');
assert(pointInSlot(triangle,.15,.15));assert(!pointInSlot(triangle,.39,.49));
assert(!pointInSlot({...circle,id:'c'},circle.x,circle.y));
const shaped=normalizeSlotLayout([{...triangle,id:'p',added:true}]);
assert.equal(shaped[0].points.length,3);assert(Object.isFrozen(shaped[0].points[0]));
assert.equal(setSlotFrame(shaped,{...shaped[0],width:.5})[0].shape,'freehand');
assert.throws(()=>normalizeSlotLayout([{...triangle,id:'p',points:[{x:Infinity,y:0}]}]));
previewProps().onEditSlot(12);previewProps().onCreateSlot({...circle});
const generated=previewProps().slotSelection[0];
previewProps().onSlotSelection(['12',generated]);assert.equal(previewProps().slotSelection.length,2);
previewProps().onDeleteSlot(['12',generated]);render().find(n=>n.props?.children==='Delete slot').props.onClick();
assert.equal(drafts.workspace.slots.length,0);assert(drafts.workspace.slotLayout.some(s=>s.id==='12'&&s.deleted));assert(!drafts.workspace.slotLayout.some(s=>s.id===generated));
assert.equal(sourceSheet.slots.length,1);
console.log('PASS group layout: coordinated transforms, guide/edge/page snapping, disabled snapping, circle constraint, freehand hit testing, detached shape storage and group deletion');

import "./slot-gestures.test";

import "./sheet-viewport.test";

import {RulerToggle} from '../src/components/RulerToggle';
{
 const oldSet=global.setTimeout,oldClear=global.clearTimeout,oldDispatcher=dispatcher.current;
 let pending=null,toggled=0,opened=0;
 global.setTimeout=fn=>{pending=fn;return 1;};global.clearTimeout=()=>{pending=null;};
 dispatcher.current={useRef:value=>({current:value}),useEffect(){}};
 try{
  const button=RulerToggle({visible:true,onToggle:()=>toggled++,onHold:()=>opened++});
  button.props.onMouseDown({button:0});button.props.onClick();assert.equal(toggled,1);assert.equal(opened,0);assert.equal(pending,null);
  button.props.onMouseDown({button:0});pending();button.props.onClick();assert.equal(opened,1);assert.equal(toggled,1,'release after hold must not hide the ruler');
  button.props.onMouseDown({button:0});button.props.onMouseLeave();assert.equal(pending,null,'leaving cancels the hold');
 }finally{global.setTimeout=oldSet;global.clearTimeout=oldClear;dispatcher.current=oldDispatcher;}
 console.log('PASS ruler button: click toggles, hold opens only, leaving cancels');
}

import {zoomPhotoPosition,draftPhotoFrame} from '../src/components/SpreadCanvas';
{
 const slot={cropFocus:'center',position:{zoom:2,x:0,y:0}},photo={width:1000,height:1000},region={width:1,height:1};
 const point={x:.2,y:.75},before=draftPhotoFrame(slot,photo,region,1);
 const next=zoomPhotoPosition(slot,photo,region,1,.5,point),after=draftPhotoFrame({...slot,position:next},photo,region,1);
 assert(Math.abs((point.x-before.x)/before.width-(point.x-after.x)/after.width)<1e-10);
 assert(Math.abs((point.y-before.y)/before.height-(point.y-after.y)/after.height)<1e-10);
}

import "./spread-navigation.test";
