import {app,action,constants} from "photoshop";
import ExecuteModal from "../core/photoshop/ExecuteModal";
import TemplateLayerTreeReader from "./TemplateLayerTreeReader";
import {normalizeSlotLayout} from "../project/SlotLayout";

// Work on the active execution document; do not save its source file or change the shared template registry.
export async function applySlotLayout(template,sheetContext,{host=app,actions=action,anchor=constants?.AnchorPosition?.TOPLEFT,modal=(fn,options)=>ExecuteModal.run(fn,options)}={}) {
    const layout=normalizeSlotLayout(sheetContext?.slotLayout);
    if(!layout.length)return {template,sheetContext};
    return modal(async()=>{
        const doc=host.activeDocument;
        if(!doc || doc.id!==(template.document?.id ?? template.documentId ?? template.id))throw new Error('Slot layout document changed');
        const find=(layers,id)=>{for(const l of layers||[]){if(String(l.id)===String(id))return l;const c=find(l.layers,id);if(c)return c;}};
        const mapping=new Map(),removed=new Set();
        const play=async commands=>{const result=await actions.batchPlay(commands,{});const failure=result.find(r=>r?._obj==='error');if(failure)throw new Error(failure.message||'Slot edit failed');return result;};
        for(const change of layout){
            if(change.kind==='layer')continue;
            let layer;
            if(change.added){
                layer=await doc.createLayer({name:'AlbumAI photo slot'});
                await play([{_obj:'select',_target:[{_ref:'layer',_id:layer.id}],makeVisible:false}]);
                const bounds={left:change.x*Number(doc.width),top:change.y*Number(doc.height),right:(change.x+change.width)*Number(doc.width),bottom:(change.y+change.height)*Number(doc.height)};
                if(change.shape==='ellipse')await doc.selection.selectEllipse(bounds);
                else if(change.shape==='freehand')await doc.selection.selectPolygon(change.points.map(p=>({x:(change.x+p.x*change.width)*Number(doc.width),y:(change.y+p.y*change.height)*Number(doc.height)})));
                else await doc.selection.selectRectangle(bounds);
                await play([{_obj:'fill',using:{_enum:'fillContents',_value:'color'},color:{_obj:'RGBColor',red:128,grain:128,blue:128},opacity:{_unit:'percentUnit',_value:100},mode:{_enum:'blendMode',_value:'normal'}}]);
                await doc.selection.deselect();
                await play([{_obj:'newPlacedLayer'}]);
                layer=doc.activeLayers[0];mapping.set(change.id,layer.id);
            } else {
                layer=find(doc.layers,change.id);
                if(!layer)throw new Error('The slot no longer exists in the template. Refresh its preview.');
                if(change.deleted){layer.visible=false;removed.add(String(layer.id));continue;}
                if(change.locked!=null) {layer.allLocked=false;layer.positionLocked=false;layer.pixelsLocked=false;}
                if(layer.locked)throw new Error('Unlock this template slot before resizing it.');
                // Photoshop's transform path can act on the current selection even
                // when invoked through another DOM Layer. Preview capture leaves
                // a different slot active, so explicitly select this slot alone.
                await play([{_obj:'select',_target:[{_ref:'layer',_id:layer.id}],makeVisible:false},
                    {_obj:'select',_target:[{_ref:'channel',_enum:'channel',_value:'RGB'}],makeVisible:false}]);
                const b=layer.boundsNoEffects||layer.bounds,w=Number(b.right)-Number(b.left),h=Number(b.bottom)-Number(b.top);
                if(!(w>0&&h>0))throw new Error('This slot has no editable bounds');
                // Link masks for the frame transform; photo placement subsequently unlinks them.
                const [descriptor]=await play([{_obj:'get',_target:[{_ref:'layer',_id:layer.id}]}]);
                if(descriptor.hasUserMask||descriptor.hasVectorMask)await play([{_obj:'set',_target:[{_ref:'layer',_id:layer.id}],to:{_obj:'layer',...(descriptor.hasUserMask?{userMaskLinked:true}:{}),...(descriptor.hasVectorMask?{vectorMaskLinked:true}:{})}}]);
                await layer.scale(change.width*Number(doc.width)/w*100,change.height*Number(doc.height)/h*100,anchor);
                const next=layer.boundsNoEffects||layer.bounds;
                await layer.translate(change.x*Number(doc.width)-Number(next.left),change.y*Number(doc.height)-Number(next.top));
            }
        }
        const tree=new TemplateLayerTreeReader();tree.read(doc);
        const reverse=new Map([...mapping].map(([id,native])=>[String(native),id]));
        const slots=tree.smartObjects().filter(slot=>!removed.has(String(slot.layerId))).map(slot=>({...slot,logicalSlotId:reverse.get(String(slot.layerId))||slot.layerId}));
        return {template:{...template,smartObjects:slots,slotCount:slots.length},sheetContext:{...sheetContext,
            slotLayerState:layout.filter(s=>!s.deleted||s.kind==='layer').map(s=>({...s,id:mapping.get(s.id)??s.id})),
            slots:(sheetContext.slots||[]).filter(s=>!removed.has(String(s.slotId))).map(s=>({...s,slotId:mapping.get(String(s.slotId))??s.slotId}))}};
    },{commandName:'Apply spread slot layout'});
}

// Restore visibility/locking only after photo and text replacement has completed.
export async function finalizeSlotLayers(template,sheetContext,{host=app,placement=constants?.ElementPlacement?.PLACEBEFORE,modal=(fn,options)=>ExecuteModal.run(fn,options)}={}){
    const changes=sheetContext?.slotLayerState;if(!changes?.length)return;
    await modal(async()=>{
        const doc=host.activeDocument;if(!doc||doc.id!==(template.document?.id??template.documentId??template.id))throw new Error('Slot layer document changed');
        const find=(layers,id)=>{for(const l of layers||[]){if(String(l.id)===String(id))return l;const c=find(l.layers,id);if(c)return c;}};
        const groups=new Map();for(const state of changes.filter(s=>s.order!=null)){const layer=find(doc.layers,state.id);if(!layer)throw new Error('A layer is missing');const key=layer.parent?.id??'root';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(state);}
        for(const siblings of groups.values()){
        const ordered=siblings.sort((a,b)=>a.order-b.order);
        for(let i=1;i<ordered.length;i++){
            const layer=find(doc.layers,ordered[i].id),below=find(doc.layers,ordered[i-1].id);
            if(!layer||!below)throw new Error('A slot layer is missing');
            if(layer.parent?.id!==below.parent?.id)throw new Error('Reorder slots within the same Photoshop group.');
            await layer.move(below,placement);
        }
        }
        for(const state of changes){const layer=find(doc.layers,state.id);if(!layer)throw new Error('A slot layer is missing');if(state.deleted)layer.visible=false;else if(state.hidden!=null)layer.visible=!state.hidden;if(state.locked!=null)layer.allLocked=state.locked;}
    },{commandName:'Apply spread layer order and visibility'});
}
