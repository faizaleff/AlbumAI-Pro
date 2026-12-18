export function graphemeOffsets(text) {
    const offsets=[0];
    const parts=typeof Intl!=="undefined"&&Intl.Segmenter
        ? [...new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(text)].map(p=>p.segment)
        : Array.from(text);
    for(const part of parts)offsets.push(offsets[offsets.length-1]+part.length);
    return offsets;
}

// Offsets always refer to the original text. Soft wrapping never inserts a
// newline into the user's text or splits a grapheme (including emoji).
export function inlineTextRows(text,measure,paragraphWidth=0) {
    const rows=[];let offset=0;
    for(const line of text.split("\n")) {
        const points=graphemeOffsets(line);let from=0;
        if(!line.length)rows.push({start:offset,end:offset,text:"",width:0});
        while(from<line.length) {
            let end=line.length;
            if(paragraphWidth>0&&measure(line.slice(from))>paragraphWidth) {
                const remaining=points.filter(p=>p>from);let low=0,high=remaining.length-1;
                while(low<high){const middle=Math.ceil((low+high)/2);if(measure(line.slice(from,remaining[middle]))<=paragraphWidth)low=middle;else high=middle-1;}
                end=remaining[low];
                // Prefer a word boundary. Whitespace remains part of its line
                // so selection and Backspace keep the original offsets.
                if(/\s/.test(line[end]||""))while(end<line.length&&/\s/.test(line[end]))end++;
                else {let wordEnd=0;for(const p of remaining){if(p>end)break;if(/\s/.test(line[p-1]))wordEnd=p;}if(wordEnd>from)end=wordEnd;}
            }
            const content=line.slice(from,end);
            rows.push({start:offset+from,end:offset+end,text:content,width:measure(content)});
            from=end;
        }
        offset+=line.length+1;
    }
    return rows;
}

export function textRowOffset(row,width,alignment) {
    return alignment==="center"?(width-row.width)/2:alignment==="right"?width-row.width:0;
}

export function caretInTextRows(rows,x,y,lineHeight,measure,alignment="left",width=0) {
    const rowIndex=Math.max(0,Math.min(rows.length-1,Math.floor(y/lineHeight)));
    const row=rows[rowIndex];x-=textRowOffset(row,width,alignment);
    const boundaries=graphemeOffsets(row.text);let low=0,high=boundaries.length-1;
    while(low<high){const middle=Math.floor((low+high)/2);if(measure(row.text.slice(0,boundaries[middle]))<x)low=middle+1;else high=middle;}
    if(low===0)return {offset:row.start,row:rowIndex};
    const left=measure(row.text.slice(0,boundaries[low-1])),right=measure(row.text.slice(0,boundaries[low]));
    return {offset:row.start+boundaries[x<(left+right)/2?low-1:low],row:rowIndex};
}

export function textCaretRow(rows,offset,preferred) {
    if(Number.isInteger(preferred)&&rows[preferred]&&offset>=rows[preferred].start&&offset<=rows[preferred].end)return preferred;
    for(let i=0;i<rows.length;i++)if(offset<rows[i].end || offset===rows[i].end&&(i===rows.length-1 || rows[i+1].start>offset))return i;
    return rows.length-1;
}
