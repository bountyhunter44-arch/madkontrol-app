# Original Opskrifter/Menuplaner/Kalkulation – central guest demo candidate
**Not deployed.** This is a private integration branch of original native paid candidate
`341f353fecd686ba634811ef31ce4ee350f8f3b0` (includes earlier native paid candidate 81e5351).
Original main f8030355 has static legacy samples; neither static localStorage nor paid
server is used by these guest routes. Existing registry on main did not identify this
product family; this candidate adds documented pointers, not claims that it is live.

## Integration
Build the original paid HTML page layout, CSS and connected workspace UI into:
- /demo/modules/opskrifter/
- /demo/modules/menu/
- /demo/modules/kalkulation/

At integration time use `node demo-integration/recipe-family/build-native-demo.cjs <paid-checkout> <central-public-folder>`.
Copy the changed and new public/modules/paid/*.mjs and original paid-module.css plus
public/modules/kalkulation/paid-stock-pricing.mjs (original source with only explicit demo
branch). The generator copies original CSS to /demo/modules/_recipe-native-assets/style.css without touching central CSS.
Generate the three demo routes from original source, never duplicate them as handwritten mockups.
Do not overwrite existing paid paths or shared stylesheet indiscriminately: verify exact
parent source and asset compatibility, use original CSS in candidate asset namespace if needed.
Integrate domain with `node demo-integration/recipe-family/apply-central-extension.cjs <staged-central-functions/modules/demo> <paid-checkout>`.
The overlay refuses missing anchors; re-run central tests and exact authenticated emulator after pairing.
The original /core/multimodule-demo-client.mjs is supplied by the central lifecycle candidate;
there is no alternate session, new demo timer, client-created cloud record or new endpoint.
Original paid session still uses `paidRecipeWorkspaceV1`; demo never imports it or invokes it.
This guest adapter consumes server snapshot/apply/watchScope only; canonical scope and 60 min
absolute expiry maintained. No fabricated paid receipt IDs: demo weighted stock cost vs actual
paid latest attested net receipt basis is explicit. Unknown price is not zero.
The shared family extension keeps existing canonical recipe/menu compatibility while adds
versions, multi-dish detail, standalone menu/cost plans, explicit fictive supplier spec revision.
Existing POS recipe cannot be made partially unbound; other draft recipes remain visible in
family UI but are not exposed as valid POS recipes. Fictive review requires explicit human
confirmation of the current immutable signature. Ingredient/recipe/spec change resets review.
No customer labels, official allergen certification, external supplier dispatch, bank or real
receipt processing. No production Firestore writes, deploy, rights or payment.

## QA
`node qa/demo-recipe-family/domain.test.cjs` uses exact shared central reducer snapshot
with new InventoryLifecycle extension, validated via central-fixture sha256 manifest. Browser
path serves exact compiled original HTML and same connected workspace UI, with isolated
shared reducer server replacing only Firebase transport; no external calls. Original paid
native browser/backend/rules suite run separately where available. Production readiness still
requires exact central integration and real authenticated sandbox acceptance. Legacy static
sample remains default on original paid route, unchanged. No promise of missing production
features (AI content/external image/provider, full original legacy route or authoritative
supplier label lifecycle); verify independently before paid launch.
