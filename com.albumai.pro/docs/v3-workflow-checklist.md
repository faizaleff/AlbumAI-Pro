# AlbumAI v3 end-to-end test checklist

Use the v3 Photoshop UXP build and a disposable project for tests that save, reorder, regenerate, or export. Record the build commit and test results after each run. Preserve the original project when confirming behavior with Wedding Preset Trial.

| Stage | Check and expected result | Status |
| --- | --- | --- |
| Launch | Load the v3 manifest in UXP Developer Tools. Open AlbumAI in Photoshop and confirm the project setup screen and workspace controls render. | Photoshop pass |
| Create a project | Create a new 36 × 12 in Layflat test project. Verify the chosen settings, local project folder, and initial project save. | Photoshop pass at 300 PPI |
| Open a project | Close and reopen the same project. Confirm saved settings, photos, decisions, and order return. Check that saved metadata is reused and Refresh loads changes when requested. | Source and settings reopened. Cache reuse and decision persistence still need a dedicated live check. |
| Library source | Add photos, change folders, and refresh. Verify file counts and that reopening restores the expected source. | Photoshop pass. Source A imported 6, Source B replaced it with 4, reopen kept 4, Refresh found the fifth. |
| Library review | Check Grid/List, thumbnail zoom, rating and camera filters, results, shortcuts, arrow navigation, and Space open/close/reopen. | Previously checked in Photoshop |
| Arrange Album | Check Events menu, scoped and overall sorting, photo context actions, Page slot assign/remove, and Undo. Confirm group sorting leaves neighboring events in place. | Previously checked in Photoshop |
| Arrange drag/drop | Reorder one photo and a multi-selection. Check cursor-centered stack, insertion gap, preserved relative order, and restored saved order after Undo. | Previously checked in Photoshop |
| Design templates | Load registered PSDs. Create Group spreads, compare placed photo frames with PSD guides, and verify no gap adjustment is applied. | Photoshop pass for PSD registration and adding the two-slot spread. Group geometry passed earlier host and automated checks. |
| Design editing | Check portrait and landscape fit, zoom out/in, crop drag, slot resize, orientation, and PSD guides. Record pauses or flicker separately from correctness. | Both mixed-orientation Fit limits passed in the QA project. Crop drag, slot resize and guides were checked earlier. |
| Save and reopen | Save edited spreads, close the project, and reopen. Confirm the expected crop, orientations, slots, photo order, and assignments. | Photoshop pass for two placements and their saved 57% and 43% crop zoom levels. |
| Export | Export a single spread in a disposable project. Verify the rendered crop, dimensions, destination, and local output. Verify batch cancellation and retry against a disposable destination. | Photoshop exported 1 PSD and 1 JPEG, both 10800 × 3600 px. JPEG is 300 PPI. Transactional cancellation and retry passed automated tests. Live multi-spread cancellation is pending. |

## Results

- Baseline pushed to the v3 feature branch at commit `4b97be3`.
- During earlier Photoshop checks, Spread 17 matched all eight PSD guides. Portrait 3 and Portrait 4 stopped at full-height Fit. Crop drag and slot resize retained the image, with occasional frame delays.
- Earlier live Arrange tests restored the original story order, event assignments, and all four Page slot assignments in Wedding Preset Trial. These checks do not replace a fresh run from project creation.
- Fixed template discovery and preflight so one inaccessible PSD is reported while readable templates still validate. The ALB-044 controller suite passed all 15 checks. The normal PSD refresh and saved project reopen both passed in Photoshop after reloading the fix.
- Updated the ALB-051 launch baseline for the current project-setup labels. The suite passed all 12 checks, including create, save, close, and reopen.
- Updated the ALB-081 Design and ALB-083 export fixtures for the current controls, PSD slot IDs, and template registry API. Both suites passed with 224 and 280 assertions, respectively.
- Focused slot-layout, Auto Flow, Library query, metadata and decision persistence, transactional export, and cancellation/retry tests passed. The full `npm test` run reached ALB-097 and stopped at its release-driven welcome badge assertion. The separate ALB-137 run reached its stale assertion for the removed Library workflow tabs.
- The local v3 UXP build compiled with a 1040 KiB command-line bundle budget. The repository still specifies 914 KiB. The generated bundle is about 1020 KiB.
