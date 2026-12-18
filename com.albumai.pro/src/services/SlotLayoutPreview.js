import {samplePreviewPixel} from "./SlotShapePreview";
import {rgbaPng,previewBase64} from "../utils/PreviewPixels";
import decode from "../utils/CooperativeJpegDecoder";

// Capture reusable artwork and mask alpha only during an explicit PSD preview render.
export async function captureSlotLayoutPreview(api,doc,steps,actions) {
    const find=(layers,id)=>{for(const layer of layers||[]){if(String(layer.id)===String(id))return layer;const child=find(layer.layers,id);if(child)return child;}};
    const layers=steps.map(s=>find(doc.layers,s.slotLayerId)).filter(Boolean);
    const state=layers.map(layer=>({layer,visible:layer.visible}));
    let pixels;const masks={};

    try {
        for(const step of steps){
            const b=step.slotBounds;if(!b)continue;
            let mask;
            try {
                const [descriptor]=await actions.batchPlay([{_obj:'get',_target:[{_ref:'layer',_id:step.slotLayerId},{_ref:'document',_id:doc.id}]}],{});
                const width=Math.max(1,Math.round(Math.min(320,320*(b.right-b.left)/(b.bottom-b.top))));
                const height=Math.max(1,Math.round(width*(b.bottom-b.top)/(b.right-b.left)));
                const options={documentID:doc.id,layerID:step.slotLayerId,sourceBounds:b,targetSize:{width}};
                mask=descriptor.hasUserMask ? await api.getLayerMask({...options,kind:'user'}) : await api.getPixels({...options,colorSpace:'RGB',componentSize:8,applyAlpha:false});
                const channel=descriptor.hasUserMask?0:3;if(channel===3&&mask.imageData.components!==4)continue;
                const bytes=await mask.imageData.getData({chunky:true}),alpha=new Uint8Array(width*height);let shaped=false;
                for(let y=0;y<height;y++)for(let x=0;x<width;x++){
                    const a=samplePreviewPixel(mask,bytes,b.left+(x+.5)*(b.right-b.left)/width,b.top+(y+.5)*(b.bottom-b.top)/height,0,channel);
                    alpha[y*width+x]=a;if(a<255)shaped=true;
                }
                if(shaped)masks[step.logicalSlotId??step.slotLayerId]={width,height,alpha:previewBase64(alpha)};
            } finally {mask?.imageData?.dispose();}
        }
        layers.forEach(layer=>{layer.visible=false;});
        pixels=await api.getPixels({documentID:doc.id,sourceBounds:{left:0,top:0,right:Number(doc.width),bottom:Number(doc.height)},targetSize:{width:1400},colorSpace:'RGB',colorProfile:'sRGB IEC61966-2.1',componentSize:8,applyAlpha:true});
        return {src:'data:image/jpeg;base64,'+await api.encodeImageData({imageData:pixels.imageData,base64:true}),masks};
    } finally {
        let restoreError;
        for(const {layer,visible} of state){try{layer.visible=visible;}catch(error){restoreError=error;}}
        pixels?.imageData?.dispose();
        if(restoreError){const error=new Error("Could not restore slot visibility after preview capture");error.code="SLOT_PREVIEW_RESTORE_FAILED";throw error;}
    }
}

function bytesFromBase64(value) {
    const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const length=Math.floor(value.length*3/4)-(value.endsWith('==')?2:value.endsWith('=')?1:0),out=new Uint8Array(length);
    let pos=0;
    for(let i=0;i<value.length;i+=4){const n=(alphabet.indexOf(value[i])<<18)|(alphabet.indexOf(value[i+1])<<12)|(Math.max(0,alphabet.indexOf(value[i+2]))<<6)|Math.max(0,alphabet.indexOf(value[i+3]));
        if(pos<length)out[pos++]=n>>>16;if(pos<length)out[pos++]=(n>>>8)&255;if(pos<length)out[pos++]=n&255;}
    return out;
}
const shapeMasks=new Map();
function shapeMask(region){
    const key=JSON.stringify([region.shape,region.points]);if(shapeMasks.has(key))return shapeMasks.get(key);
    const size=256,values=new Float32Array(size*size),points=region.points || [];
    // Scanline coverage is bounded by mask resolution, not photo pixel count.
    for(let row=0;row<size;row++)for(const sample of [.125,.375,.625,.875]){
        const y=(row+sample)/size,crossings=[];
        if(region.shape==='ellipse'){const dx=Math.sqrt(Math.max(0,.25-(y-.5)**2));crossings.push(.5-dx,.5+dx);}
        else for(let i=0,j=points.length-1;i<points.length;j=i++){
            const a=points[i],b=points[j];if((a.y>y)!==(b.y>y))crossings.push(a.x+(y-a.y)*(b.x-a.x)/(b.y-a.y));
        }
        crossings.sort((a,b)=>a-b);
        for(let i=0;i+1<crossings.length;i+=2){const left=crossings[i]*size,right=crossings[i+1]*size;
            for(let x=Math.max(0,Math.floor(left));x<Math.min(size,Math.ceil(right));x++)values[row*size+x]+=Math.max(0,Math.min(x+1,right)-Math.max(x,left))*63.75;
        }
    }
    const mask={width:size,height:size,bytes:Uint8Array.from(values,v=>Math.round(v))};
    if(shapeMasks.size>=16)shapeMasks.delete(shapeMasks.keys().next().value);shapeMasks.set(key,mask);return mask;
}
let lastDecode=null;
export async function layoutMaskCover(plate,region,check=()=>{}) {
    const shaped=region.added&&['ellipse','freehand'].includes(region.shape),mask=shaped?shapeMask(region):plate?.masks?.[region.id];if(!mask)return null;
    if(lastDecode?.src!==plate.src)lastDecode={src:plate.src,promise:decode(bytesFromBase64(plate.src.split(',')[1]),{useTArray:true,formatAsRGBA:true,maxResolutionInMP:16,maxMemoryUsageInMB:128})};
    const bg=await lastDecode.promise;check();const alpha=mask.bytes||bytesFromBase64(mask.alpha);
    const width=Math.max(1,Math.min(700,Math.round(region.width*bg.width))),height=Math.max(1,Math.round(width*region.height*bg.height/(region.width*bg.width)));
    const data=new Uint8Array(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const bx=Math.min(bg.width-1,Math.max(0,Math.floor((region.x+(x+.5)/width*region.width)*bg.width)));
        const by=Math.min(bg.height-1,Math.max(0,Math.floor((region.y+(y+.5)/height*region.height)*bg.height)));
        const offset=(y*width+x)*4,source=(by*bg.width+bx)*4;
        data[offset]=bg.data[source];data[offset+1]=bg.data[source+1];data[offset+2]=bg.data[source+2];
        data[offset+3]=255-alpha[Math.min(mask.height-1,Math.floor(y/height*mask.height))*mask.width+Math.min(mask.width-1,Math.floor(x/width*mask.width))];
    }
    return 'data:image/png;base64,'+previewBase64(await rgbaPng(data,width,height,check,true));
}

export async function captureLayerStack(api,doc,steps){
    const width=Number(doc.width),height=Number(doc.height),layers=[];
    // Bound artwork memory even for large PSDs; metadata always includes every layer.
    let remainingPixels=4000000;
    const slotIds=new Set(steps.map(s=>String(s.slotLayerId)));
    const walk=async(list,parentId=null)=>{
        for(const layer of list||[]){
            const logical=steps.find(s=>String(s.slotLayerId)===String(layer.id))?.logicalSlotId??layer.id;
            const row={id:String(logical),nativeId:layer.id,name:layer.name||'Layer '+layer.id,kind:String(layer.kind),parentId:parentId==null?null:String(parentId),hidden:!layer.visible,locked:!!layer.locked};
            layers.push(row);
            if(layer.layers?.length){await walk(layer.layers,logical);continue;}
            if(slotIds.has(String(layer.id)))continue;
            let pixels;
            try{
                const b=layer.bounds,widthPx=Number(b.right)-Number(b.left),heightPx=Number(b.bottom)-Number(b.top);
                if(!(widthPx>0&&heightPx>0))continue;
                if(remainingPixels<4096){row.previewUnavailable=true;continue;}
                const w=Math.max(1,Math.floor(Math.min(600,widthPx*900/width,600*widthPx/heightPx,Math.sqrt(remainingPixels*widthPx/heightPx)))),h=Math.max(1,Math.floor(w*heightPx/widthPx));
                remainingPixels-=w*h;
                pixels=await api.getPixels({documentID:doc.id,layerID:layer.id,sourceBounds:{left:Number(b.left),top:Number(b.top),right:Number(b.right),bottom:Number(b.bottom)},targetSize:{width:w},colorSpace:'RGB',colorProfile:'sRGB IEC61966-2.1',componentSize:8,applyAlpha:false});
                const bytes=await pixels.imageData.getData({chunky:true}),data=new Uint8Array(w*h*4);
                for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let c=0;c<4;c++)data[(y*w+x)*4+c]=c===3&&pixels.imageData.components===3?255:samplePreviewPixel(pixels,bytes,Number(b.left)+(x+.5)*widthPx/w,Number(b.top)+(y+.5)*heightPx/h,0,c);
                Object.assign(row,{x:Number(b.left)/width,y:Number(b.top)/height,width:widthPx/width,height:heightPx/height,src:'data:image/png;base64,'+previewBase64(await rgbaPng(data,w,h,()=>{},true))});
            }catch(_){row.previewUnavailable=true;}finally{pixels?.imageData?.dispose();}
        }
    };
    await walk(doc.layers);return layers;
}
