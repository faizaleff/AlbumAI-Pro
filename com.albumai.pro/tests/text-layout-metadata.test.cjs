const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load(relative, names, dependencies = {}) {
    const source = fs.readFileSync(path.join(__dirname, relative), "utf8")
        .replace(/^import .*;\r?\n/gm, "")
        .replace(/export default class /g, "class ")
        .replace(/export (async )?function /g, (_, async) => (async || "") + "function ")
        .replace(/export const /g, "const ");
    const scope = {...dependencies};
    vm.runInNewContext(source + "\nthis.api = {" + names.join(",") + "};", scope);
    return scope.api;
}
const {textLayoutMetadata} = load("../src/services/TextPreviewCapture.js", ["textLayoutMetadata"]);
const {PhotoshopTypographyAdapter} = load("../src/typography/PhotoshopTypographyAdapter.js", ["PhotoshopTypographyAdapter"], {
    paragraphNumbers: [], Logger: {warn() {}, error() {}}
});
const plain = value => JSON.parse(JSON.stringify(value));
let checks = 0;
const check = (condition, description) => { assert.ok(condition, description); checks++; };

// The title in the real source PSD is transformed ~2.9x; keeping only its
// CharacterStyle.size loses that scale when a draft replaces its glyph sprite.
const transform = {xx:2.9046208530805693, xy:0, yx:0, yy:2.9046208530805693, tx:189.140625, ty:539.203766};
const pointDescriptor = {transform, textShape:[{char:{_enum:"char", _value:"paint"}}]};
const original = JSON.stringify(pointDescriptor);
const point = textLayoutMetadata({isPointText:true, isParagraphText:false}, pointDescriptor);
assert.deepEqual(plain(point.textTransform), transform); checks++;
check(point.isPointText && !point.isParagraphText, "point text retains its host layout kind");
check(!point.paragraphBounds, "point text does not invent a wrapping rectangle from its glyph bounds");
check(JSON.stringify(pointDescriptor) === original, "layout extraction does not mutate host descriptors");

const paragraphDescriptor = {transform:{xx:.8,xy:0,yx:0,yy:.8,tx:100,ty:200},textShape:[{
    char:{_enum:"char",_value:"box"},
    bounds:{left:0,top:-10,right:1130,bottom:582},
    transform:{xx:1,xy:0,yx:0,yy:1,tx:0,ty:0}
}]};
const paragraph = textLayoutMetadata({}, paragraphDescriptor);
check(paragraph.isParagraphText && !paragraph.isPointText, "older hosts infer paragraph text from the textShape descriptor");
assert.deepEqual(plain(paragraph.paragraphBounds), {left:0,top:-10,right:1130,bottom:582}); checks++;
check(paragraph.paragraphBoundsUnit === "unitless", "untyped Photoshop bounds are preserved without assuming an extra resolution conversion");
check(paragraph.textTransform.xx === .8 && paragraph.paragraphTransform.xx === 1,
    "outer text transform and inner paragraph transform remain distinct instead of being multiplied twice");

for (const unit of ["pointsUnit", "pixelsUnit"]) {
    const bounds = Object.fromEntries(Object.entries({left:0,top:0,right:80,bottom:40}).map(([k,v])=>[k,{_unit:unit,_value:v}]));
    const metadata = textLayoutMetadata({}, {textShape:[{bounds}]});
    check(metadata.paragraphBounds.right === 80 && metadata.paragraphBoundsUnit === unit,
        "explicit " + unit + " survives extraction for the renderer to interpret");
}
for (const bounds of [
    {left:0,top:0,right:0,bottom:40},
    {left:0,top:0,right:80,bottom:NaN},
    {left:{_unit:"pointsUnit",_value:0},top:0,right:80,bottom:40}
]) {
    check(!textLayoutMetadata({}, {textShape:[{char:{_value:"box"},bounds}]}).paragraphBounds,
        "zero, invalid and mixed-unit paragraph rectangles are not used as measured dimensions");
}
check(!textLayoutMetadata({}, {transform:{...transform,xx:Infinity}}).textTransform,
    "invalid native transforms never enter preview geometry");
assert.deepEqual(plain(textLayoutMetadata({}, undefined)), {}); checks++;
const unavailable = {get isPointText() {throw Error("not supported");}, get isParagraphText() {throw Error("not supported");}};
check(textLayoutMetadata(unavailable, pointDescriptor).isPointText === true,
    "unsupported DOM getters fall back to the captured descriptor without failing preview capture");
const preferred = textLayoutMetadata({isPointText:false,isParagraphText:true}, pointDescriptor);
check(preferred.isParagraphText && !preferred.isPointText, "live DOM kind takes priority over older descriptor aliases");

async function applyChecks() {
    const adapter = Object.create(PhotoshopTypographyAdapter.prototype);
    let writes = 0, contents = "Title";
    const native = {textTransform:{...transform},textItem:{characterStyle:{size:100},paragraphStyle:{}}};
    Object.defineProperty(native.textItem, "contents", {get:()=>contents,set:value=>{writes++;contents=value;}});
    await adapter.applyTextStep({layerId:4,text:"Title",preset:{fontSize:120},layer:{photoshopLayer:native}}, {width:3600,height:2400}, {});
    check(native.textItem.characterStyle.size === 120, "a symmetric host setter preserves the requested base pixel size");
    check(writes === 0, "resize-only Apply preserves existing text runs by avoiding an identical contents write");
    assert.deepEqual(native.textTransform, transform); checks++;
    await adapter.applyTextStep({layerId:4,text:"A new title",preset:null,layer:{photoshopLayer:native}}, {width:3600,height:2400}, {});
    check(writes === 1 && contents === "A new title", "a genuine content edit still reaches the Photoshop text layer");

    let createdOptions;
    const created = {id:12,name:"",textItem:{characterStyle:{},paragraphStyle:{}}};
    let createdText = "";
    Object.defineProperty(created.textItem, "contents", {get:()=>createdText,set:value=>{createdText=value;created.name=value;}});
    const document = {layers:[],createTextLayer:async options=>{createdOptions=options;created.name=options.name;return created;}};
    await adapter.applyTextStep({create:true,layerId:"albumai-text-test-id",text:"Caption",preset:{fontSize:45.36}}, {width:3600,height:2400}, document);
    check(createdOptions.fontSize === 45.36 && created.textItem.characterStyle.size === 45.36,
        "new text uses the same pixel units for creation and character styling");
    check(created.name === "AlbumAI Text [albumai-text-test-id]",
        "native auto-renaming after text assignment cannot erase the identity used by the next preview capture");

    // Photoshop 27 returns a transformed title's base size but interprets the
    // assignment as an effective size. This reproduces the observed failure:
    // writing 87.910651 into the real 2.9046x title returned 30.26579 pixels.
    for (const factor of [transform.xx, .791400673976465, 1]) {
        let baseSize = 100;
        const sizeWrites = [];
        const characterStyle = {};
        Object.defineProperty(characterStyle, "size", {
            get:()=>baseSize,
            set:value=>{sizeWrites.push(value);baseSize=Math.fround(value / factor);}
        });
        const transformed = {textTransform:{...transform,xx:factor,yy:factor},
            textItem:{contents:"OurVows",characterStyle,paragraphStyle:{}}};
        const before = JSON.stringify(transformed.textTransform);
        const requestedSize = 87.910651;
        await adapter.applyTextStep({layerId:42,text:"OurVows",preset:{fontSize:requestedSize},
            layer:{photoshopLayer:transformed}}, {width:3600,height:2400}, {});
        check(Math.abs(baseSize - requestedSize) < .01,
            `Apply retains the requested base size with a ${factor}x native setter conversion`);
        check(sizeWrites.length === (factor === 1 ? 1 : 2),
            "size correction is bounded to one extra write and unnecessary correction is skipped");
        check(before === JSON.stringify(transformed.textTransform),
            "roundtrip compensation preserves the existing Photoshop text transform");
        await adapter.applyTextStep({layerId:42,text:"OurVows",preset:{fontSize:requestedSize},
            layer:{photoshopLayer:transformed}}, {width:3600,height:2400}, {});
        check(sizeWrites.length === (factor === 1 ? 1 : 2),
            "reapplying an already matching base size does not rescale native text again");
    }

    for (const result of [100, 0, NaN, Infinity]) {
        let attempts = 0;
        const style = {get size(){return result;},set size(value){attempts++;}};
        const faulty = {textItem:{contents:"Title",characterStyle:style,paragraphStyle:{}}};
        await assert.rejects(()=>adapter.applyTextStep({layerId:99,text:"Title",preset:{fontSize:88},
            layer:{photoshopLayer:faulty}}, {width:3600,height:2400}, {}),
            error=>error.typographyReasonCode === "VERIFICATION_FAILED" && error.layerId === 99);
        checks++;
        check(attempts === (result === 100 ? 2 : 1),
            "unverifiable native sizes fail within the bounded write limit so the transaction can roll back");
    }
}
applyChecks().then(()=>process.stdout.write(`${checks} text layout metadata and Apply checks passed.\n`)).catch(error=>{console.error(error);process.exitCode=1;});
