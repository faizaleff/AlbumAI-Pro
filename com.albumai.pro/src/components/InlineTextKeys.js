// Use the same range for painted caret and keyboard edits. UXP can report a
// restored range while its native field still has the entire value selected.
export function inlineTextKey(text, range, e) {
    if(e.isComposing||e.altKey)return null;
    const points=[0];
    const parts=typeof Intl!=="undefined"&&Intl.Segmenter?[...new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(text)].map(p=>p.segment):Array.from(text);
    for(const p of parts)points.push(points[points.length-1]+p.length);
    let a=Math.min(range.start,text.length),b=Math.min(range.end,text.length);
    const previous=p=>points.filter(n=>n<p).pop()||0,next=p=>points.find(n=>n>p)??text.length;
    const key=e.key,command=e.metaKey||e.ctrlKey;
    if(command&&key.toLowerCase()==="a")return {text,start:0,end:text.length};
    if(command)return null;
    if(["ArrowLeft","Left","ArrowRight","Right","ArrowUp","Up","ArrowDown","Down","Home","End"].includes(key)) {
        const left=key==="ArrowLeft"||key==="Left";
        const up=key==="ArrowUp"||key==="Up", down=key==="ArrowDown"||key==="Down";
        const lineStart=text.lastIndexOf("\n",a-1)+1, column=a-lineStart;
        const previousLineEnd=Math.max(0,lineStart-1),previousLineStart=text.lastIndexOf("\n",previousLineEnd-1)+1;
        const lineEnd=text.indexOf("\n",a),nextLineStart=lineEnd<0?text.length:lineEnd+1,nextLineEnd=text.indexOf("\n",nextLineStart);
        const pos=up?Math.min(previousLineEnd,previousLineStart+column):down?Math.min(nextLineEnd<0?text.length:nextLineEnd,nextLineStart+column):key==="Home"?text.lastIndexOf("\n",Math.max(0,a-1))+1:key==="End"?(text.indexOf("\n",b)<0?text.length:text.indexOf("\n",b)):left?(a!==b&&!e.shiftKey?a:previous(a)):(a!==b&&!e.shiftKey?b:next(b));
        return {text,start:e.shiftKey?Math.min(a,pos):pos,end:e.shiftKey?Math.max(b,pos):pos};
    }
    let insert;
    if(key==="Backspace"||key==="BackSpace"){if(a===b)a=previous(a);insert="";}
    else if(key==="Delete"){if(a===b)b=next(b);insert="";}
    else if(key==="Enter"||key==="Return")insert="\n";
    else if(Array.from(key||"").length===1)insert=key;
    else return null;
    const value=text.slice(0,a)+insert+text.slice(b);
    return value.length>2000?{text,...range}:{text:value,start:a+insert.length,end:a+insert.length};
}

// Printable input and paste can reach UXP without keydown. Reconcile the native
// insertion with the visible caret, rather than trusting a stale native range.
export function inlineTextInput(text, nativeText, range, nativeBefore=text, pendingKey, event={}) {
    let start=0, end=0;
    while(start<nativeBefore.length && start<nativeText.length && nativeBefore[start]===nativeText[start])start++;
    while(end<nativeBefore.length-start && end<nativeText.length-start && nativeBefore[nativeBefore.length-1-end]===nativeText[nativeText.length-1-end])end++;
    let inserted=nativeText.slice(start,nativeText.length-end);
    // Some UXP keys (notably Space) produce an input event even after keydown
    // was prevented. That key already changed the logical text. Match the
    // actual native delta, rather than dropping a shorter/mismatched input.
    const nativeIntent=event?.isComposing || /paste|composition/i.test(event?.inputType||"");
    const expected=pendingKey==="Enter"||pendingKey==="Return"?"\n":Array.from(pendingKey||"").length===1?pendingKey:null;
    if(!nativeIntent&&expected&&inserted.startsWith(expected)) {
        inserted=inserted.slice(expected.length);
        if(!inserted)return {text,...range};
    } else if(!nativeIntent&&["Backspace","BackSpace","Delete"].includes(pendingKey)&&!inserted&&nativeText.length<=nativeBefore.length) {
        return {text,...range};
    }
    if(!inserted)return {text:nativeText,start:Math.min(start,nativeText.length),end:Math.min(start,nativeText.length)};
    const a=Math.min(range.start,text.length),b=Math.min(range.end,text.length);
    const value=text.slice(0,a)+inserted+text.slice(b);
    return value.length>2000?{text,...range}:{text:value,start:a+inserted.length,end:a+inserted.length};
}
