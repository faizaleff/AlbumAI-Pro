import {app} from "photoshop";
let cached;
export function installedTextFonts() {
    if (cached?.length) return cached;
    try {
        cached=Array.from(app?.fonts || []).filter(font=>font.postScriptName).map(font=>({
            id:font.postScriptName,name:font.name || font.postScriptName,
            family:font.family || font.name || font.postScriptName,style:font.style || "Regular"
        })).sort((a,b)=>(a.family+" "+a.style).localeCompare(b.family+" "+b.style));
    } catch (_) { cached=[]; }
    return cached;
}

// Photoshop persists exact PostScript faces. UXP's CSS renderer resolves local
// font names instead: retain the full face before falling back to its family.
// An explicit weight/style is needed for families with more than Regular/Bold.
export function previewFontStyle(face = {}, flags = {}) {
    const names=[face.name,face.family,face.id].filter(Boolean);
    const fontFamily=[...new Set(names)].map(name=>
        '"'+String(name).replace(/\\/g,"\\\\").replace(/"/g,'\\"')+'"'
    ).join(", ") || '"Arial"';
    const style=String(face.style || face.name || face.id || "").toLowerCase().replace(/[\s_-]+/g,"");
    let weight=400;
    if (/(ultra|extra)(black|heavy)/.test(style)) weight=950;
    else if (/black|heavy/.test(style)) weight=900;
    else if (/(ultra|extra)bold/.test(style)) weight=800;
    else if (/semibold|demi/.test(style)) weight=600;
    else if (/bold/.test(style)) weight=700;
    else if (/medium/.test(style)) weight=500;
    else if (/(ultra|extra)light/.test(style)) weight=200;
    else if (/thin|hairline/.test(style)) weight=100;
    else if (/light/.test(style)) weight=300;
    // UXP accepts numeric font weights and normal/italic, but not oblique.
    return {fontFamily,fontWeight:flags.fauxBold?Math.max(700,weight):weight,
        fontStyle:flags.fauxItalic || /italic|oblique/.test(style)?"italic":"normal"};
}
