import {MAX_SHEETS} from "../project/AlbumSheetSchema";

export const SPREAD_TARGET_TOLERANCE = 2;
export const ALBUM_TYPES = [
    {value: "layflat", label: "Layflat"},
    {value: "magazine", label: "Magazine"},
    {value: "photobook", label: "Photo Book"}
];

export const ALBUM_SIZES = [
    {value: "36x12", label: "36 × 12 in"},
    {value: "30x12", label: "30 × 12 in"},
    {value: "custom", label: "Custom size"}
];

export function projectAlbumSettings({type, width, height, ppi, targetSpreads, templateSet}) {
    const [w, h, resolution, target] = [width, height, ppi, targetSpreads].map(Number);
    if (!ALBUM_TYPES.some(option => option.value === type) ||
        ![w, h].every(value => Number.isFinite(value) && value > 0) ||
        ![200, 250, 300].includes(resolution)) {
        throw new Error("Choose an album type and enter a valid spread size and PPI.");
    }
    if (!Number.isInteger(target) || target < 1 || target > MAX_SHEETS - 4) {
        throw new Error(`Enter a main spread target from 1 to ${MAX_SHEETS - 4}.`);
    }
    return {type, width: w, height: h, ppi: resolution, targetSpreads: target, ...(templateSet && {templateSet})};
}

export function matchesAlbumSpreadSize(template, settings) {
    return !settings || (
        Math.abs(template.width - settings.width * settings.ppi) <= 2 &&
        Math.abs(template.height - settings.height * settings.ppi) <= 2 &&
        (!template.resolution || Math.abs(template.resolution - settings.ppi) <= 0.5)
    );
}
