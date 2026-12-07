import express from 'express';
import { randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createTmdb } from './tmdb.mjs';

const app = express();
const provider = process.env.XTREAM_URL;
const demo = process.env.DEMO === '1';
const db = new DatabaseSync(process.env.DB_PATH || 'tv.sqlite');
db.exec('CREATE TABLE IF NOT EXISTS library (account TEXT PRIMARY KEY, data TEXT NOT NULL)');
const lookupTmdb = createTmdb(db,demo?null:process.env.TMDB_READ_TOKEN?.trim(),provider);
const sessions = new Map();
const kinds = { live: 'live', movie: 'vod', series: 'series' };
const getId = value => { if (!/^\d+$/.test(String(value))) throw new Error('Identificador inválido'); return String(value); };
app.disable('x-powered-by');
app.use('/api', express.json({ limit: '16kb' }));
app.use('/api', (req,res,next)=>{
  res.set('Cache-Control','no-store');
  if (['POST','PUT'].includes(req.method) && !req.is('application/json')) return res.sendStatus(415);
  next();
});

async function xt(s, action, params={},timeout=12000) {
  const url = new URL('player_api.php', provider.replace(/\/+$/, '') + '/');
  url.search = new URLSearchParams({username:s.username,password:s.password,...(action ? {action,...params} : {})});
  const response = await fetch(url,{signal:AbortSignal.timeout(timeout)});
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error('Provedor indisponível'),{upstreamStatus:response.status});
  }
  return response.json();
}
async function loginXtream(session){
  try{
    return await xt(session,undefined,{},6000);
  }catch(error){
    const status=error.upstreamStatus;
    if(!(status>=500||error.name==='TimeoutError'||error.name==='AbortError'||error.cause?.code==='ECONNRESET'))throw error;
    return xt(session,undefined,{},6000);
  }
}
app.post('/api/login',async(req,res)=>{
  const {username,password,remember} = req.body || {};
  if(typeof username !== 'string' || typeof password !== 'string' || !username || !password || username.length>128 || password.length>128) return res.sendStatus(400);
  const s={username,password, media:new Map(), cache:new Map(), details:new Map()};
  if (!demo && !provider) return res.status(503).json({error:'Configure XTREAM_URL no servidor.'});
  let auth;
  try{
    auth=demo ? {auth:1,status:'Active'} : (await loginXtream(s))?.user_info;
  }catch(error){
    if(error.upstreamStatus===429)return res.status(503).json({error:'O provedor está limitando as tentativas de login. Aguarde um pouco e tente novamente.'});
    return res.status(502).json({error:'O provedor Xtream não respondeu ao login como esperado. Tente novamente em instantes.'});
  }
  if(auth?.auth===undefined)return res.status(502).json({error:'O provedor Xtream retornou uma resposta inesperada ao login.'});
  if(Number(auth?.auth)!==1 || auth.status!=='Active') return res.status(401).json({error:'Acesso inválido ou assinatura inativa.'});
  const age=remember ? 30*86400000 : 86400000;
  s.expires=Date.now()+age;
  s.account=createHash('sha256').update(JSON.stringify([demo?'demo':provider,username])).digest('hex');
  s.profile={username,status:auth.status,expires:auth.exp_date,tmdb:!!lookupTmdb};
  const sid=randomUUID();
  for(const [key, session] of sessions) if(session.expires<=Date.now()) sessions.delete(key);
  sessions.set(sid,s);
  res.cookie('tv',sid,{httpOnly:true,sameSite:'lax',secure:process.env.SECURE_COOKIE==='1',path:'/api',...(remember?{maxAge:age}:{})}).json(s.profile);
});
app.use('/api',(req,res,next)=>{
  const sid=req.headers.cookie?.match(/(?:^|;\s*)tv=([a-f0-9-]+)/)?.[1];
  const s=sessions.get(sid);
  if(!s || s.expires<=Date.now()){sessions.delete(sid);return res.sendStatus(401);}
  req.session=s;
  req.sid=sid;
  next();
});
app.get('/api/me',(req,res)=>res.json(req.session.profile));
app.post('/api/logout',(req,res)=>{sessions.delete(req.sid);res.clearCookie('tv',{path:'/api'}).sendStatus(204);});

const demoNames=['Horizonte de Saturno','Entre Montanhas','Cidade Submersa','O Último Farol','Terra Adentro','Órbita Noturna','Marés do Norte','Depois da Aurora'];
const photos=['1464822759023-fed622ff2c3b','1470770841072-f978cf4d019e','1500530855697-b586d89ba3ee','1441974231531-c6227db76b6e','1470252649378-9c29740c9fa8','1419242902214-272b3f66ee7a','1500534623283-312aade485b7','1519681393784-d120267933ba'];
const art=i=>'https://images.unsplash.com/photo-'+photos[i%photos.length]+'?auto=format&fit=crop&w=1400&q=80';
async function catalog(s,kind){
  if(!Object.hasOwn(kinds,kind)) throw new Error('Catálogo inválido');
  if(demo) return ['movie','series','live'].includes(kind) ? demoNames.map((title,i)=>({id:String(i+1),kind,title:kind==='live'?'Canal '+title:kind==='series'?[...demoNames].reverse()[i]:title,image:art(i+(kind==='series'?3:0)),category:(kind==='movie'?['Lançamentos','Legendados','4K']:kind==='series'?['Netflix','Legendadas','Amazon Prime Video']:['Notícias','Filmes','Esportes'])[i%3],added:Math.floor(Date.now()/1000)-i*86400,rating:8+(i%9)/10,ext:kind==='live'?'m3u8':'mp4'})) : [];
  const cached=s.cache.get(kind);
  if(cached && Date.now()-cached.time<300000) return cached.items;
  const type=kinds[kind];
  const [rows,cats]=await Promise.all([xt(s,'get_'+type+(type==='series'?'':'_streams')),xt(s,'get_'+type+'_categories')]);
  if(!Array.isArray(rows)) throw new Error('Catálogo indisponível');
  const categories=new Map((Array.isArray(cats)?cats:[]).map(c=>[String(c.category_id),c.category_name]));
  const items=rows.filter(x=>/^\d+$/.test(x.series_id??x.stream_id)).map(x=>({id:String(x.series_id??x.stream_id),kind,title:x.name,number:kind==='live'&&Number(x.num)>0?Number(x.num):undefined,tmdbId:x.tmdb_id||x.tmdb,image:picture(x.cover||x.stream_icon),category:categories.get(String(x.category_id)),added:Number(x.added||x.last_modified)||0,rating:Number(x.rating)||0,ext:extension(x.container_extension)}));
  s.cache.set(kind,{time:Date.now(),items});
  return items;
}
const extension=(value,fallback='mp4')=>/^[a-z0-9]{1,8}$/i.test(value||'')?value:fallback;
function picture(value){try {const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:undefined;}catch{return undefined;}}
function decode(value){return typeof value==='string'?Buffer.from(value,'base64').toString('utf8'):'';}
const epgTime = value => {
  const number=Number(value);
  return number>=1e9&&number<1e10?number*1000:number>=1e12&&number<1e13?number:0;
};
function demoGuide(id){
  const start=Math.floor(Date.now()/1800000)*1800000-Number(id)%3*600000;
  return ['Jornal da noite','Sessão de cinema','Esporte ao vivo','Noite de entrevistas','Especial da semana'].map((title,index)=>{
    const from=start+index*2700000;
    return {title,startAt:from,endAt:from+2700000};
  });
}
app.get('/api/catalog/:kind',async(req,res)=>res.json(await catalog(req.session,req.params.kind)));
async function find(s,kind,id){return (await catalog(s,kind)).find(x=>x.id===getId(id));}
function details(s,item){
  const key=item.kind+':'+item.id;
  const cached=s.details.get(key);
  if(cached&&cached.until>Date.now())return cached.promise;
  if(s.details.size>=200)s.details.delete(s.details.keys().next().value);
  const promise=fetchDetails(s,item).catch(error=>{
    if(s.details.get(key)?.promise===promise)s.details.delete(key);
    throw error;
  });
  s.details.set(key,{promise,until:Date.now()+(item.kind==='live'?30000:300000)});
  return promise;
}
async function fetchDetails(s,item){
  if(demo) return {...item, backdrop:item.image,year:'2025',plot:'Uma jornada em que cada descoberta muda o rumo da história.', episodes:item.kind==='series'?[{id:'1',season:1,number:1,title:'O começo',ext:'mp4'},{id:'2',season:1,number:2,title:'Um novo caminho',ext:'mp4'}]:[], epg:item.kind==='live'?demoGuide(item.id).map(row=>({...row,start:new Date(row.startAt).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'})})):[]};
  if(item.kind==='live'){
    const epg=await xt(s,'get_short_epg',{stream_id:item.id,limit:'10'});
    return {...item,epg:(Array.isArray(epg?.epg_listings)?epg.epg_listings:[]).map(x=>{
      const startAt=epgTime(x.start_timestamp);
      return {title:decode(x.title),image:picture(x.image||x.thumbnail||x.icon),startAt,endAt:epgTime(x.stop_timestamp||x.end_timestamp),start:startAt?new Date(startAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):x.start};
    })};
  }
  const series=item.kind==='series';
  const raw=await xt(s,series?'get_series_info':'get_vod_info',{[series?'series_id':'vod_id']:item.id});
  const info=raw.info||{};
  const trailer=/^[\w-]{11}$/.test(info.youtube_trailer||'')?info.youtube_trailer:undefined;
  return {...item,tmdbId:info.tmdb_id||info.tmdb||item.tmdbId,trailer,backdrop:picture(info.backdrop_path?.[0]||info.movie_image),genre:info.genre,year:String(info.release_date||info.releasedate||info.year||'').slice(0,4),duration:info.duration,classification:info.age??info.mpaa_rating,plot:info.plot||info.description,cast:info.cast||info.actors,episodes:Object.entries(raw.episodes||{}).flatMap(([season,rows])=>(Array.isArray(rows)?rows:[]).filter(x=>/^\d+$/.test(x.id)).map(x=>({id:String(x.id),season:Number(season),number:Number(x.episode_num),title:x.title,ext:extension(x.container_extension)}))).sort((a,b)=>a.season-b.season||a.number-b.number)};
}
app.get('/api/details/:kind/:id',async(req,res)=>{
  const item=await find(req.session,req.params.kind,req.params.id);
  if(!item) return res.sendStatus(404);
  res.json(await details(req.session,item));
});
app.get('/api/guide',async(req,res)=>{
  const ids=[...new Set(String(req.query.ids||'').split(','))];
  if(ids.length>8||ids.some(id=>!/^\d+$/.test(id)))return res.sendStatus(400);
  const s=req.session;
  const allowed=new Map((await catalog(s,'live')).filter(item=>ids.includes(item.id)).map(item=>[item.id,item]));
  const result={};
  for(let offset=0;offset<ids.length;offset+=4){
    await Promise.all(ids.slice(offset,offset+4).map(async id=>{
      const item=allowed.get(id);
      if(!item)return;
      try{
        const rows=demo?demoGuide(id):(await details(s,item)).epg;
        result[id]=rows.filter(row=>row.startAt&&row.endAt>row.startAt).sort((a,b)=>a.startAt-b.startAt);
      }catch{result[id]=null;}
    }));
  }
  res.json(result);
});

app.get('/api/metadata/:kind/:id',async(req,res)=>{
  if(!lookupTmdb || !['movie','series'].includes(req.params.kind))return res.sendStatus(204);
  const item=await find(req.session,req.params.kind,req.params.id);
  if(!item)return res.sendStatus(404);
  const metadata=await lookupTmdb(item,()=>details(req.session,item));
  if(!metadata)return res.sendStatus(204);
  res.json(metadata);
});
const getLibrary=s=>JSON.parse(db.prepare('SELECT data FROM library WHERE account=?').get(s.account)?.data || '{"favorites":{},"progress":{}}');
app.get('/api/library',(req,res)=>res.json(getLibrary(req.session)));
app.put('/api/library',(req,res)=>{
  const {type,key,value}=req.body||{};
  if(!['favorites','progress'].includes(type)||typeof key!=='string'||!/^(movie|series|live):\d+(?::\d+)?$/.test(key)) return res.sendStatus(400);
  if(type==='favorites' && typeof value!=='boolean') return res.sendStatus(400);
  if(type==='progress' && !(Number.isFinite(value?.position)&&value.position>=0&&Number.isFinite(value?.duration)&&value.duration>0)) return res.sendStatus(400);
  const data=getLibrary(req.session);
  if(type==='favorites'&&!value) delete data[type][key];
  else data[type][key]=type==='progress'?{position:Math.min(value.position,value.duration),duration:value.duration,updated:Date.now()}:true;
  db.prepare('INSERT INTO library VALUES (?,?) ON CONFLICT(account) DO UPDATE SET data=excluded.data').run(req.session.account,JSON.stringify(data));
  res.sendStatus(204);
});

function mediaUrl(s,url,hosts){
  const target=new URL(url);
  if(!['https:','http:'].includes(target.protocol)||target.username||target.password||!hosts.has(target.origin)) throw new Error('Origem de mídia não configurada');
  const token=createHash('sha256').update(target.href).digest('hex');
  if(s.media.size>=6000) s.media.delete(s.media.keys().next().value);
  s.media.set(token,target.href);
  return '/api/media/'+token;
}
const demoVideo='https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';
const demoLive='https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
function origins(){
  return new Set((demo?[demoVideo,demoLive]:[provider,...(process.env.MEDIA_ORIGINS||'').split(',')]).filter(Boolean).map(x=>new URL(x.trim()).origin));
}
app.post('/api/play',async(req,res)=>{
  const {kind,id,episode}=req.body||{};
  const s=req.session;
  const item=await find(s,kind,id);
  if(!item)return res.sendStatus(404);
  let source=item;
  if(kind==='series'){
    source=(await details(s,item)).episodes.find(x=>x.id===String(episode));
    if(!source)return res.sendStatus(404);
  }
  const ext=kind==='live'?'m3u8':source.ext;
  const url=demo?(kind==='live'?demoLive:demoVideo):new URL([kind,encodeURIComponent(s.username),encodeURIComponent(s.password),source.id+'.'+ext].join('/'),provider.replace(/\/+$/,'')+'/').href;
  res.json({url:mediaUrl(s,url,origins()),hls:ext==='m3u8'});
});
app.get('/api/media/:token',async(req,res)=>{
  res.set({'Content-Security-Policy':'sandbox','X-Content-Type-Options':'nosniff'});
  let url=req.session.media.get(req.params.token);
  if(!url)return res.sendStatus(404);
  const allowed=origins();
  const controller=new AbortController();
  res.once('close',()=>controller.abort());
  const timer=setTimeout(()=>controller.abort(),15000);
  try {
    let upstream;
    for(let attempt=0;attempt<5;attempt++){
      upstream=await fetch(url,{redirect:'manual',headers:req.headers.range?{range:req.headers.range}:{},signal:controller.signal});
      if(upstream.status<300||upstream.status>=400)break;
      const location=upstream.headers.get('location');
      await upstream.body?.cancel();
      if(!location)return res.sendStatus(502);
      url=new URL(location,url).href;
      mediaUrl(req.session,url,allowed);
    }
    if(!upstream.ok && upstream.status!==416){await upstream.body?.cancel();return res.sendStatus(502);}
    const contentType=upstream.headers.get('content-type')||'';
    if(/mpegurl/i.test(contentType)||new URL(url).pathname.endsWith('.m3u8')){
      const playlist=await upstream.text();
      if(!playlist.trimStart().startsWith('#EXTM3U'))return res.sendStatus(502);
      const relay=value=>mediaUrl(req.session,new URL(value,url),allowed);
      return res.type('application/vnd.apple.mpegurl').send(playlist.split(/\r?\n/).map(line=>line.startsWith('#')?line.replace(/URI="([^"]+)"/g,(_,value)=>'URI="'+relay(value)+'"'):line.trim()?relay(line.trim()):line).join('\n'));
    }
    clearTimeout(timer);
    for(const name of ['content-type','content-range','accept-ranges','content-length']){
      const value=upstream.headers.get(name);
      if(value && !(name==='content-length'&&upstream.headers.has('content-encoding')))res.set(name,value);
    }
    res.status(upstream.status);
    if(upstream.body)await pipeline(Readable.fromWeb(upstream.body),res);
    else res.end();
  } finally {clearTimeout(timer);}
});

app.use('/api',(_req,res)=>res.sendStatus(404));
app.use(express.static('dist'));
app.get(/.*/,(_req,res)=>res.sendFile('index.html',{root:'dist'}));
app.use((error,_req,res,_next)=>{
  if(res.headersSent){res.destroy();return;}
  res.status(error.status===400?400:502).json({error:'Não foi possível concluir a solicitação. Confira a configuração ou tente novamente.'});
});
app.listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1',()=>console.log('WebApp TV iniciado.'));
