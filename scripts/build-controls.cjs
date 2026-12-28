// Run from the project root after installing the dependencies in runtime/ui44.
const fs=require('node:fs');
const base='runtime/ui44/node_modules/';
const sass=require('../'+base+'sass');
const output=sass.compile('scripts/controls.scss',{
 loadPaths:[base+'bootstrap/scss'],logger:sass.Logger.silent,style:'compressed'
});
const license=fs.readFileSync(base+'bootstrap/LICENSE','utf8').trim();
fs.writeFileSync('web/bootstrap.css','/*! Bootstrap v5.3.3 - https://getbootstrap.com/\n'+license+'\n*/\n'+output.css+'\n');
