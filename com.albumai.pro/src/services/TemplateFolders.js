export const TEMPLATE_FOLDERS = Object.freeze({
    box: "Box", cover: "Cover", firstPage: "First Half",
    main: "Main Spreads", couplePortraits: "Couple Portraits", lastPage: "Last Half"
});

export function templateFolderCategory(reference) {
    const folder = String(reference || "").split("/")[0];
    return Object.keys(TEMPLATE_FOLDERS).find(key => TEMPLATE_FOLDERS[key] === folder) || "main";
}

export async function ensureTemplateCategoryFolders(root) {
    const entries = await root.getEntries();
    const byName = new Map(entries.map(entry => [entry.name, entry]));
    const folders = {};
    for (const [key, name] of Object.entries(TEMPLATE_FOLDERS)) {
        const folder = byName.get(name) || await root.createFolder(name);
        if (!folder.isFolder) throw new Error(`Templates/${name} must be a folder.`);
        folders[key] = folder;
    }
    return folders;
}

export async function listTemplateFiles(root, onAccessError) {
    const entries = await root.getEntries();
    const records = [];
    const addFile = (file, reference) => {
        if (!/\.psd$/i.test(reference)) return;
        try {
            if (file.isFile) records.push({file, reference});
        } catch (error) {
            if (!onAccessError) throw error;
            onAccessError(reference, error);
        }
    };
    for (const file of entries) addFile(file, file.name);
    for (const folderName of Object.values(TEMPLATE_FOLDERS)) {
        const folder = entries.find(entry => entry.name === folderName && entry.isFolder);
        if (!folder) continue;
        for (const file of await folder.getEntries()) addFile(file, `${folderName}/${file.name}`);
    }
    return records;
}

// An explicit category path is exact. A legacy basename can follow a unique
// move into a category folder, but never guess between duplicate filenames.
export function matchingTemplateFiles(records, descriptor) {
    const reference = descriptor?.fileReference || "";
    const exact = records.filter(item => item.reference === reference ||
        (reference && item.nativePath === reference));
    if (exact.length || (reference.includes("/") && !reference.startsWith("/"))) return exact;
    const name = descriptor?.fileName || descriptor?.name || reference;
    return records.filter(item => item.name === name);
}
