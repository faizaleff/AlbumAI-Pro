const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const babel = require("@babel/core");

// Run the actual component's event effect across two renders. Server markup
// tests cannot exercise a native listener retained after metadata refresh.
const slots = [], effects = [];
let hook = 0;
const useRef = initial => {
    const index = hook++;
    return slots[index] || (slots[index] = {current:initial});
};
const useState = initial => {
    const index = hook++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], value => {slots[index] = typeof value === "function" ? value(slots[index]) : value;}];
};
const useEffect = (callback, deps) => {
    const index = hook++, previous = slots[index];
    if (!previous || deps.some((value, n) => value !== previous.deps[n])) {
        effects.push(() => {previous?.cleanup?.();slots[index] = {deps,cleanup:callback()};});
    }
};
const model = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../src/components/TextToolModel.js"),"utf8")
    .replace(/export /g,"") + "\nthis.resizeTextBox=resizeTextBox;", model);
const frameModel = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../src/typography/TextBoxGeometry.js"),"utf8").replace(/export /g,"")+"\nthis.resizeTextFrame=resizeTextFrame;this.sourceTextBox=sourceTextBox;",frameModel);
const scope = {
    React:{createElement:(type,props,...children)=>({type,props:{...props,children}})},
    useRef,useState,useEffect,useLayoutEffect:useEffect,
    resizeTextFrame:frameModel.resizeTextFrame, sourceTextBox:frameModel.sourceTextBox,
    registerTextGeometry:()=>()=>{}, capturedTextScale:()=>({x:1,y:1}),
    paragraphPreviewWidth:()=>0,textStyleDiffers:()=>false,
    installedTextFonts:()=>[],previewFontStyle:()=>({}),
    InlineTypeEditor:()=>null,SidebarButton:()=>null,
    setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){}
};
const source = fs.readFileSync(path.join(__dirname,"../src/components/PreviewTextEditor.jsx"),"utf8")
    .replace(/^import .*\r?\n/gm, "").replace(/export /g, "");
const compiled = babel.transformSync(source, {babelrc:false,configFile:false,
    plugins:["@babel/plugin-transform-react-jsx"]}).code;
vm.runInNewContext(compiled + "\nthis.PreviewTextLayer=PreviewTextLayer;",scope);

function surface(rect) {
    return {listeners:{},getBoundingClientRect:()=>rect,
        addEventListener(name,callback){this.listeners[name]=callback;},
        removeEventListener(name){delete this.listeners[name];}};
}
const doc=surface({}), frame=surface({width:1000,height:500}), outline=surface({width:200,height:80});
outline.parentElement=frame;outline.ownerDocument=doc;
const changes=[];
const layer={layerId:7,textContent:"OurVows",fontFamily:"TestPS",fontSize:30,x:.1,y:.2,width:.2,height:.16};
const props={layer,metadata:{width:1000,height:500},assignments:[],selected:false,disabled:false,
    onChange:value=>changes.push(value)};
function render(next) {
    hook=0;
    const element=scope.PreviewTextLayer(next);
    element.props.ref.current=outline;
    while(effects.length)effects.shift()();
}
render(props);
const originalDown=outline.listeners.mousedown;
render({...props,layer:{...layer,fontSize:100}});
assert.equal(outline.listeners.mousedown,originalDown,"same-layer refresh keeps the existing native gesture listener");
const event=(x,y)=>({clientX:x,clientY:y,preventDefault(){},stopPropagation(){},
    target:{closest:()=>({getAttribute:()=>"e"})}});
outline.listeners.mousedown(event(200,100));
doc.listeners.mousemove(event(180,100));
doc.listeners.mouseup(event(180,100));
assert.equal(changes.length,1);
assert.equal(changes[0].preset,null,"resizing a frame does not introduce a font size override");
assert.equal(changes[0].textBox.width,.18,"frame width follows the horizontal handle");
assert.equal(changes[0].text,"OurVows");

render({...props,layer:{...layer,fontSize:100},assignments:[{...changes[0],preset:{fontSize:120}}]});
outline.listeners.mousedown(event(200,100));
doc.listeners.mousemove(event(180,100));
doc.listeners.mouseup(event(180,100));
assert.equal(changes[1].preset.fontSize,120,"frame resizing keeps the current draft font size unchanged");
process.stdout.write("Preview text resize state PASS — metadata refresh and current draft sizing.\n");
