const options = entries => entries.map(([value, label]) => ({value, label}));

export const WEDDING_COVERAGES = options([
    ["wedding", "Wedding only"], ["reception", "Reception only"], ["engagement", "Engagement only"],
    ["wedding-reception", "Wedding + Reception"], ["wedding-reception-engagement", "Wedding + Reception + Engagement"],
    ["custom", "Custom"]
]);

export const CEREMONY_TRADITIONS = options([
    ["tamil-hindu", "Tamil Hindu"], ["tamil-muslim", "Tamil Muslim"], ["tamil-christian", "Tamil Christian"],
    ["kerala-hindu", "Kerala Hindu"], ["kerala-muslim", "Kerala Muslim / Mappila"],
    ["kerala-christian", "Kerala Christian"], ["north-hindu", "North Indian Hindu"], ["mixed", "Custom / Mixed"]
]);

const ceremonies = {
    "tamil-hindu": ["Pandakkal", "Vratham", "Janavasam", "Kashi Yatra", "Maalai Maatral", "Oonjal",
        "Kanyadaanam", "Muhurtham / Thaali Tying", "Saptapadi", "Ammi Mithithal", "Nalangu", "Grihapravesam"],
    "tamil-muslim": ["Family Welcome", "Nikah", "Mahr / Signing", "Family Blessings"],
    "tamil-christian": ["Church Entrance", "Readings & Hymns", "Vows & Rings", "Thaali Tying",
        "Wedding Blessing", "Register Signing", "Church Exit"],
    "kerala-hindu": ["Wedding Welcome", "Thalikettu", "Mala Maattal", "Pudamuri", "Wedding Blessings", "Sadhya"],
    "kerala-muslim": ["Mailanchi", "Oppana", "Nikah", "Mahr / Signing", "Family Blessings"],
    "kerala-christian": ["Church Entrance", "Wedding Service", "Vows & Rings", "Minnu & Manthrakodi",
        "Wedding Blessing", "Register Signing", "Church Exit"],
    "north-hindu": ["Baraat", "Varmala", "Mandap Rituals", "Pheras", "Sindoor / Mangalsutra", "Vidaai"],
    mixed: ["Ceremony Entrance", "Wedding Ceremony", "Wedding Blessings", "Ceremony Exit"]
};

const beforeWedding = {
    "north-hindu": ["Mehendi", "Haldi", "Sangeet"]
};

const engagementNames = {
    "tamil-hindu": "Nichayathartham",
    "north-hindu": "Roka / Engagement"
};

export function weddingPresetRows(coverage, tradition) {
    const rows = [];
    const add = (section, name, templateGroup = "main") =>
        rows.push({id: name, section, name, templateGroup, selected: true});

    if (coverage.includes("engagement")) {
        add("Engagement", engagementNames[tradition] || "Engagement Ceremony");
        add("Engagement", "Engagement Couple Portraits", "couplePortraits");
    }
    if (coverage.includes("wedding")) {
        (beforeWedding[tradition] || []).forEach(name => add("Before the wedding", name));
        add("Wedding", "Groom Getting Ready");
        add("Wedding", "Bride Getting Ready");
        add("Wedding", "Bride Portraits", "portraits");
        add("Wedding", "Groom Portraits", "portraits");
        add("Wedding", "Wedding Couple Portraits", "couplePortraits");
        (ceremonies[tradition] || ceremonies.mixed).forEach(name => add("Ceremony", name));
        add("Wedding", "Wedding Group Photos", "group");
        add("Wedding", "Wedding Family Photos", "family");
    }
    if (coverage.includes("reception")) {
        if (tradition === "tamil-muslim" || tradition === "kerala-muslim") add("Reception", "Walima");
        add("Reception", "Reception Entrance");
        add("Reception", "Reception Couple Portraits", "couplePortraits");
        add("Reception", "Reception Stage Groups", "group");
    }
    return rows;
}
