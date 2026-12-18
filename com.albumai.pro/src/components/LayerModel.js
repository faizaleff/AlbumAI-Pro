// Photoshop stack order is top-to-bottom; slot paint order is bottom-to-top.
export function previewLayers(preview,template,regions=[]){
    let layers=preview?.layoutPreview?.layers;
    if(!layers?.length){layers=[];const walk=(list,parentId=null)=>{for(const l of list||[]){layers.push({id:String(l.layerId??l.id),name:l.layerName||l.name,kind:l.layerType||l.kind,parentId,hidden:l.visible===false,locked:!!l.locked});walk(l.children||l.layers,l.layerId??l.id);}};walk(template?.layerTree);}
    if(!layers.length)layers=regions.slice().reverse().map(r=>({id:String(r.id),name:'Slot '+r.id,kind:'smartObject',parentId:null}));
    const ids=new Set(layers.map(l=>String(l.id)));
    return [...regions.filter(r=>!ids.has(String(r.id))).map(r=>({id:String(r.id),name:'New slot',kind:'smartObject',parentId:null})),...layers];
}
export function layerState(layers,layout){
    const changes=new Map((layout||[]).map(l=>[String(l.id),l]));
    const rows=layers.map((l,i)=>({...l,id:String(l.id),stack:i,...changes.get(String(l.id)),kind:l.kind}));
    const state=new Map(rows.map(l=>[l.id,l]));
    const unavailable=(l,lock=false)=>{let parent=l.parentId;const seen=new Set();while(parent!=null&&!seen.has(String(parent))){seen.add(String(parent));const p=state.get(String(parent));if(!p)break;if(lock?p.locked:(p.hidden||p.deleted))return true;parent=p.parentId;}return false;};
    const result=[];
    const append=parent=>{const siblings=rows.filter(l=>String(l.parentId??'root')===String(parent)).sort((a,b)=>(b.order??-b.stack)-(a.order??-a.stack));for(const row of siblings){if(row.deleted)continue;result.push({...row,ancestorHidden:unavailable(row),ancestorLocked:unavailable(row,true)});append(row.id);}};
    append('root');return result;
}
export function layerPatch(layout,row,patch,regions){
    const region=regions.find(r=>String(r.id)===String(row.id));
    const previous=layout.find(l=>String(l.id)===String(row.id));
    return [...layout.filter(l=>String(l.id)!==String(row.id)),...(region?[{...region,...previous,...patch}]:[{id:String(row.id),kind:'layer',...previous,...patch}])];
}

// Reorder inside the existing PSD group; never flatten or reparent its artwork.
export function reorderLayer(layers,layout,id,action,regions){
    const row=layers.find(l=>l.id===String(id));
    if(!row||row.locked||row.ancestorLocked)return layout;
    const siblings=layers.filter(l=>String(l.parentId??'root')===String(row.parentId??'root'));
    const index=siblings.findIndex(l=>l.id===row.id);
    const target={front:0,back:siblings.length-1,forward:index-1,backward:index+1}[action];
    if(target==null||target<0||target>=siblings.length||target===index)return layout;
    siblings.splice(index,1);siblings.splice(target,0,row);
    return siblings.reduce((next,l,i)=>layerPatch(next,l,{order:siblings.length-i-1},regions),layout);
}
