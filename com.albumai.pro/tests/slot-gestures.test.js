import assert from 'assert';
import React from 'react';
import SlotEditingSurface from '../src/components/SlotEditingSurface';

const dispatcher=React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
const priorDispatcher=dispatcher.current,priorWindow=global.window,priorStorage=global.localStorage;
const listeners=()=>{const f={};return {addEventListener(k,fn){f[k]=fn;},removeEventListener(k){delete f[k];},fire(k,e){f[k]?.(e);}};};
const panel={nodeType:1,getBoundingClientRect:()=>({left:-60,top:-100,width:1120,height:700})};
const doc=listeners(),node={...listeners(),style:{},ownerDocument:doc,closest:()=>panel,getBoundingClientRect:()=>({left:0,top:0,width:1000,height:500})};
const store={};global.window=listeners();global.localStorage={getItem:k=>store[k],setItem:(k,v)=>{store[k]=v;}};
let states=[],cursor=0,effects=[],cleanups=[],selected=[],committed=[],live=null,created=[],deleted=[],done=0;
let props={regions:[{id:'a',x:.1,y:.1,width:.2,height:.2},{id:'b',x:.4,y:.1,width:.2,height:.2}],tool:'select',settings:{snap:false,rulers:true,showGuides:true},scope:'gesture-test',width:1000,height:500,ready:true,view:{zoom:1,x:0,y:0},onView:v=>{props.view=v;},
 onSelection:v=>{selected=v;},onFrames:v=>committed.push(v),onLive:v=>{live=v;},onCreate:v=>created.push(v),onDone:()=>done++,onDelete:v=>deleted.push(v)};
const hooks={useRef(v){const i=cursor++;return states[i]||(states[i]={current:v});},useState(v){const i=cursor++;if(!(i in states))states[i]=typeof v==='function'?v():v;return[states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useEffect(fn){const i=cursor++;if(!(i in states)){states[i]=true;effects.push(fn);}}};
function render(){cursor=0;dispatcher.current=hooks;let tree;try{tree=SlotEditingSurface({...props,selectedIds:selected});}finally{dispatcher.current=priorDispatcher;}tree.ref.current=node;for(const effect of effects.splice(0))cleanups.push(effect());return tree;}
const target=attrs=>({closest:()=>null,getAttribute:k=>attrs?.[k]??null});
const event=(x,y,extras={})=>({clientX:x,clientY:y,button:0,target:target(),preventDefault(){},stopPropagation(){},...extras});
const down=(x,y,extras)=>{node.fire('mousedown',event(x,y,extras));render();};
const move=(x,y,extras)=>{doc.fire('mousemove',event(x,y,extras));render();};
const up=(x,y,extras)=>{doc.fire('mouseup',event(x,y,extras));render();};
try{
 render();down(150,100);up(150,100);assert.deepStrictEqual(selected,['a']);assert.equal(committed.length,0,'selection must not create a geometry draft');
 down(450,100,{shiftKey:true});up(450,100);assert.deepStrictEqual(selected,['a','b']);
 down(150,100);move(250,150);assert.equal(live.length,2);up(250,150);assert.equal(committed.length,1);assert(Math.abs(committed[0][0].x-.2)<1e-8);assert(Math.abs(committed[0][1].x-.5)<1e-8);
 down(600,150,{target:target({'data-slot-handle':'se'})});up(800,250);assert.equal(committed.length,2);assert(committed[1][0].width>.2&&committed[1][1].height>.2);
 down(700,400);move(50,20);up(50,20);assert.deepStrictEqual(selected,['a','b'],'marquee selects both enclosed slots');
 doc.fire('keydown',event(0,0,{key:'Delete'}));assert.deepStrictEqual(deleted[0],['a','b']);
 down(150,100);move(200,100);doc.fire('keydown',event(0,0,{key:'Escape'}));up(200,100);assert.equal(committed.length,2,'Escape must cancel uncommitted drag');assert.equal(done,0);assert.deepStrictEqual(selected,[],"Escape deselects without leaving Slot Edit");
 props.tool='ellipse';render();down(100,50);up(400,200,{shiftKey:true});assert.equal(created.length,1);assert.equal(created[0].shape,'ellipse');assert(Math.abs(created[0].width*1000-created[0].height*500)<1e-8);
 props.tool='freehand';render();down(100,50);move(300,50);move(100,200);up(100,50);assert.equal(created[1].shape,'freehand');assert(created[1].points.length>=3);
 props.tool='select';const rulerTree=render();
 const portal=rulerTree.props.children.find(child=>child?.containerInfo===panel&&child.children?.props?.className==='design-viewport-rulers');
 assert(portal,'rulers must be mounted on the viewport, outside the spread overlay');
 const topRuler=portal.children.props.children[0];
 assert.equal(topRuler.props.children[0].props.style.left,'50px','zero follows page offset from the fixed ruler origin');
 topRuler.props.onMouseDown(event(200,-95,{target:target({'data-ruler':'y'})}));render();up(200,175);assert.deepStrictEqual(JSON.parse(store['albumai-slot-guides:gesture-test']),[{axis:'y',position:.35}]);
 down(200,175,{target:target({'data-guide':'0'})});up(200,225);assert.equal(JSON.parse(store['albumai-slot-guides:gesture-test'])[0].position,.45);
 down(200,225,{target:target({'data-guide':'0'})});up(200,-20);assert.deepStrictEqual(JSON.parse(store['albumai-slot-guides:gesture-test']),[]);
 const guidesBefore=store['albumai-slot-guides:gesture-test'];
 topRuler.props.onMouseDown(event(200,-95,{target:target({'data-ruler':'y'})}));render();move(250,-95);assert(props.view.zoom>1);up(250,-95);assert.equal(store['albumai-slot-guides:gesture-test'],guidesBefore,'along-ruler drag must not add a guide');
 const zoomBefore=props.view.zoom;
 topRuler.props.onMouseDown(event(200,-95,{target:target({'data-ruler':'y'})}));render();move(150,-95);up(150,-95);assert(props.view.zoom<zoomBefore,'reverse along-ruler drag zooms out');
 const leftRuler=portal.children.props.children[1];
 leftRuler.props.onMouseDown(event(-55,100,{target:target({'data-ruler':'x'})}));render();move(-55,160);up(-55,160);assert(props.view.zoom>1,'vertical ruler uses vertical movement');
 const startingView={...props.view};
 topRuler.props.onMouseDown(event(200,-95,{target:target({'data-ruler':'y'})}));render();move(250,-95);move(250,200);up(250,200);assert.deepStrictEqual(props.view,startingView,'dragging into sheet restores transient ruler zoom');assert.equal(JSON.parse(store['albumai-slot-guides:gesture-test'])[0].position,.4);
 props.disabled=true;render();doc.fire('keydown',event(0,0,{key:'Delete'}));assert.equal(deleted.length,1,'modal/disabled workspace must not accept editing shortcuts');
 console.log('PASS slot gestures: click without draft, Shift selection, group move/resize, marquee, group Delete, Escape rollback, circle/freehand draw, guide add/move/remove and disabled guard');
}finally{for(const cleanup of cleanups)cleanup?.();dispatcher.current=priorDispatcher;global.window=priorWindow;global.localStorage=priorStorage;}
