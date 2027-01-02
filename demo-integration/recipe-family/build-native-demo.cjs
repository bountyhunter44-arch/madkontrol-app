'use strict';
// Compile the original connected paid pages, not separate hand-written demo pages.
const fs=require('fs'),path=require('path');
const [paidRepo='.',out='public']=process.argv.slice(2);
const assets=path.join(out,'demo','modules','_recipe-native-assets');fs.mkdirSync(assets,{recursive:true});fs.copyFileSync(path.join(paidRepo,'public','css','style.css'),path.join(assets,'style.css'));
const sources={opskrifter:'modules/drift/recipes.html',menu:'modules/drift/menu.html',kalkulation:'modules/kalkulation/index.html'};
function replaceOnce(s,a,b){if(s.split(a).length!==2)throw Error('Missing/ambiguous native anchor: '+a);return s.replace(a,b);}
for(const [key,source] of Object.entries(sources)){
 let html=fs.readFileSync(path.join(paidRepo,'public',source),'utf8');
 // Remove legacy script bodies (including drift/localStorage/Firebase). Keep actual HTML/CSS and JSON-LD only.
 html=html.replace(/<script\b([^>]*)>[\s\S]*?<\/script>/gi,(match,attrs)=>/type=["']application\/ld\+json["']/.test(attrs)?match:'');
 html=replaceOnce(html,'<link rel="stylesheet" href="/css/style.css">','<link rel="stylesheet" href="/demo/modules/_recipe-native-assets/style.css">');
 html=replaceOnce(html,'<link rel="stylesheet" href="/modules/paid/paid-module.css">','<link rel="stylesheet" href="/modules/paid/paid-module.css"><script>document.documentElement.classList.add("paid-connected","demo-recipe-native");</script><style>.demo-recipe-native [hidden]{display:none!important}.demo-recipe-native .paid-field input[type=checkbox]{width:24px;min-height:24px}.demo-recipe-native .legacy-connected-link{display:none!important}</style>');
 html=replaceOnce(html,'</body>','<script type="module" src="/modules/paid/demo-recipe-entry.mjs"></script></body>');
 html=html.replace(/<link\b[^>]*rel=["']canonical["'][^>]*>/gi,'').replace(/<meta\b[^>]*name=["']robots["'][^>]*>/gi,'');
 html=replaceOnce(html,'</head>','<meta name="robots" content="noindex,nofollow"></head>');
 const target=path.join(out,'demo','modules',key,'index.html');fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,html);
}
