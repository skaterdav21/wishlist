// Looks up every title in index.html on TheTVDB and writes poster URLs to posters.json.
// Env: TVDB_API_KEY (required), TVDB_PIN (only for subscriber keys).
import {readFileSync,writeFileSync,appendFileSync,existsSync} from "node:fs";
const API=process.env.TVDB_API||"https://api4.thetvdb.com/v4", dir=new URL(".",import.meta.url);
// Wrong match? Force one here: list id -> TVDB record, e.g. 58:"series/123456"
const FORCE={};

const {TVDB_API_KEY:apikey,TVDB_PIN:pin}=process.env;
if(!apikey){console.error("::error::TVDB_API_KEY secret is missing. Add it under Settings > Secrets and variables > Actions.");process.exit(1)}
const html=readFileSync(new URL("index.html",dir),"utf8");
const T=Function("return ["+html.split("const T=[")[1].split("\n].map(")[0]+"]")();
const out=new URL("posters.json",dir), old=existsSync(out)?JSON.parse(readFileSync(out)):{};

async function call(path,opt={}){
  for(let n=1;;n++){
    const r=await fetch(API+path,opt).catch(e=>({ok:false,status:0,statusText:e.message}));
    if(r.ok)return (await r.json()).data;
    if(n===4||(r.status>=400&&r.status<500&&r.status!==429))throw Error(`${path.split("?")[0]} returned ${r.status} ${r.statusText}`);
    await new Promise(z=>setTimeout(z,n*1500));
  }
}
const {token}=await call("/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(pin?{apikey,pin}:{apikey})})
  .catch(e=>{console.error("::error::TheTVDB login failed, check the key. "+e.message);process.exit(1)});
const get=p=>call(p,{headers:{authorization:"Bearer "+token}});

const norm=s=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’]/g,"").replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim();
const bare=s=>norm(s).replace(/\(?\b(19|20)\d\d$/,"").replace(/^marvels? (studios )?(one shot )?(?=\S)/,"").trim();
function score(h,name,year){
  const names=[h.name,h.translations?.eng,...(h.aliases||[])].filter(Boolean),want=bare(name);
  const exact=names.some(n=>bare(n)===want||norm(n)===norm(name)),part=names.some(n=>` ${norm(n)} `.includes(` ${want} `));
  const gap=Math.abs(+h.year-year);
  if(!(exact||part)||!(gap<=1))return -1;
  return (exact?10:0)+(gap?0:3)+(/marvel/i.test(JSON.stringify([h.overview,h.overviews?.eng,h.studios,h.companies,h.network,names]))?4:0)+(h.image_url?1:0);
}
async function find(name,year,type){
  const hits=await get("/search?"+new URLSearchParams({query:name,type,limit:"30"}))||[];
  return hits.map(h=>[score(h,name,year),h]).filter(x=>x[0]>=0).sort((a,b)=>b[0]-a[0])[0]?.[1];
}
const full=u=>u&&(u.startsWith("http")?u:"https://artworks.thetvdb.com"+(u[0]==="/"?"":"/")+u).replace(/^http:/,"https:");
const series=new Map, posters={}, rows=[];
// A show's first listed season gives the premiere year for all of its seasons.
for(const [,title,kind,date] of T)if(kind==="tv"){const n=title.replace(/, season \d+$/,"");series.set(n,Math.min(series.get(n)??9999,+date.slice(0,4)))}

for(const [i,[id,title,kind,date]] of T.entries()){
  let url,name="";
  try{
    if(FORCE[id]){const d=await get(`/${FORCE[id]}/extended`);name=d.name;url=d.image}
    else if(kind==="tv"){
      const show=title.replace(/, season \d+$/,""),num=+(/season (\d+)$/.exec(title)?.[1]||1);
      const h=await find(show,series.get(show),"series");
      if(h){
        name=h.name;url=h.image_url;
        if(title!==show){
          const d=await get(`/series/${h.tvdb_id||h.id.replace(/\D/g,"")}/extended`);
          url=d.seasons?.find(s=>s.number===num&&s.type?.type==="official")?.image||url;
        }
      }
    }else{
      const y=+date.slice(0,4),h=await find(title,y,"movie")||(kind==="movie"?null:await find(title,y,"series"));
      if(h){name=h.name;url=h.image_url}
    }
  }catch(e){name="error: "+e.message}
  url=full(url)||old[id];
  if(url)posters[id]=url;
  console.log(`[${i+1}/${T.length}] ${url?"ok     ":"MISSING"} ${title}${name?" -> "+name:""}`);
  rows.push(`| ${title} | ${name||"no match"} | ${url?"yes":"**missing**"} |`);
}
writeFileSync(out,JSON.stringify(posters,null,1)+"\n");
const n=Object.keys(posters).length;console.log(`${n} of ${T.length} posters found`);
if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,`## ${n} of ${T.length} posters found\n\n| Title | TVDB match | Poster |\n|---|---|---|\n${rows.join("\n")}\n`);
if(!n)process.exit(1);
