import { EVENT_TEMPLATE_GROUP_IDS } from "./PhotoBrowserModel";
import { TEMPLATE_CATEGORIES, templateCategory } from "./AlbumPhotoSelects";

export const DESIGN_SECTIONS = TEMPLATE_CATEGORIES.flatMap(category => category.pick === "main" ? [
    {pick: "main", label: "Main Spreads"}, {pick: "family", label: "Family"},
    {pick: "group", label: "Group"}, {pick: "portraits", label: "Portraits"}
] : [category]);

export const EVENT_TEMPLATE_GROUPS = DESIGN_SECTIONS.filter(section => EVENT_TEMPLATE_GROUP_IDS.includes(section.pick));

export function designTemplateSection(template) {
    const category = templateCategory(template);
    if (category !== "main") return category;
    const name = template?.name || template?.fileName || "";
    if (/\bfamily\b/i.test(name)) return "family";
    if (/\bgroups?\b|\bSeven - Three Left and Four Right\b|\bEight - Balanced Four and Four\b/i.test(name)) {
        return "group";
    }
    if (/portrait/i.test(name)) return "portraits";
    return "main";
}

export function designPhotoSection({event, portrait, reserved}) {
    if (reserved) return reserved;
    if (EVENT_TEMPLATE_GROUP_IDS.includes(event?.templateGroup)) return event.templateGroup;
    const name = `${event?.category || ""} ${event?.name || ""}`;
    if (/\bcouple\b.*\b(portraits?|shoot)\b/i.test(name)) return "couplePortraits";
    if (portrait || /\b(individual|single|bridal|bride|groom)\s+portraits?\b/i.test(name)) return "portraits";
    if (/\bfamily\b/i.test(name)) return "family";
    if (/\b(groups?|guests)\b/i.test(name)) return "group";
    return "main";
}

// Keep photo order within each section of an event and use the same sections as Design.
export function autoArrangeSectionLanes(photos, event, id, isPortrait) {
    const grouped = new Map();
    for (const photo of photos) {
        const section = designPhotoSection({event, portrait: isPortrait(photo)});
        if (!grouped.has(section)) grouped.set(section, []);
        grouped.get(section).push(photo);
    }
    return [...grouped].map(([section, sectionPhotos]) => ({
        id: `${id}:${section}`,
        label: DESIGN_SECTIONS.find(item => item.pick === section).label,
        section,
        photos: sectionPhotos,
        portrait: section === "portraits" || section === "couplePortraits",
        group: section === "group"
    }));
}

export function autoArrangeSectionTemplates(templates, section) {
    return templates.filter(template => designTemplateSection(template) === section &&
        (template.smartObjects?.length ?? template.slotCount ?? 0) >= 2);
}
