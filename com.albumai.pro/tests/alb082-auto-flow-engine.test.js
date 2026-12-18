import { matchesAlbumSpreadSize, projectAlbumSettings } from "../src/services/AlbumProjectSettings";
import { weddingPresetRows } from "../src/services/WeddingPresets";
import { applyWeddingPresetEvents, editEvent } from "../src/services/EventWorkspace";
import { autoArrangeSectionLanes, designPhotoSection } from "../src/services/DesignSections";
import assert from "assert";
import React from "react";
import ReactDOMServer from "react-dom/server";
import {
    AlbumSheetMutationIntent,
    AlbumSheetMutationReason,
    applyAlbumSheetMutation,
    createAlbumSheetHistory,
    applyAlbumSheetHistoryMutation,
    undoAlbumSheetHistory,
    redoAlbumSheetHistory
} from "../src/project/AlbumSheetSchema";
import {
    AutoFlowStrategy,
    PhotoSourceMode,
    filterPhotosForAutoFlow,
    selectBestTemplate,
    assignPhotosToTemplateSlots,
    arrangeCompleteSpreads,
    arrangeSpreadsAtCount,
    reviewAlbumSpreadPlan,
    selectSpecialPageTemplate,
    generateAutoFlowSpreads
} from "../src/services/PhotoAutoFlowEngine";
import { CullingStatus } from "../src/services/PhotoCullingService";
import AutoFlowModal from "../src/components/AutoFlowModal";

let assertions = 0;

function check(condition, message) {
    assertions += 1;
    if (!condition) {
        throw new Error(message || "Assertion failed");
    }
}

export async function runAlb082Tests() {
    console.info("Starting ALB-082 Smart Auto-Flow Engine tests...");

    {
        const templates = [2, 1, 3].map((n, i) => ({id: `cycle-${i}`, smartObjects: Array.from({length:n}, (_, j) => ({layerId:j+1}))}));
        const photos = Array.from({length:10}, (_, i) => ({id:`photo-${i}`}));
        const result = generateAutoFlowSpreads({photos, templates, options:{strategy:AutoFlowStrategy.LIBRARY_ORDER, templateOrder:true}});
        assert.deepStrictEqual(result.sheets.map(s => s.templateId), ["cycle-0","cycle-1","cycle-2","cycle-0","cycle-1","cycle-2"]);
        assert.deepStrictEqual(result.sheets.flatMap(s => s.slots.map(a => a.photoId)), photos.map(p => p.id));
    }
    // Test 1: filterPhotosForAutoFlow
    {
        const photos = [
            { id: "p1", name: "P1.jpg", culling: { status: CullingStatus.KEEP } },
            { id: "p2", name: "P2.jpg", culling: { status: CullingStatus.REJECT } },
            { id: "p3", name: "P3.jpg", culling: { status: CullingStatus.UNRATED } },
            { id: "p4", name: "P4.jpg", culling: { status: CullingStatus.KEEP } }
        ];

        // KEPT_ONLY
        const kept = filterPhotosForAutoFlow(photos, PhotoSourceMode.KEPT_ONLY);
        check(kept.length === 2, "KEPT_ONLY returns 2 kept photos");
        check(kept[0].id === "p1" && kept[1].id === "p4", "Kept photo IDs match");

        // SELECTED_ONLY
        const selected = filterPhotosForAutoFlow(photos, PhotoSourceMode.SELECTED_ONLY, new Set(["p1", "p3"]));
        check(selected.length === 2, "SELECTED_ONLY returns 2 selected photos");
        check(selected[0].id === "p1" && selected[1].id === "p3", "Selected photo IDs match");

        // ALL_PHOTOS (omits rejected)
        const allNonRejected = filterPhotosForAutoFlow(photos, PhotoSourceMode.ALL_PHOTOS);
        check(allNonRejected.length === 3, "ALL_PHOTOS returns 3 non-rejected photos");
        check(!allNonRejected.some(p => p.id === "p2"), "Rejected photo omitted from ALL_PHOTOS");
    }

    // Test 2: selectBestTemplate
    {
        const templates = [
            { id: "t-1-hero", name: "1-Photo Hero", smartObjects: [{ layerId: 1 }] },
            { id: "t-2-duo-a", name: "2-Photo Duo A", smartObjects: [{ layerId: 1 }, { layerId: 2 }] },
            { id: "t-2-duo-b", name: "2-Photo Duo B", smartObjects: [{ layerId: 1 }, { layerId: 2 }] },
            { id: "t-3-grid", name: "3-Photo Grid", smartObjects: [{ layerId: 1 }, { layerId: 2 }, { layerId: 3 }] },
            { id: "t-4-quad", name: "4-Photo Quad", smartObjects: [{ layerId: 1 }, { layerId: 2 }, { layerId: 3 }, { layerId: 4 }] }
        ];

        // Exact match
        const bestFor3 = selectBestTemplate(templates, 3);
        check(bestFor3.id === "t-3-grid", "selectBestTemplate picks exact 3-slot template");

        // Visual diversity for matching slot counts
        const bestFor2A = selectBestTemplate(templates, 2, null);
        check(bestFor2A.id === "t-2-duo-a", "First pick is t-2-duo-a");
        const bestFor2B = selectBestTemplate(templates, 2, "t-2-duo-a");
        check(bestFor2B.id === "t-2-duo-b", "Alternates to t-2-duo-b to avoid consecutive repetition");

        // Closest match for count without exact template
        const bestFor5 = selectBestTemplate(templates, 5);
        check(bestFor5.id === "t-4-quad", "selectBestTemplate picks closest (4-slot) for 5 items");
    }

    // Test 3: assignPhotosToTemplateSlots & Orientation Matching
    {
        const photos = [
            { id: "p-landscape", metadata: { width: 1920, height: 1080 }, quality: { rankScore: 50 } },
            { id: "p-portrait", metadata: { width: 1080, height: 1920 }, quality: { rankScore: 90 } } // Higher score
        ];

        const template = {
            id: "t-2",
            smartObjects: [
                { layerId: "slot-primary", layerName: "Main Frame" },
                { layerId: "slot-secondary", layerName: "Side Frame" }
            ]
        };

        const assignments = assignPhotosToTemplateSlots(photos, template);
        check(assignments.length === 2, "2 slots assigned");
        
        // p-portrait has higher rankScore (90 vs 50) -> should be assigned to first slot
        check(assignments[0].photoId === "p-portrait", "Higher quality photo placed in first slot");
        check(assignments[0].cropFocus === "top", "Portrait photo assigned top crop focus");
        check(assignments[1].photoId === "p-landscape", "Landscape photo placed in second slot");
        check(assignments[1].cropFocus === "center", "Landscape photo assigned center crop focus");
    }

    // Test 4: generateAutoFlowSpreads (CHRONOLOGICAL_BURST strategy)
    {
        const baseTime = 1700000000000;
        const photos = [
            // Event 1 - Burst 1 (3 rapid photos)
            { id: "p1", dateTaken: baseTime, quality: { rankScore: 70 } },
            { id: "p2", dateTaken: baseTime + 1000, quality: { rankScore: 85 } },
            { id: "p3", dateTaken: baseTime + 2000, quality: { rankScore: 60 } },
            // Event 1 - Regular shot (10 seconds later)
            { id: "p4", dateTaken: baseTime + 12000, quality: { rankScore: 75 } },
            // Event 2 - Separate session (1 hour later)
            { id: "p5", dateTaken: baseTime + 3600000, quality: { rankScore: 80 } },
            { id: "p6", dateTaken: baseTime + 3605000, quality: { rankScore: 78 } }
        ];

        const templates = [
            { id: "t-2-slot", name: "2 Slot", smartObjects: [{ layerId: 1 }, { layerId: 2 }] },
            { id: "t-3-slot", name: "3 Slot", smartObjects: [{ layerId: 1 }, { layerId: 2 }, { layerId: 3 }] }
        ];

        const result = generateAutoFlowSpreads({
            photos,
            templates,
            options: {
                strategy: AutoFlowStrategy.CHRONOLOGICAL_BURST,
                maxPhotosPerSpread: 3,
                eventGapMinutes: 30
            }
        });

        check(result.success === true, "Auto-flow generation succeeded");
        check(result.sheets.length === 3, "Generated 3 spreads total");
        check(result.summary.totalPhotosPlaced === 6, "Placed all 6 photos");
        check(result.summary.eventCount === 2, "Partitioned into 2 chapters/events");

        // Spread 1: Burst 1 (p1, p2, p3) in 3-slot template
        check(result.sheets[0].templateId === "t-3-slot", "Spread 1 uses 3-slot template for 3-burst");
        check(result.sheets[0].slots.length === 3, "Spread 1 has 3 slot assignments");
        check(result.sheets[0].label.includes("Chapter 1"), "Spread 1 labeled Chapter 1");

        // Spread 3: Event 2 (p5, p6) in 2-slot template
        check(result.sheets[2].templateId === "t-2-slot", "Spread 3 uses 2-slot template");
        check(result.sheets[2].slots.length === 2, "Spread 3 has 2 slot assignments");
        check(result.sheets[2].label.includes("Chapter 2"), "Spread 3 labeled Chapter 2");
    }

    // Test 5: generateAutoFlowSpreads (HERO_DYNAMIC strategy)
    {
        const photos = [
            { id: "p-hero", dateTaken: 1000, aiAnalysis: { aggregate: { rankScore: 95 } } }, // Standout hero
            { id: "p-normal-1", dateTaken: 2000, aiAnalysis: { aggregate: { rankScore: 60 } } },
            { id: "p-normal-2", dateTaken: 3000, aiAnalysis: { aggregate: { rankScore: 65 } } }
        ];

        const templates = [
            { id: "t-1-hero", name: "1-Hero", smartObjects: [{ layerId: 1 }] },
            { id: "t-2-slot", name: "2-Slot", smartObjects: [{ layerId: 1 }, { layerId: 2 }] }
        ];

        const result = generateAutoFlowSpreads({
            photos,
            templates,
            options: {
                strategy: AutoFlowStrategy.HERO_DYNAMIC,
                maxPhotosPerSpread: 2
            }
        });

        check(result.success === true, "Hero dynamic generation succeeded");
        check(result.sheets.length === 2, "Generated 2 spreads");
        check(result.sheets[0].templateId === "t-1-hero", "Hero photo received 1-hero template spread");
        check(result.sheets[0].slots[0].photoId === "p-hero", "Hero photo assigned to hero spread");
        check(result.sheets[1].templateId === "t-2-slot", "Remaining photos grouped in 2-slot spread");
    }

    // Test 6: AlbumSheetSchema SET_SHEETS mutation & Undo/Redo
    {
        const initialAlbum = {
            schemaVersion: 1,
            sheets: [
                { id: "old-sheet-1", templateId: "t-1", label: "Old Sheet 1" }
            ]
        };

        const newSheets = [
            { id: "new-spread-1", templateId: "t-1", label: "Auto Spread 1", slots: [{ slotId: 1, photoId: "p1", cropFocus: "center" }] },
            { id: "new-spread-2", templateId: "t-2", label: "Auto Spread 2", slots: [{ slotId: 1, photoId: "p2", cropFocus: "top" }] }
        ];

        let history = createAlbumSheetHistory(initialAlbum);

        const mutationResult = applyAlbumSheetHistoryMutation(history, {
            intent: AlbumSheetMutationIntent.SET_SHEETS,
            sheets: newSheets
        });

        check(mutationResult.accepted === true, "SET_SHEETS mutation accepted");
        check(mutationResult.changed === true, "SET_SHEETS changed history");
        history = mutationResult.history;
        check(history.present.sheets.length === 2, "Present has 2 new sheets");
        check(history.present.sheets[0].id === "new-spread-1", "Sheet 1 is new-spread-1");

        // Undo restores initial album sheets
        const undoResult = undoAlbumSheetHistory(history);
        check(undoResult.changed === true, "Undo changed history");
        history = undoResult.history;
        check(history.present.sheets.length === 1, "Undo restored 1 original sheet");
        check(history.present.sheets[0].id === "old-sheet-1", "Restored old-sheet-1");

        // Redo restores auto-flow sheets
        const redoResult = redoAlbumSheetHistory(history);
        check(redoResult.changed === true, "Redo changed history");
        history = redoResult.history;
        check(history.present.sheets.length === 2, "Redo restored 2 auto-flow sheets");
        check(history.present.sheets[0].id === "new-spread-1", "Redo restored new-spread-1");
    }

    // The spread plan reads the project target and chooses special pages automatically.
    {
        const html = ReactDOMServer.renderToStaticMarkup(<AutoFlowModal replacing target={40} events={[{ id: "wedding", name: "Wedding", photoCount: 247, lanes: [] }]} pages={[
            {id: "box", label: "Box", templates: [{id: "a", name: "Box A"}, {id: "b", name: "Box B"}]},
            {id: "cover", label: "Cover", templates: [{id: "c", name: "Cover A"}]}
        ]} />);
        check(html.includes("Preview plan") && html.includes("Generate spreads"), "Planning and generation are separate actions");
        check(!html.includes("Choose template") && !html.includes("id=\"spread-plan-target\""),
            "Special-page pickers and editable album targets are absent");
        check(html.includes("40 main spreads (±2)") && html.includes("247 photos") &&
            html.includes("Box, Cover, First Page and Last Page count separately"),
            "Auto Arrange shows the spread-only count before starting");

    }

    {
        const slotTemplate = size => ({id:`slots-${size}`, width:600, height:200,
            smartObjects:Array.from({length:size}, (_, index) => ({
                layerId:index+1, bounds:{left:index*600/size,right:(index+1)*600/size,top:0,bottom:200}
            }))});
        const templates = [2, 3, 4, 5, 6, 7, 8].map(slotTemplate);
        const sections = [7,9,41,146,22,22].map((count, event) => ({
            label:`Event ${event + 1}`, templates,
            photos:Array.from({length:count}, (_, index) => ({id:`${event}-${index}`}))
        }));
        const arranged = arrangeSpreadsAtCount(sections, 40, new Set(), new Map(), true);
        check(arranged.flat().length === 40, "Allocates an exact 40 spreads across 247 photos");
        check(arranged.every((sheets, index) =>
            sheets.flatMap(sheet => sheet.slots.map(slot => slot.photoId)).join(",") ===
                sections[index].photos.map(photo => photo.id).join(",")),
            "Preserves all photos once in each section and its sequence");
        const events = sections.map((section, index) => ({
            id: String(index), name: section.label, photoCount: section.photos.length,
            lanes: [{...section, id: String(index) + ":main"}]
        }));
        const options = {target: 40, counts: {"0": 2}, locks: {"0:main": [{start: 0, size: 2, templateId: "slots-2"}]},
            ratings: new Map(), importantIds: new Set(), photoKinds: new Map(), maxSpreads: 80};
        const preview = reviewAlbumSpreadPlan(events, options);
        check(preview.ready && preview.count === 40, "Preview fits the album target with a locked event");
        check(preview.rows[0].lanes[0].spreads.length === 2 && preview.rows[0].lanes[0].spreads[0].sheet.templateId === "slots-2",
            "Preview respects both the event count and PSD lock");
        check(preview.rows.every((row, index) => row.lanes.flatMap(lane => lane.spreads)
            .flatMap(spread => spread.sheet.slots.map(slot => slot.photoId)).join(",") ===
                sections[index].photos.map(photo => photo.id).join(",")),
            "Preview keeps each event in sequence and places every photo exactly once");
        const wrongCount = reviewAlbumSpreadPlan(events.slice(0, 2), {...options, counts: {"0": 4}});
        check(!wrongCount.ready && wrongCount.rows[0].issue.includes("4 requested"),
            "Preview identifies the event whose locked count is unavailable");
        const wrongTarget = reviewAlbumSpreadPlan(events.slice(0, 2), {...options, target: 1});
        check(!wrongTarget.ready && wrongTarget.count > 1 && wrongTarget.issue.includes("Closest feasible total"),
            "Preview offers the nearest feasible total without enabling generation");
        const fixed = {...options, counts: {"0": 2}, target: 4, maxSpreads: 20};
        const singleEvent = events.slice(0, 1);
        const flexible = reviewAlbumSpreadPlan(singleEvent, {...fixed, tolerance: 2});
        check(flexible.ready && flexible.count === 2, "Accepts a feasible plan two spreads below target");
        const above = reviewAlbumSpreadPlan(singleEvent, {...fixed, target: 1, tolerance: 2});
        check(above.ready && above.count === 2, "Accepts a feasible plan above target");
        check(!reviewAlbumSpreadPlan(singleEvent, {...fixed, target: 5, tolerance: 2}).ready,
            "A plan outside the project's tolerance still needs attention");
        const portraitCover = {id: "portrait", smartObjects: [{bounds: {left:0, top:0, right:100, bottom:150}}]};
        const landscapeCover = {id: "landscape", smartObjects: [{bounds: {left:0, top:0, right:150, bottom:100}}]};
        check(selectSpecialPageTemplate({width:100, height:150}, [landscapeCover, portraitCover]).id === "portrait",
            "Chooses special-page PSD by photo orientation");
        check(selectSpecialPageTemplate({width:100, height:150}, [landscapeCover, portraitCover], "landscape").id === "landscape",
            "Preserves a valid existing special-page template");
        const album = projectAlbumSettings({type:"layflat", width:"36", height:"12", ppi:"300", targetSpreads:"40"});
        check(matchesAlbumSpreadSize({width:10800, height:3600}, album) &&
            !matchesAlbumSpreadSize({width:9000, height:3600}, album), "Only matching PSD canvas sizes are eligible");

        const coupleOptions = {...options, target: null, counts: {}, locks: {}, ratings: new Map()};
        const makePhoto = (id, aspect, rating) => {
            coupleOptions.ratings.set(id, rating);
            return {id, width: aspect * 100, height: 100};
        };
        const makeTemplate = (id, frames) => ({id, width: 600, height: 200,
            smartObjects: frames.map(([left, top, right, bottom], index) =>
                ({layerId: index + 1, bounds: {left, top, right, bottom}}))});
        const bleed = makeTemplate("bleed", [[0,0,300,200],[300,0,600,200]]);
        const inset = makeTemplate("inset", [[12,10,288,190],[312,10,588,190]]);
        const hero = makeTemplate("portrait-hero", [[2,0,140,200],[150,0,290,89],[150,102,290,191],[302,0,600,200]]);
        function reviewCouple(photos, templates, overrides = {}) {
            return reviewAlbumSpreadPlan([{id: "couple", name: "Couple", photoCount: photos.length, lanes:
                [{id: "couple:portrait", label: "Couple Portraits", portrait: true, photos, templates}]}], {...coupleOptions, ...overrides});
        }
        const fourLandscapes = Array.from({length:4}, (_, index) => makePhoto("land-" + index, 1.5, 5));
        const twoPairs = reviewCouple(fourLandscapes, [bleed, inset]);
        check(twoPairs.ready && twoPairs.count === 2 &&
            new Set(twoPairs.rows[0].lanes[0].spreads.map(spread => spread.sheet.templateId)).size === 2,
            "Adjacent 5-star landscapes use two slots and consecutive spreads vary in layout");
        const portrait = makePhoto("portrait", .7, 5);
        const portraitPair = reviewCouple([portrait, fourLandscapes[0]], [bleed, inset]);
        const portraitFallback = portraitPair.rows[0].lanes[0].spreads[0];
        check(portraitPair.ready && portraitFallback.notice.includes("Couple Portrait layout adjusted") &&
            !portraitFallback.sheet.slotLayout?.length &&
            !portraitFallback.sheet.slots[0].fitMode,
            "Fallback retains the PSD slot and crops the portrait to fill it");
        const support1 = makePhoto("support-1", 1.5, 3);
        const support2 = makePhoto("support-2", 1.5, 3);
        const portraitSequence = reviewCouple([portrait, support1, support2, fourLandscapes[0]], [hero, bleed]);
        check(portraitSequence.ready && portraitSequence.rows[0].lanes[0].spreads[0].sheet.templateId === "portrait-hero",
            "A 5-star portrait and two 3-star details can share one half in sequence");
        const shortGroup = [support1, support2];
        const reviewPair = reviewCouple(shortGroup, [bleed]);
        check(reviewPair.ready && reviewPair.count === 1 && reviewPair.rows[0].lanes[0].spreads[0].notice,
            "A two-photo lower-rated sequence receives a marked fallback spread");
        const approvedPair = reviewCouple(shortGroup, [bleed], {reviewedTails: {"couple:portrait": {start: 0, templateId: "bleed"}}});
        check(approvedPair.ready && approvedPair.count === 1, "Accepting the matching PSD enables the reviewed two-photo tail");
        const last = makePhoto("tail", 1.5, 3);
        const leftover = reviewCouple([...fourLandscapes, last], [bleed, inset]);
        const leftoverSpread = leftover.rows[0].lanes[0].spreads.at(-1);
        check(leftover.ready && leftoverSpread.photos[0].id === last.id &&
            leftoverSpread.notice.includes("1 slot left empty") && !leftoverSpread.sheet.notice,
            "A single leftover uses a multi-slot PSD with one empty slot and a preview-only notice");
        const mainPhotos = [makePhoto("main-low", 1.5, 3), makePhoto("main-high", 1.5, 5)];
        const uneven = makeTemplate("uneven", [[0,0,330,200],[335,20,595,180]]);
        const exceptionPlan = reviewAlbumSpreadPlan([{id:"main",name:"Main",photoCount:2,lanes:[
            {id:"main:main",label:"Main",photos:mainPhotos,templates:[uneven]}]}], coupleOptions);
        check(exceptionPlan.ready && exceptionPlan.rows[0].lanes[0].spreads[0].notice.includes("5-star") &&
            exceptionPlan.rows[0].lanes[0].spreads[0].sheet.slots.map(slot=>slot.photoId).join(",") === "main-low,main-high",
            "Unavailable hero sizes produce a marked spread without moving either photo");
        const groupPhotos = Array.from({length: 26}, (_, index) => makePhoto("group-" + index, index === 3 ? .68 : 1.5, 3));
        const groupOptions = {...coupleOptions, target: null};
        const group = reviewAlbumSpreadPlan([{id: "group", name: "Group Photos", photoCount: groupPhotos.length,
            lanes: [{id: "group:main", label: "Main", group: true, photos:groupPhotos, templates:[slotTemplate(8), slotTemplate(5)]}]}],
        groupOptions);
        const groupSpreads = group.rows[0].lanes[0].spreads;
        check(group.ready && groupSpreads.every(spread => spread.sheet.templateId === "slots-8"),
            "Group layouts use the approved grid even when an unrelated five-slot PSD is registered");
        check(groupSpreads.every(spread => !spread.sheet.slotLayout?.length),
            "Group spreads inherit PSD geometry even when the photo orientation differs");
        check(groupSpreads.at(-1).size >= 4 && groupSpreads.reduce((count, spread) => count + spread.size, 0) === groupPhotos.length,
            "An unmatched Group tail is balanced across the last two grids without dropping photos");
        const pairsOnly = {...sections[0], photos:sections[0].photos.slice(0,4), templates:[slotTemplate(2)]};
        assert.throws(() => arrangeSpreadsAtCount([pairsOnly], 3, new Set(), new Map(), true),
            /exactly 3 spreads.*below it is 2/);
        assert.throws(() => arrangeSpreadsAtCount([pairsOnly], 1, new Set(), new Map(), true),
            /exactly 1 spreads.*minimum possible is 2 spreads/);
        check(true, "Reports infeasible exact counts without substituting another count");
    }

    {
        const slot = (layerId, left, right, bottom) => ({layerId, bounds: {left, right, top: 0, bottom}});
        const templates = [
            {id: "right-hero", smartObjects: [slot(1, 0, 20, 50), slot(2, 50, 100, 70)]},
            {id: "paired", smartObjects: [slot(3, 50, 100, 70), slot(4, 0, 50, 70)]}
        ];
        const photos = ["a", "b", "c", "d"].map(id => ({id}));
        const sheets = arrangeCompleteSpreads(photos, templates, new Set(["b", "c", "d"]));
        check(sheets.map(sheet => sheet.templateId).join(",") === "right-hero,paired",
            "Use a large hero for a single Important photo and a balanced spread for two");
        check(sheets.flatMap(sheet => sheet.slots.map(slot => slot.photoId)).join(",") === "a,b,c,d",
            "Preserve photo sequence once across all spreads");
        check(sheets[1].slots.map(slot => slot.slotId).join(",") === "4,3",
            "The paired photos appear left then right regardless of layer order");
        const albumPhotos = Array.from({length: 28}, (_, i) => ({id: String(i)}));
        const fallback = arrangeCompleteSpreads(albumPhotos, [templates[0]], new Set(["0", "2", "4"]));
        check(fallback.length === 14 && fallback.every(sheet => sheet.slots.length === 2),
            "An asymmetric PSD still fills 14 spreads when its largest slot conflicts with sequence");
        check(fallback.flatMap(sheet => sheet.slots.map(slot => slot.photoId)).join(",") === albumPhotos.map(photo => photo.id).join(","),
            "Fallback keeps the full sequence without duplicates");
        assert.throws(() => arrangeCompleteSpreads(photos.slice(0, 3), templates, new Set()), /Cannot fully arrange/);
        const halves = {...templates[1], width: 100, height: 70};
        const narrow = {...templates[0], width: 100, height: 70};
        const hero = arrangeCompleteSpreads(photos.slice(0, 2), [narrow, halves], new Set(), new Map([["a", 5]]));
        check(hero[0].templateId === "paired" && hero[0].slots[0].slotId === 4,
            "Five-star photo gets an actual half-sheet slot at its original sequence position");
        assert.throws(() => arrangeCompleteSpreads(photos.slice(0, 2), [narrow], new Set(), new Map([["a", 5]])),
            /half-spread slot/);
        const rated = arrangeCompleteSpreads(photos.slice(0, 2), [halves, narrow], new Set(), new Map([["b", 4], ["a", 1]]));
        check(rated[0].templateId === "right-hero", "Four-star photo gets priority for the larger slot");
        const odd = albumPhotos.slice(0, 27);
        const adapted = arrangeCompleteSpreads(odd, [narrow], new Set(), new Map([["0", 5], ["1", 4]]), true);
        check(adapted.length === 14 && adapted.flatMap(sheet => sheet.slots.map(slot => slot.photoId)).join(",") === odd.map(photo => photo.id).join(","),
            "Adapt existing 2-slot templates for an odd count while preserving all photo positions");
        check(adapted[0].slotLayout[0].width === 0.5 && adapted[0].slotLayout[1].width < 0.5,
            "The derived spread gives 5 stars a half sheet and 4 stars the secondary slot");
        check(adapted.some(sheet => sheet.slots.length === 1 && sheet.slotLayout.some(slot => slot.deleted)),
            "The one-photo spread suppresses the unused placeholder");
        assert.throws(() => arrangeCompleteSpreads(odd, [halves], new Set(),
            new Map([["0", 5], ["1", 4]]), true, true), /at least two photos/);
        const three = {...halves, id:"three", smartObjects: [
            slot(4,0,50,70),slot(3,51,78,50),slot(5,79,100,50)
        ]};
        const trial = arrangeCompleteSpreads(odd, [halves, three], new Set(), new Map(), true, true);
        check(trial.every(sheet => sheet.slots.length >= 2) &&
            trial.flatMap(sheet => sheet.slots).length === odd.length,
            "Trial finds a complete multi-photo partition for an odd sequence");
        check(arrangeCompleteSpreads([], [], new Set()).length === 0, "A special-pages-only album needs no main spreads");
    }

    {
        const slot = (layerId, left, top, right, bottom) => ({layerId, bounds:{left, top, right, bottom}});
        const template = (id, smartObjects) => ({id, width:300, height:100, smartObjects});
        const landscape = template("landscape", [slot(1,0,0,150,100), slot(2,150,0,300,100)]);
        const pairA = template("portrait-a", [slot(1,20,0,85,100), slot(2,170,0,235,100)]);
        const pairB = template("portrait-b", [slot(1,35,0,100,100), slot(2,210,0,275,100)]);
        const sameGeometry = {...pairA, id:"another-file-same-layout"};
        const photos = Array.from({length:6}, (_, index) => ({
            id:String(index), width:2000, height:3000
        }));
        const plan = arrangeCompleteSpreads(photos, [landscape, pairA, sameGeometry, pairB], new Set(), new Map(), true);
        check(plan.length === 3 && plan.every(sheet => sheet.templateId !== landscape.id),
            "Auto Arrange chooses portrait slots for a sequence of portrait photos");
        check(plan[0].templateId === plan[2].templateId &&
            plan.some(sheet => sheet.templateId === pairB.id) &&
            plan.some(sheet => sheet.templateId === pairA.id),
            "Distinct geometries alternate, even when a second PSD repeats the same layout");
        check(plan.flatMap(sheet => sheet.slots.map(slot => slot.photoId)).join(",") === "0,1,2,3,4,5",
            "Orientation and layout variety preserve every photo's sequence position");
        const hero = arrangeCompleteSpreads(photos.slice(0, 2), [landscape], new Set(),
            new Map([["0", 5]]), true);
        check(hero[0].slots[0].fitMode === "fit",
            "An unavoidable portrait-in-half-spread uses Fit instead of cropping");
    }

    {
        const slot = (layerId, left, top, right, bottom) => ({layerId,bounds:{left,top,right,bottom}});
        const template = (id, smartObjects) => ({id,width:300,height:100,smartObjects});
        const sparse = template("sparse", [slot(1,0,0,150,75),slot(2,155,0,220,40),slot(3,230,0,296,40)]);
        const group = template("group", [slot(1,0,0,96,68),slot(2,102,0,198,68),slot(3,204,0,300,68)]);
        const pair = template("pair", [slot(1,0,0,145,96),slot(2,155,0,300,96)]);
        const photos = Array.from({length:7}, (_, index) => ({id:String(index),width:3000,height:2000}));
        const ratings = new Map(photos.map(photo => [photo.id,3]));
        const plan = arrangeCompleteSpreads(photos, [sparse, pair, group], new Set(), ratings, true, true);
        check(plan.length === 3 && plan.every(sheet => sheet.slots.length > 1),
            "Trial uses a multi-photo partition when one preserves the full sequence");
        check(plan.some(sheet => sheet.templateId === group.id) && plan.every(sheet => sheet.templateId !== sparse.id),
            "An equal-rated landscape group uses larger, similarly sized slots");
    }

    {
        const template = count => ({
            id:String(count), width:300, height:100, arrangeCategory:"couplePortraits",
            smartObjects:Array.from({length:count}, (_, i) => ({
                layerId:i+1, bounds:{left:i*300/count, right:(i+1)*300/count, top:0, bottom:100}
            }))
        });
        const photos = Array.from({length:10}, (_, i) => ({id:String(i), width:700, height:1000}));
        const kinds = new Map(photos.map(photo => [photo.id,"couple"]));
        const catalog = [2,3,4,5,6,10].map(template);
        const six = arrangeCompleteSpreads(photos.slice(0,6), catalog, new Set(), new Map(), true, true, kinds);
        check(six.length === 1 && six[0].slots.length === 6, "A six-photo portrait run uses the 5+1 exception");
        const five = arrangeCompleteSpreads(photos.slice(0,5), catalog, new Set(), new Map(), true, true, kinds);
        check(five.every(sheet => sheet.slots.length >= 2 && sheet.slots.length <= 5),
            "Portrait layouts assign between two and five when a six-photo remainder is absent");
        assert.throws(() => arrangeCompleteSpreads(photos.slice(0,1), [template(1)], new Set(),
            new Map([["0",5]]), true, true, kinds), /at least two photos/);
    }

    {
        const slot = (layerId,left,top,right,bottom) => ({layerId,bounds:{left,top,right,bottom}});
        const template = (id, smartObjects) => ({id,width:300,height:100,smartObjects});
        const oversized = template("oversized", [slot(1,0,0,140,90),slot(2,5,91,70,100),
            slot(3,75,91,140,100),slot(4,150,0,300,100)]);
        const quarter = template("quarter", [slot(1,0,0,145,50),slot(2,2,55,69,94),
            slot(3,74,55,143,94),slot(4,150,0,300,100)]);
        const photos = Array.from({length:4}, (_, i) => ({id:String(i),width:3000,height:2000}));
        const ratings = new Map([["0",4],["1",3],["2",2],["3",5]]);
        const kinds = new Map([["0","group"]]);
        const plan = arrangeCompleteSpreads(photos,[oversized,quarter],new Set(),ratings,true,true,kinds);
        check(plan[0].templateId === "quarter" && plan[0].slots[0].photoId === "0",
            "A marked 4-star group gets a quarter-sheet slot with two lower-rated images underneath");
    }

    {
        const photos = ["g1", "g2", "b1", "b2"].map(id => ({id, width:1500, height:1000}));
        const eventIds = new Map([["g1","groom"],["g2","groom"],["b1","bride"],["b2","bride"]]);
        const template = count => ({id:String(count), width:300, height:100,
            smartObjects:Array.from({length:count}, (_, index) => ({
                layerId:index + 1, bounds:{left:index * 60, right:index * 60 + 60, top:0, bottom:40}
            }))});
        const plan = arrangeCompleteSpreads(photos, [template(2),template(4)], new Set(),
            new Map(), true, true, new Map(), eventIds);
        check(plan.length === 2 && plan.every(sheet => new Set(sheet.slots.map(slot => eventIds.get(slot.photoId))).size === 1),
            "Distinct album events stay on their own spreads when compatible layouts are available");
        check(plan.flatMap(sheet => sheet.slots.map(slot => slot.photoId)).join(",") === "g1,g2,b1,b2",
            "Avoiding mixed-event spreads preserves the arranged order");
    }

    // Test 8: 2-slot template + requested max 3 -> effective capacity clamped to 2
    {
        const photos = [
            { id: "p1", dateTaken: 1000 },
            { id: "p2", dateTaken: 2000 },
            { id: "p3", dateTaken: 3000 }
        ];
        const templates = [
            { id: "t-22", name: "22.psd", smartObjects: [{ layerId: 2, layerName: "ZWK02241" }, { layerId: 4, layerName: "ZWK02262" }] }
        ];

        const result = generateAutoFlowSpreads({
            photos,
            templates,
            options: {
                strategy: AutoFlowStrategy.CHRONOLOGICAL_BURST,
                maxPhotosPerSpread: 3 // Requested 3, but template only has 2 slots
            }
        });

        check(result.success === true, "Auto-flow generation succeeded");
        // With 3 photos and max 2 per spread, should produce 2 spreads (2 photos on Spread 1, 1 photo on Spread 2)
        check(result.sheets.length === 2, "Generated 2 spreads for 3 photos with 2-slot template");
        check(result.sheets[0].slots.length === 2, "Spread 1 has exactly 2 slot assignments, not 3");
        check(result.sheets[1].slots.length === 1, "Spread 2 has 1 slot assignment");
        check(result.sheets[0].slots.every(s => s.slotId === 2 || s.slotId === 4), "Spread 1 slots match real template smartObjects");
    }

    // Test 9: 31 photos + one 2-slot template + requested max 3 -> estimated spreads = 16
    {
        const photos = Array.from({ length: 31 }, (_, i) => ({
            id: `photo-${i + 1}`,
            name: `Photo_${i + 1}.jpg`,
            dateTaken: 1700000000000 + i * 60000,
            culling: { status: CullingStatus.KEPT }
        }));
        const templates = [
            {
                id: "template-22",
                name: "22.psd",
                smartObjects: [
                    { layerId: 2, layerName: "ZWK02241" },
                    { layerId: 4, layerName: "ZWK02262" }
                ]
            }
        ];

        const result = generateAutoFlowSpreads({
            photos,
            templates,
            options: {
                strategy: AutoFlowStrategy.CHRONOLOGICAL_BURST,
                maxPhotosPerSpread: 3
            }
        });

        check(result.success === true, "Auto-flow generation for 31 photos succeeded");
        check(result.sheets.length === 16, `Expected ceil(31/2) = 16 spreads, got ${result.sheets.length}`);
        check(result.summary.totalSheets === 16, `Summary totalSheets is 16, got ${result.summary.totalSheets}`);
        check(result.summary.totalPhotosPlaced === 31, `Summary totalPhotosPlaced is 31, got ${result.summary.totalPhotosPlaced}`);

    }

    // Test 10: 32 photos / capacity 2 + BALANCED -> exactly 16 spreads, every spread 2/2
    {
        const photos = Array.from({ length: 32 }, (_, i) => ({
            id: `photo-${i + 1}`,
            name: `Photo_${i + 1}.jpg`,
            dateTaken: 1700000000000 + i * 60000,
            culling: { status: CullingStatus.KEPT }
        }));
        const templates = [
            {
                id: "template-22",
                name: "22.psd",
                smartObjects: [
                    { layerId: 2, layerName: "ZWK02241" },
                    { layerId: 4, layerName: "ZWK02262" }
                ]
            }
        ];

        const result = generateAutoFlowSpreads({
            photos,
            templates,
            options: {
                strategy: AutoFlowStrategy.BALANCED,
                maxPhotosPerSpread: 3
            }
        });

        check(result.success === true, "Test 10: Balanced auto-flow for 32 photos succeeded");
        check(result.sheets.length === 16, `Test 10: Expected 16 spreads, got ${result.sheets.length}`);
        check(result.summary.totalSheets === 16, "Test 10: Summary totalSheets is 16");
        check(result.summary.totalPhotosPlaced === 32, "Test 10: Summary totalPhotosPlaced is 32");
        check(result.sheets.every(s => s.slots.length === 2), "Test 10: Every spread has exactly 2/2 slots assigned");
    }

    // Test 11: 31 photos / capacity 2 + BALANCED -> 16 spreads, first 15 are 2/2, final is 1/2
    {
        const photos = Array.from({ length: 31 }, (_, i) => ({
            id: `photo-${i + 1}`,
            name: `Photo_${i + 1}.jpg`,
            dateTaken: 1700000000000 + i * 60000,
            culling: { status: CullingStatus.KEPT }
        }));
        const templates = [
            {
                id: "template-22",
                name: "22.psd",
                smartObjects: [
                    { layerId: 2, layerName: "ZWK02241" },
                    { layerId: 4, layerName: "ZWK02262" }
                ]
            }
        ];

        const result = generateAutoFlowSpreads({
            photos,
            templates,
            options: {
                strategy: AutoFlowStrategy.BALANCED,
                maxPhotosPerSpread: 3
            }
        });

        check(result.success === true, "Test 11: Balanced auto-flow for 31 photos succeeded");
        check(result.sheets.length === 16, `Test 11: Expected 16 spreads, got ${result.sheets.length}`);
        check(result.sheets.slice(0, 15).every(s => s.slots.length === 2), "Test 11: First 15 spreads are 2/2");
        check(result.sheets[15].slots.length === 1, "Test 11: Final spread is 1/2");
    }

    // Test 12: Multiple odd chapter/group counts totaling an even number (32) still globally pack to exact capacity (16) in Balanced Density
    {
        // 5 chapters with odd photo counts: 3, 7, 5, 9, 8 = 32 photos total
        // In event-fragmented strategies, odd counts would cause 2+4+3+5+4 = 18 spreads.
        // In Balanced Density, global packing must produce exactly ceil(32/2) = 16 spreads.
        const chapterCounts = [3, 7, 5, 9, 8];
        const photos = [];
        let photoIndex = 1;
        let baseTime = 1700000000000;

        for (const count of chapterCounts) {
            for (let c = 0; c < count; c++) {
                photos.push({
                    id: `p-${photoIndex}`,
                    name: `P_${photoIndex}.jpg`,
                    dateTaken: baseTime + c * 1000,
                    culling: { status: CullingStatus.KEPT }
                });
                photoIndex++;
            }
            // 2-hour gap between chapters
            baseTime += 7200000;
        }

        check(photos.length === 32, "Test 12: Total photos is 32 across 5 chapters");

        const templates = [
            {
                id: "template-22",
                name: "22.psd",
                smartObjects: [
                    { layerId: 2, layerName: "ZWK02241" },
                    { layerId: 4, layerName: "ZWK02262" }
                ]
            }
        ];

        const result = generateAutoFlowSpreads({
            photos,
            templates,
            options: {
                strategy: AutoFlowStrategy.BALANCED,
                maxPhotosPerSpread: 2,
                eventGapMinutes: 30
            }
        });

        check(result.sheets.length === 16, `Test 12: Balanced Density produced exactly 16 spreads, got ${result.sheets.length}`);
        check(result.sheets.every(s => s.slots.length === 2), "Test 12: Every spread is 2/2 without chapter-boundary gaps");
    }

    {
        const events = editEvent({items: []}, "new", "", [], "Portaits, typo", "family");
        const renamed = editEvent(events, "rename", events.items[0].chapterId, [], "Couple portraits, renamed");
        const event = renamed.items[0];
        check(event.templateGroup === "family", "Renaming preserves the saved template group ID");
        check(designPhotoSection({event, portrait:true}) === "family", "Saved mapping wins over names and portrait hints");
        check(autoArrangeSectionLanes([{id:"p"}], event, event.chapterId, () => true)[0].section === "family",
            "Auto Arrange uses the same saved template group");
    }

    {
        const mappila = weddingPresetRows("wedding-reception", "kerala-muslim");
        check(mappila.some(row => row.name === "Mailanchi" && row.selected) &&
            mappila.some(row => row.name === "Oppana" && row.selected) &&
            mappila.every(row => !["Roka", "Roka / Engagement", "Nichayathartham", "Haldi", "Sangeet"].includes(row.name)),
            "Mappila preset includes its own events and excludes unrelated customs");
        const hindu = weddingPresetRows("wedding", "north-hindu");
        check(hindu.some(row => row.name === "Haldi") && !hindu.some(row => row.name === "Walima"),
            "North Indian Hindu preset uses its own events");
        const reception = weddingPresetRows("reception", "tamil-muslim").filter(row => row.selected);
        check(reception.every(row => row.section === "Reception"), "Reception-only selects reception events");
        const rows = weddingPresetRows("wedding-reception", "tamil-muslim").filter(row => row.selected);
        check(rows.some(row => row.name === "Nikah"), "Tamil Muslim selects Nikah");
        const previous = {items: [{chapterId:"chapter-1", name:"Nikah", photoKeys:["p1-0123456789abcdef"]}]};
        const preset = applyWeddingPresetEvents(previous, rows);
        const nikah = preset.items.find(item => item.chapterId === "chapter-1");
        check(nikah.photoKeys[0] === "p1-0123456789abcdef" && nikah.templateGroup === "main", "Preset keeps assignments and persists mappings");
        check(preset.items.map(item => item.name).join(",") === rows.map(row => row.name).join(","), "Preset follows preview order");
        const repeated = applyWeddingPresetEvents(preset, rows);
        check(repeated.items.length === preset.items.length && repeated.weddingPreset, "Reusing a preset keeps one event per name");
        const groups = preset.items.find(item => item.name === "Reception Stage Groups");
        check(designPhotoSection({event:groups}) === "group", "Preset mapping routes stage groups to the Group PSDs");
    }

    console.info(`PASS ALB-082: All assertions passed (${assertions} assertions).`);
}

runAlb082Tests().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
