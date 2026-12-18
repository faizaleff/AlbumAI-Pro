const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load(relative, names) {
    // These helpers use standard JavaScript only; no browser or Photoshop host
    // is needed to check font identity and preview measurement ownership.
    const source = fs.readFileSync(path.join(__dirname, relative), "utf8")
        .replace(/^import \{app\} from "photoshop";$/m, "const app = {fonts: []};")
        .replace(/export function /g, "function ");
    const scope = {};
    vm.runInNewContext(source + "\nthis.api = {" + names.join(",") + "};", scope);
    return scope.api;
}
const {previewFontStyle} = load("../src/services/TextFontCatalog.js", ["previewFontStyle"]);
const {registerTextGeometry, readTextGeometry} = load("../src/components/TextPreviewGeometry.js", ["registerTextGeometry", "readTextGeometry"]);
const {capturedTextScale, paragraphPreviewWidth, textStyleDiffers} = load("../src/components/TextPreviewMetrics.js", ["capturedTextScale", "paragraphPreviewWidth", "textStyleDiffers"]);
let checks = 0;
const check = (condition, label) => { assert.ok(condition, label); checks++; };

const face = {id: "AvenirNext-DemiBoldItalic", name: "Avenir Next Demi Bold Italic", family: "Avenir Next", style: "Demi Bold Italic"};
const exact = previewFontStyle(face);
check(exact.fontFamily === '"Avenir Next Demi Bold Italic", "Avenir Next", "AvenirNext-DemiBoldItalic"',
    "full installed face precedes family fallback so a non-Regular face does not silently become Regular");
check(exact.fontWeight === 600 && exact.fontStyle === "italic", "Demi Bold Italic retains semibold weight and italic style");
for (const [style, weight] of [
    ["Regular", 400], ["Plain", 400], ["Thin", 100], ["Hairline", 100],
    ["Extra Light", 200], ["Ultra-Light", 200], ["Light", 300], ["Medium", 500],
    ["Semi Bold", 600], ["DemiBold", 600], ["Bold", 700], ["ExtraBold", 800],
    ["Ultra Bold", 800], ["Black", 900], ["Heavy", 900], ["Ultra Black", 950]
]) {
    check(previewFontStyle({name: "Family " + style, family: "Family", style}).fontWeight === weight,
        style + " maps to its exact CSS weight instead of a generic bold/regular choice");
}
check(previewFontStyle({style: "Oblique"}).fontStyle === "italic", "oblique face maps to the italic style supported by UXP");
check(previewFontStyle({style: "Light"}, {fauxBold: true}).fontWeight === 700, "faux bold upgrades a lighter face");
check(previewFontStyle({style: "Black"}, {fauxBold: true}).fontWeight === 900, "faux bold does not downgrade an already heavier face");
check(previewFontStyle({style: "Regular"}, {fauxItalic: true}).fontStyle === "italic", "faux italic remains independent of face name");
check(previewFontStyle({id: "Caption-ExtraBoldItalic"}).fontWeight === 800 && previewFontStyle({id: "Caption-ExtraBoldItalic"}).fontStyle === "italic",
    "missing family metadata still preserves weight and slant from an exact face id");
check(previewFontStyle({name: "Arial", family: "Arial", id: "Arial"}).fontFamily === '"Arial"', "duplicate font names are not repeated");
check(previewFontStyle({name: 'Face "Quoted"', family: "Back\\Slash"}).fontFamily === '"Face \\"Quoted\\"", "Back\\\\Slash"',
    "font names safely quote embedded punctuation");
check(previewFontStyle().fontFamily === '"Arial"' && previewFontStyle().fontWeight === 400,
    "missing face falls back predictably without invalid CSS");

const frame = {left: 100, top: 50, width: 400, height: 200};
const rootA = {getBoundingClientRect: () => frame};
const rootB = {getBoundingClientRect: () => ({left: 0, top: 0, width: 200, height: 100})};
const rect = {left: 140, top: 70, width: 80, height: 20};
check(readTextGeometry(rootA, 7) === null, "uncaptured layer has no geometry");
const releaseA = registerTextGeometry(rootA, 7, rect);
const a = readTextGeometry(rootA, "7");
check(a.x === .1 && a.y === .1 && a.width === .2 && a.height === .1, "measured bounds normalize against their own preview frame");
check(readTextGeometry(rootB, 7) === null, "shared template layer id cannot leak measurements into another spread or thumbnail");
const releaseB = registerTextGeometry(rootB, "7", {left: 80, top: 30, width: 60, height: 10});
check(readTextGeometry(rootB, 7).x === .4 && readTextGeometry(rootA, 7).x === .1, "two mounted previews retain independent measurements for the same layer id");
releaseA();
check(readTextGeometry(rootA, 7) === null && readTextGeometry(rootB, 7).x === .4, "unmounting one preview cleans only its own layer");

const oldRelease = registerTextGeometry(rootA, 7, rect);
const newRect = {...rect, left: 180, width: 120};
const newRelease = registerTextGeometry(rootA, "7", newRect);
oldRelease();
check(readTextGeometry(rootA, 7).x === .2 && readTextGeometry(rootA, 7).width === .3,
    "stale effect cleanup cannot delete newer geometry for the same mounted preview and layer");
newRelease();newRelease();
check(readTextGeometry(rootA, 7) === null, "cleanup is safe to repeat and releases the last registered layer");

let liveRect = rect;
const releaseLive = registerTextGeometry(rootA, "live", () => ({getBoundingClientRect: () => liveRect}));
liveRect = {...rect, left: 220, height: 40};
check(readTextGeometry(rootA, "live").x === .3 && readTextGeometry(rootA, "live").height === .2,
    "moving or resizing visible glyphs is measured live instead of retaining stale bounding boxes");
const explicit = readTextGeometry(rootA, "live", {left: 20, top: 10, width: 800, height: 400});
check(explicit.x === .25 && explicit.y === .15 && explicit.width === .1, "an explicit current preview frame overrides cached root bounds");
releaseLive();
registerTextGeometry(rootA, "detached", () => {throw Error("detached");});
check(readTextGeometry(rootA, "detached") === null, "a detached native node fails safely while previews switch");
for (const invalid of [null, {...rect, width: 0}, {...rect, height: -1}, {...rect, left: NaN}, {...rect, top: Infinity}]) {
    registerTextGeometry(rootA, "invalid", invalid);
    check(readTextGeometry(rootA, "invalid") === null, "invalid or invisible glyph measurements never become selectable boxes");
}
registerTextGeometry(rootA, "valid", rect);
check(readTextGeometry(rootA, "valid", {...frame, width: 0}) === null, "a hidden zero-width preview does not produce infinite coordinates");
check(typeof registerTextGeometry(null, 7, rect) === "function" && readTextGeometry(null, 7) === null,
    "unmounted preview registration and lookup remain harmless");
check(typeof registerTextGeometry(rootA, null, rect) === "function" && readTextGeometry(rootA, "null") === null,
    "missing layer ids are not registered as a shared accidental key");
releaseB();
check(readTextGeometry(rootB, 7) === null, "thumbnail cleanup removes its final measurement");

const transformed = {textTransform: {xx: -2, xy: 0, yx: 0, yy: 3}};
const transform = capturedTextScale(transformed, 40, 1000, .2);
check(transform.x === 2 && transform.y === 3, "captured native transform preserves independent x/y magnitudes without flipping CSS glyphs");
const rotated = capturedTextScale({textTransform: {xx: 0, xy: 2, yx: -3, yy: 0}}, 40, 1000, .2);
check(rotated.x === 2 && rotated.y === 3, "rotated native transform keeps font scale independent of orientation");
check(capturedTextScale({textTransform: {xx: 0, xy: 0, yx: 0, yy: 0}}, 40, 1000, .2).x === .01,
    "degenerate captured transform cannot make draft glyphs infinitely small");
const cachedText = {spriteSrc: "native-glyphs", width: .3};
const cachedScale = capturedTextScale(cachedText, 40, 1000, .2);
check(cachedScale.x === 1.5 && cachedScale.y === 1.5, "legacy point-text sprite calibrates against captured original glyph width at current preview scale");
const explicitTransform = capturedTextScale({...cachedText, ...transformed}, 40, 1000, .2);
check(explicitTransform.x === 2 && explicitTransform.y === 3, "captured native transform takes precedence over legacy sprite calibration");
check(capturedTextScale({...cachedText, textTransform: {xx: NaN, xy: 0, yx: 0, yy: 1}}, 40, 1000, .2).x === 1.5,
    "malformed transform can use valid legacy point-text calibration");
check(capturedTextScale({width: .3}, 40, 1000, .2).x === 1, "new draft text is never calibrated from estimated text box width");
check(capturedTextScale({...cachedText, isParagraphText: true}, 40, 1000, .2).x === 1,
    "paragraph container width is not mistaken for glyph scale");
check(capturedTextScale(cachedText, 0, 1000, .2).x === 1 && capturedTextScale(cachedText, .1, 1000, .2).x === 1,
    "missing or implausible original glyph measurements keep a safe unit scale");

const metadata = {width: 1000, height: 600, resolution: 200};
const paragraph = {isParagraphText: true, width: .3, paragraphBounds: {left: 20, right: 80}, paragraphBoundsUnit: "pixelsUnit"};
check(paragraphPreviewWidth(paragraph, metadata, .2) === 12, "pixel-valued paragraph bounds apply only the preview scale, not ppi conversion");
check(paragraphPreviewWidth(paragraph, metadata, .2, 1.5) === 18, "paragraph width applies native horizontal transform exactly once");
check(Math.abs(paragraphPreviewWidth({...paragraph, paragraphBoundsUnit: "pointsUnit"}, metadata, .2) - 100/3) < 1e-9,
    "only explicitly point-valued paragraph bounds convert 200ppi points to document pixels");
check(paragraphPreviewWidth({...paragraph, paragraphBoundsUnit: "unknown"}, metadata, .2) === 60,
    "unknown paragraph units fall back to normalized captured document bounds");
check(paragraphPreviewWidth({...paragraph, paragraphBounds: {left: 80, right: 20}}, metadata, .2) === 60,
    "invalid paragraph bounds use captured width instead of an inverted text box");
check(paragraphPreviewWidth({...paragraph, isParagraphText: false}, metadata, .2) === undefined,
    "point text remains intrinsic and cannot wrap to an obsolete paragraph box");
check(!textStyleDiffers({fontSize:87.910652,fontFamily:"Arial-BoldMT"},{fontSize:87.910651,fontFamily:"Arial-BoldMT"}),
    "native float quantization cannot keep an already applied title hidden beneath draft glyphs");
check(textStyleDiffers({fontSize:30.26579},{fontSize:87.910651}),
    "an actual native size mismatch remains visible to draft comparison");
check(textStyleDiffers({fontFamily:"ArialMT"},{fontFamily:"Arial-BoldMT"}),
    "a requested different face still displays its live draft");
check(!textStyleDiffers({previewStyle:{tracking:12.00001}},{tracking:12,color:null}),
    "captured style values take precedence and unspecified overrides do not replace native sprites");
process.stdout.write(`${checks} text font, geometry and metrics checks passed.\n`);
