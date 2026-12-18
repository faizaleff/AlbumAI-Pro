import {photoReviewKey,bindPhotoReviewKeys} from './PhotoReviewKeyboard';

// Preview navigation never intercepts slot nudges, text fields or modal actions.
export function bindSpreadNavigation(root,getState,roots=[window,document]){
    return bindPhotoReviewKeys(e=>{
        const s=getState(),target=e.target;
        if(e.defaultPrevented||s.activePane && s.activePane!=='spread'||s.editing||s.disabled||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
        if(!root?.contains?.(target))return;
        if(!target?.closest?.('[data-sheet-keys]')&&target?.closest?.('input,textarea,select,[contenteditable],[role="textbox"],[role="menu"],[role="dialog"]'))return;
        const key=photoReviewKey(e),step={ArrowLeft:-1,ArrowRight:1,PageUp:-1,PageDown:1}[key];
        if(!step)return;
        const index=s.sheets.findIndex(sheet=>sheet.id===s.selectedId);
        if(index<0)return;
        e.preventDefault();e.stopPropagation();
        const next=s.sheets[index+step];if(next)s.select(next);
    },roots);
}

// Keep a nearby spread selected when removing the active one; unrelated removals
// must not change the working spread.
export function selectionAfterSpreadRemoval(sheets, selectedId, removedId) {
    const index=sheets.findIndex(sheet=>sheet.id===removedId);
    if(selectedId!==removedId && sheets.some(sheet=>sheet.id===selectedId))return selectedId;
    return sheets[index+1]?.id || sheets[index-1]?.id || "";
}

export function bindDesignFocus(root,onChange){
    const focus=e=>{
        const pane=e.target?.closest?.('.design-assets')?'assets':e.target?.closest?.('.design-center')?'spread':'settings';
        onChange(pane);
    };
    root?.addEventListener('mousedown',focus,true);
    root?.addEventListener('focusin',focus,true);
    return()=>{root?.removeEventListener('mousedown',focus,true);root?.removeEventListener('focusin',focus,true);};
}
