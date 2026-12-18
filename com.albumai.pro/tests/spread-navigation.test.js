import assert from 'assert';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import SheetStoryboardStrip,{bindStoryboardHover} from '../src/components/SheetStoryboardStrip';
import {bindSpreadNavigation,bindDesignFocus,selectionAfterSpreadRemoval} from '../src/components/SpreadNavigation';
const sheets=[{id:'one',templateId:'t'},{id:'two',templateId:'t'},{id:'three',templateId:'t'}];
const callbacks={};const target={closest:()=>null};const outside={closest:()=>null};
const root={contains:t=>t!==outside};const keys={addEventListener:(type,fn)=>callbacks[type]=fn,removeEventListener:type=>delete callbacks[type]};
let selectedId='two',editing=false,disabled=false,calls=0,activePane='spread';
const unbind=bindSpreadNavigation(root,()=>({sheets,selectedId,editing,disabled,activePane,select:s=>{selectedId=s.id;calls++;}}),[keys]);
const press=(key,rest={})=>{const e={key,target,preventDefault(){this.defaultPrevented=true;},stopPropagation(){},...rest};callbacks.keydown(e);return e;};
try{
 press('ArrowRight');assert.equal(selectedId,'three');press('ArrowRight');assert.equal(calls,1,'last spread does not wrap');
 press('ArrowLeft');press('PageUp');assert.equal(selectedId,'one');press('PageDown');assert.equal(selectedId,'two');
 editing=true;const n=calls;assert(!press('ArrowRight').defaultPrevented,'editing leaves arrows for slot nudging');assert.equal(calls,n);
 editing=false;activePane='assets';press('ArrowRight');assert.equal(calls,n,'asset focus suppresses spread navigation even with stale keyboard sink');activePane='spread';disabled=true;press('ArrowRight');assert.equal(calls,n);disabled=false;
 press('ArrowRight',{target:{closest:selector=>selector.includes('input')?{}:null}});press('ArrowRight',{target:outside});press('ArrowRight',{ctrlKey:true});assert.equal(calls,n,'fields, other panels and shortcuts must not navigate');
 press('ArrowRight',{target:{closest:selector=>selector==='[data-sheet-keys]'?{}:null}});assert.equal(selectedId,'three','native keyboard focus sink supports preview navigation');
}finally{unbind();}
const render=editingSheetId=>renderToStaticMarkup(React.createElement(SheetStoryboardStrip,{compact:true,sheets,selectedSheetId:'two',editingSheetId,templates:[],projectId:'nav-test',onSelectSheet(){},onAddSheet(){},onRemoveAllSheets(){},onDuplicateSheet(){},onRemoveSheet(){}}));
const preview=render(null),edit=render('two');
assert.equal((preview.match(/data-spread-card=/g)||[]).length,3);
assert.equal((edit.match(/data-spread-card=/g)||[]).length,3);
assert.equal((edit.match(/is-edit-inactive/g)||[]).length,2,'other spreads stay in their positions under a dark overlay');
assert(edit.includes('data-spread-card="two"'));assert(edit.includes('02 · two'),'editing preserves album index');
assert(edit.includes('+ Add spread'));assert(edit.includes('Remove all spreads'));assert(edit.includes('aria-disabled="true"'),'structural actions are disabled during editing');assert(preview.includes('+ Add spread'));
console.log('PASS preview spread keyboard navigation, editing isolation, input guards and thumbnail filtering');

const hoverHandlers={},trackHandlers={},attrs={};
const card={setAttribute:(k,v)=>attrs[k]=v,removeAttribute:k=>delete attrs[k]};
const track={contains:v=>v===card,addEventListener:(k,f)=>trackHandlers[k]=f,removeEventListener:k=>delete trackHandlers[k]};
const pointerDoc={addEventListener:(k,f)=>hoverHandlers[k]=f,removeEventListener:k=>delete hoverHandlers[k]};
const stopHover=bindStoryboardHover(track,pointerDoc);
hoverHandlers.mousemove({target:{closest:()=>card}});assert.equal(attrs['data-actions-visible'],'true');
hoverHandlers.mousemove({target:{closest:()=>null}});assert(!attrs['data-actions-visible']);
trackHandlers.mouseover({target:{closest:()=>card}});assert.equal(attrs['data-actions-visible'],'true');stopHover();assert(!attrs['data-actions-visible']);assert(!hoverHandlers.mousemove);

assert.equal(selectionAfterSpreadRemoval(sheets,'two','two'),'three');
assert.equal(selectionAfterSpreadRemoval(sheets,'three','three'),'two');
assert.equal(selectionAfterSpreadRemoval(sheets,'two','one'),'two');
assert.equal(selectionAfterSpreadRemoval([{id:'one'}],'one','one'),'');
const focusHandlers={};let pane;
const endFocus=bindDesignFocus({addEventListener:(k,f)=>focusHandlers[k]=f,removeEventListener:k=>delete focusHandlers[k]},value=>pane=value);
focusHandlers.mousedown({target:{closest:s=>s==='.design-assets'?{}:null}});assert.equal(pane,'assets');
focusHandlers.mousedown({target:{closest:s=>s==='.design-center'?{}:null}});assert.equal(pane,'spread');
focusHandlers.focusin({target:{closest:()=>null}});assert.equal(pane,'settings');endFocus();assert(!focusHandlers.mousedown);
