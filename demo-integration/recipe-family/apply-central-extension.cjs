'use strict';
const fs=require('fs'),path=require('path');
const [centralDir,paidRepo='.']=process.argv.slice(2);
if(!centralDir)throw Error('Central demo module folder required');
const p=path.join(centralDir,'multimodule-domain.cjs');
let s=fs.readFileSync(p,'utf8');
function once(a,b){if(s.split(a).length!==2)throw Error('Expected exactly one central anchor: '+a);s=s.replace(a,b);}
once("const VERSION=1,","const {ensureRecipeFamily,projectRecipeFamily,applyRecipeFamilyCommand}=require('./recipe-family-extension.cjs');\nconst VERSION=1,");
const seedAnchor=/seedTime\(state\);seedSeo\(state\);seedInventoryAccounting\(state\);(?:seedInventoryLifecycle\(state\);)?return state;/;const seed=s.match(seedAnchor)?.[0];if(!seed)throw Error("Central seed anchor missing");once(seed,seed.replace("return state;","ensureRecipeFamily(state);return state;"));
const ext=s.match(/return (?:inventoryChanged\|\|)?before!==JSON.stringify\(/)?.[0];if(!ext)throw Error("Central extension anchor missing");once(ext,"const familyChanged=ensureRecipeFamily(state);"+ext.replace("return ","return familyChanged||"));
once("costing:costing(state)};","costing:costing(state),recipeFamily:projectRecipeFamily(state)};");
once("case 'time.command':","case 'recipe.family.command':entityId=applyRecipeFamilyCommand(s,p,stamp);break;\n  case 'time.command':");
fs.copyFileSync(path.join(paidRepo,'demo-integration/recipe-family/recipe-family-extension.cjs'),path.join(centralDir,'recipe-family-extension.cjs'));
fs.copyFileSync(path.join(paidRepo,'functions/modules/integrations/paid-independent-plan.cjs'),path.join(centralDir,'paid-independent-plan.cjs'));
fs.writeFileSync(p,s);
