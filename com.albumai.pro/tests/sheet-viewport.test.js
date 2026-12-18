import assert from 'assert';
import {FIT_VIEW,zoomSheetView,rulerTicks,bindSheetViewport,beginSheetNavigation,releaseSheetNavigation,sheetInputTool} from '../src/components/SheetViewport';
import {layerState,layerPatch,reorderLayer} from '../src/components/LayerModel';
import {normalizeSlotLayout,layoutRegions} from '../src/project/SlotLayout';
import {finalizeSlotLayers} from '../src/services/ApplySlotLayout';
assert.equal(sheetInputTool('Z'),'zoom');assert.equal(sheetInputTool('h'),'hand');assert.equal(sheetInputTool('pasted text'),null);assert.equal(sheetInputTool(' '),null);
const zoom=zoomSheetView(FIT_VIEW,2,{x:300,y:200},{x:500,y:300});
assert.deepStrictEqual(zoom,{zoom:2,x:200,y:100});
assert.deepStrictEqual(zoomSheetView(zoom,.5,{x:300,y:200},{x:500,y:300}),FIT_VIEW);
assert.equal(zoomSheetView(FIT_VIEW,100,{x:0,y:0},{x:0,y:0}).zoom,8);
assert.equal(rulerTicks(3000,300,'in',650).at(-1).label,'10');
assert.equal(rulerTicks(3000,300,'cm',650).find(t=>t.label==='20').position,20/25.4);
assert.equal(rulerTicks(3000,300,'px',650).at(-1).label,'3000');
for(const unit of ['px','cm','in']){
 const ticks=rulerTicks(3000,300,unit,1000);assert(ticks.some(t=>t.level==='minor'));assert(ticks.some(t=>t.level==='medium'));assert(ticks.filter(t=>t.level==='major').every(t=>t.label!==''));assert(ticks.filter(t=>t.level!=='major').every(t=>t.label===''));assert(ticks.every((t,i)=>i===0||t.position>ticks[i-1].position));
}
const target=()=>{const handlers={};return{attrs:{},addEventListener(k,f){handlers[k]=f;},removeEventListener(k){delete handlers[k];},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},fire(k,e){handlers[k]?.({...e,type:k});}};};
const panel=target(),doc=target(),host=target();let view={...FIT_VIEW},tool='select',held=null;
const page={getBoundingClientRect:()=>({left:100+view.x,top:100+view.y,width:800*view.zoom,height:400*view.zoom})};
const e=(rest={})=>({target:{closest:()=>null},key:'',clientX:200,clientY:200,button:0,preventDefault(){this.prevented=true;},stopPropagation(){},...rest});
const keyInput={closest:selector=>selector==='[data-sheet-keys]'?keyInput:null,focus(){host.fire('blur',e({target:keyInput}));},addEventListener(){},removeEventListener(){}};
panel.querySelector=()=>keyInput;
const cleanup=bindSheetViewport(panel,page,()=>({view,tool,change:v=>{view=v;},temporaryTool:v=>{held=v;}}),doc,host);
try{
 doc.fire('keydown',e({key:' ',code:'Space'}));assert(beginSheetNavigation(panel,e()),'child slot handlers hand off Space drag to viewport');assert.equal(held,'hand','focusing the keyboard input must preserve held Space');host.fire('blur',e({target:keyInput}));doc.fire('mousemove',e({clientX:250,clientY:240}));doc.fire('mouseup',e());assert.equal(view.x,50);assert.equal(view.y,40);
 assert.equal(held,'hand','mouse release must not end a held Space override');
 panel.fire('mousedown',e());doc.fire('mousemove',e({clientX:220,clientY:210}));doc.fire('mouseup',e());assert.equal(view.x,70,'second pan works without releasing Space');
 doc.fire('keyup',e({key:' ',code:'Space'}));assert.equal(panel.attrs['data-sheet-cursor'],'normal');assert.equal(held,null);assert.equal(tool,'select');
 doc.fire('keydown',e({key:' ',code:'Space'}));doc.fire('keydown',e({key:'Meta',metaKey:true}));assert.equal(held,'zoom','Space then Command');
 doc.fire('keyup',e({key:'Meta',metaKey:false}));assert.equal(held,'hand','Command release leaves Space hand active');
 doc.fire('keyup',e({key:' ',code:'Space'}));assert.equal(held,null);
 doc.fire('keydown',e({key:'Meta',metaKey:true}));doc.fire('keydown',e({key:' ',code:'Space',metaKey:true}));assert.equal(held,'zoom','Command then Space');
 doc.fire('keyup',e({key:' ',code:'Space',metaKey:true}));assert.equal(held,null,'Space release restores base tool while Command stays down');
 doc.fire('keyup',e({key:'Meta'}));
 doc.fire('keydown',e({key:' ',code:'Space'}));host.fire('blur',e({target:host}));assert.equal(held,null,'focus loss cannot leave hand stuck');
 doc.fire('keydown',e({key:'0',metaKey:true}));assert.deepStrictEqual(view,FIT_VIEW);
 doc.fire('keydown',e({key:' ',code:'Space',ctrlKey:true}));panel.fire('mousedown',e({ctrlKey:true}));doc.fire('mouseup',e());assert.equal(view.zoom,1.25);
 doc.fire('keyup',e({key:' ',code:'Space'}));
 const before=view;panel.fire('wheel',e({deltaY:100}));assert(view.zoom<before.zoom,'plain wheel zooms sheet in edit mode');panel.fire('wheel',e({deltaY:-100,altKey:true}));assert(Math.abs(view.zoom-before.zoom)<1e-8);
 host.fire('blur',e({target:host}));assert.equal(panel.attrs['data-sheet-cursor'],'normal');
}finally{cleanup();}
// macOS UXP may omit keyup: recover the temporary tool without interrupting a drag.
{
 const savedSet=global.setTimeout,savedClear=global.clearTimeout,timers=new Map();let timerId=0;
 global.setTimeout=(fn,delay)=>{const id=++timerId;timers.set(id,{fn,delay});return id;};global.clearTimeout=id=>timers.delete(id);
 const surface={style:{cursor:'move'}},canvas=target(),documentRoot=target(),windowRoot=target();canvas.style={cursor:''};
 const pageNode={style:{cursor:''},querySelector:()=>surface,getBoundingClientRect:()=>({left:0,top:0,width:500,height:300})};
 let heldTool=null,currentView={...FIT_VIEW};
 const dispose=bindSheetViewport(canvas,pageNode,()=>({tool:'select',view:currentView,change:v=>{currentView=v;},temporaryTool:v=>{heldTool=v;}}),documentRoot,windowRoot);
 const expire=()=>{const entries=[...timers.values()];timers.clear();entries.forEach(t=>t.fn());};
 try{
  documentRoot.fire('keydown',e({key:' '}));assert.equal(heldTool,'hand');assert.equal(surface.style.cursor,'grab');assert.equal([...timers.values()][0].delay,1200);
  documentRoot.fire('keydown',e({key:' ',repeat:true}));assert.equal([...timers.values()][0].delay,300);expire();assert.equal(heldTool,null,'lost keyup cannot leave Hand selected');assert.equal(surface.style.cursor,'move');
  documentRoot.fire('keydown',e({key:' '}));canvas.fire('mousedown',e());expire();assert.equal(heldTool,'hand','native drag capture can suppress repeats');
  documentRoot.fire('mousemove',e({clientX:225,clientY:235}));assert.equal(currentView.x,25);assert.equal(surface.style.cursor,'grabbing');
  documentRoot.fire('mouseup',e());assert.equal(heldTool,null,'stale hold ends after mouse capture releases');
  documentRoot.fire('keydown',e({key:' '}));documentRoot.fire('keyup',e({key:' ',target:{closest:()=>true}}));assert.equal(heldTool,null,'release at another input must still restore Move');
  documentRoot.fire('keydown',e({key:' '}));releaseSheetNavigation(canvas);assert.equal(heldTool,null,'clicking Move explicitly exits a temporary override');assert.equal(canvas.attrs['data-sheet-cursor'],'normal');
  documentRoot.fire('keydown',e({key:' '}));documentRoot.fire('keydown',e({key:'v'}));assert.equal(heldTool,null,'tool shortcuts also release stale Space');
 }finally{dispose();assert.equal(timers.size,0);global.setTimeout=savedSet;global.clearTimeout=savedClear;}
}
const layers=[{id:'g',kind:'group',parentId:null},{id:'a',parentId:'g'},{id:'b',parentId:'g'},{id:'bg',parentId:null}];
let layout=normalizeSlotLayout([{id:'g',kind:'layer',hidden:true},{id:'a',kind:'layer',locked:true},{id:'b',kind:'layer',order:5}]);
const result=layerState(layers,layout);assert(result.find(l=>l.id==='a').ancestorHidden);assert.equal(result.find(l=>l.id==='g').kind,'group','layout overrides preserve native group identity');assert.equal(result[1].id,'b');
assert.deepStrictEqual(layoutRegions([{id:1,x:0,y:0,width:.5,height:.5}],layout).map(r=>r.id),[1]);
layout=normalizeSlotLayout(layerPatch(layout,layers[3],{deleted:true},[]));assert(!layerState(layers,layout).some(l=>l.id==='bg'));
assert.throws(()=>normalizeSlotLayout([{id:'g',kind:'layer',order:NaN}]));
async function native(){
 const moved=[];const a={id:1,parent:null,move(other){moved.push([this.id,other.id]);}},b={id:2,parent:null,visible:true};const doc={id:8,layers:[a,b]};
 await finalizeSlotLayers({document:{id:8}},{slotLayerState:[{id:1,order:1,locked:true},{id:2,order:0,hidden:true}]},{host:{activeDocument:doc},modal:fn=>fn(),placement:'placeBefore'});
 assert.deepStrictEqual(moved,[[1,2]]);assert.equal(a.allLocked,true);assert.equal(b.visible,false);
 await assert.rejects(()=>finalizeSlotLayers({document:{id:9}},{slotLayerState:[{id:1}]},{host:{activeDocument:doc},modal:fn=>fn()}),/document changed/);
 console.log('PASS sheet editing: pointer-anchored zoom, Space pan, shortcuts, unit conversion, nested layer state, source isolation, native order/hide/lock and document guard');
}
native().catch(error=>{console.error(error);process.exitCode=1;});

const orderLayers=[{id:'a',parentId:null},{id:'b',parentId:null},{id:'c',parentId:null},{id:'child',parentId:'b'}];
for(const [action,expected] of [['forward',['b','a','c']],['backward',['a','c','b']],['front',['b','a','c']],['back',['a','c','b']]]){
 const changed=reorderLayer(orderLayers,[],'b',action,[]);
 assert.deepStrictEqual(layerState(orderLayers,changed).filter(l=>l.parentId==null).map(l=>l.id),expected);
 assert(!changed.some(l=>l.id==='child'),'reordering preserves group children');
}
const unchanged=[];assert.strictEqual(reorderLayer([{id:'a',locked:true}],unchanged,'a','back',[]),unchanged);
assert.strictEqual(reorderLayer(orderLayers,unchanged,'a','forward',[]),unchanged);
