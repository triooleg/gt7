// Node Mobile has no ICU. Expand Unicode properties inside slash-command
// character classes at build time using the host's Unicode tables.
const fs=require('node:fs');
const cache=new Map();
function expand(prop){
 if(cache.has(prop))return cache.get(prop);
 const match=new RegExp(prop,'u');
 const escape=i=>'\\u{'+i.toString(16)+'}';
 let out='';
 for(let i=0;i<=0x10ffff;i++){
  if(!match.test(String.fromCodePoint(i)))continue;
  const first=i;
  while(i<0x10ffff && match.test(String.fromCodePoint(i+1)))i++;
  out+=escape(first)+(i===first?'':'-'+escape(i));
 }
 cache.set(prop,out);
 return out;
}
process.stdout.write(fs.readFileSync(process.argv[2],'utf8').replace(/\\p\{[^}]+\}/g,expand));
