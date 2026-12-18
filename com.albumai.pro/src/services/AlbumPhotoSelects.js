import { photoDecisionKey } from "./PhotoBrowserModel";
import { templateFolderCategory } from "./TemplateFolders";
export const ALBUM_PHOTO_SLOTS = Object.freeze([
    { id: "box", label: "Box" },
    { id: "cover", label: "Cover" },
    { id: "firstPage", label: "First Page", format: "Half sheet" },
    { id: "lastPage", label: "Last Page", format: "Half sheet" }
]);

export function normalizeAlbumPhotoSelects(value) {
    const result = {};
    for (const { id } of ALBUM_PHOTO_SLOTS) {
        const key = value?.[id];
        if (typeof key === "string" && /^p1-[a-f0-9]{16}$/.test(key)) result[id] = key;
    }
    return Object.freeze(result);
}

export const SPECIAL_ALBUM_PAGES = Object.freeze([
    { pick: "box", id: "AlbumSpecial_Box", label: "Box" },
    { pick: "cover", id: "AlbumSpecial_Cover", label: "Cover" },
    { pick: "firstPage", id: "AlbumSpecial_FirstHalf", label: "First Half" },
    { pick: "lastPage", id: "AlbumSpecial_LastHalf", label: "Last Half" }
]);

export function specialAlbumPage(sheetId) {
    return SPECIAL_ALBUM_PAGES.find(page => page.id === sheetId);
}

export function orderAlbumPages(sheets) {
    const special = pick => sheets.filter(sheet => specialAlbumPage(sheet.id)?.pick === pick);
    return [...special("box"), ...special("cover"), ...special("firstPage"),
        ...sheets.filter(sheet => !specialAlbumPage(sheet.id)), ...special("lastPage")];
}

export function albumForOutput(album, scope) {
    if (!album || !["album", "box"].includes(scope)) return album;
    return { ...album, sheets: album.sheets.filter(sheet =>
        (specialAlbumPage(sheet.id)?.pick === "box") === (scope === "box")) };
}

export const TEMPLATE_CATEGORIES = Object.freeze([
    ...SPECIAL_ALBUM_PAGES.slice(0, 3),
    { pick: "main", label: "Main Spreads" },
    { pick: "couplePortraits", label: "Couple Portraits" },
    SPECIAL_ALBUM_PAGES[3]
]);

export function templateCategory(template) {
    return templateFolderCategory(template?.fileReference);
}

export function importantPhotoKeys(value) {
    return [...new Set((Array.isArray(value) ? value : []).filter(key =>
        typeof key === "string" && /^p1-[a-f0-9]{16}$/.test(key)))];
}


export function splitAlbumSpreadPhotos(photos, portraitKeys) {
    const main = [], portraits = [];
    for (const photo of photos) {
        const lane = portraitKeys.has(photoDecisionKey(photo)) ? portraits : main;
        lane.push(photo);
    }
    return { main, portraits };
}
