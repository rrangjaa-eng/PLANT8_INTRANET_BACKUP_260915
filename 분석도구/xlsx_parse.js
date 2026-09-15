const fs=require('fs');
const dir=process.argv[2];
const ss=[];
try{
  const sx=fs.readFileSync(dir+'/xl/sharedStrings.xml','utf8');
  const re=/<si>([\s\S]*?)<\/si>/g;let m;
  while((m=re.exec(sx))){const t=[...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x=>x[1]).join('');ss.push(t.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>'));}
}catch(e){}
let names={};
try{const wb=fs.readFileSync(dir+'/xl/workbook.xml','utf8');[...wb.matchAll(/<sheet [^>]*name="([^"]*)"[^>]*r:id="rId(\d+)"/g)].forEach(x=>names[x[2]]=x[1]);}catch(e){}
const files=fs.readdirSync(dir+'/xl/worksheets').filter(f=>f.endsWith('.xml')).sort();
for(const f of files){
  const xml=fs.readFileSync(dir+'/xl/worksheets/'+f,'utf8');
  console.log('\n===== '+f+' =====');
  const rows=[...xml.matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)];
  for(const r of rows){
    const cells=[...r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)];
    const out=[];
    for(const c of cells){
      const attrs=c[2]||'';const inner=c[3]||'';
      let v='';
      const vm=inner.match(/<v>([\s\S]*?)<\/v>/);
      if(/t="s"/.test(attrs)&&vm){v=ss[parseInt(vm[1])]||'';}
      else if(/t="inlineStr"/.test(attrs)){v=[...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x=>x[1]).join('');}
      else if(vm){v=vm[1];}
      out.push(v);
    }
    if(out.some(x=>x!=='')) console.log(out.join(' | '));
  }
}
