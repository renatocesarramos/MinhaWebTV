import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import Hls from 'hls.js';
import Guide from './Guide';
import FavoriteChannels from './FavoriteChannels';
import { ArrowLeft, ArrowRight, CalendarDays, ChevronDown, CircleHelp, Clock, Film, ListVideo, Menu, Play, Search, Share, Star, User, X } from 'lucide-react';
import './style.css';

type Kind = 'live'|'movie'|'series';
type Episode = {id:string;season:number;number:number;title:string};
type Item = {id:string;kind:Kind;title:string;image?:string;number?:number;category?:string;rating?:number;added:number};
type Details = Item & {backdrop?:string;year?:string;genre?:string;duration?:string;classification?:string;plot?:string;cast?:string;trailer?:string;episodes?:Episode[];epg?:{title:string;start:string}[]};
type Metadata = {id:string;plot?:string;backdrop?:string;genre?:string;date?:string;duration?:string;classification?:string;rating?:number;status?:string;countries?:string[];language?:string;cast:{id:string|number;name:string;character?:string;photo?:string}[];trailers:{key:string;title:string}[]};
type Progress = {position:number;duration:number;updated:number};
type Library = {favorites:Record<string,boolean>;progress:Record<string,Progress>};
type Profile = {username:string;status:string;expires?:string;tmdb?:boolean};
type Playback = {item:Details;episode?:Episode;url:string;hls:boolean};
const empty = {favorites:{},progress:{}};
const tabs = [['home','Para você'],['movie','Filmes'],['series','Séries'],['live','TV ao vivo']] as const;
const key = (item:Item,episode?:Episode) => [item.kind,item.id,episode?.id].filter(Boolean).join(':');
const keyTitle = (value:string) => value.split(':').slice(0,2).join(':');
const normalize = (value:string) => value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const newest = (items:Item[]) => [...items].sort((a,b)=>b.added-a.added);
const weekSeconds = 7 * 24 * 60 * 60;
function categoryShelves(items:Item[],kind:'movie'|'series'){
  const label=kind==='movie'?'Filmes':'Séries';
  const groups=new Map<string,Item[]>();
  for(const item of items){
    const category=item.category?.trim().replace(/^(?:filmes|movies|vod|s[eé]ries|series)\s*[|:\-–—]\s*/i,'') || 'Sem categoria';
    const group=groups.get(category);
    if(group)group.push(item);
    else groups.set(category,[item]);
  }
  const priorities=kind==='movie'?[/lancamento/,/legendad/,/\b(?:4k|uhd)\b/]:[/netflix/,/legendad/,/amazon|prime video/];
  const priority=(name:string)=>{
    const index=priorities.findIndex(pattern=>pattern.test(normalize(name)));
    return index===-1?priorities.length:index;
  };
  return [...groups].sort(([a],[b])=>priority(a)-priority(b)).map(([name,entries])=>({name,title:label+' | '+name,items:entries}));
}
async function api<T>(path:string,method='GET',body?:unknown):Promise<T>{
  const response=await fetch('/api'+path,{method,headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),keepalive:path==='/library'&&method==='PUT'});
  if(!response.ok){
    const data=await response.json().catch(()=>null);
    throw Object.assign(new Error(data?.error|| (response.status===401?'Sua sessão expirou ou as credenciais são inválidas.':'Não foi possível carregar. Tente novamente.')),{status:response.status});
  }
  return response.status===204?undefined as T:response.json();
}
function Brand(){return <span className="brand"><Film size={22}/> WebApp<span>TV</span></span>;}
function Login({accept}:{accept:(profile:Profile)=>void}){
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  async function login(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    setBusy(true);setError('');
    try{accept(await api('/login','POST',{username:data.get('username'),password:data.get('password'),remember:data.has('remember')}));}
    catch(err){setError((err as Error).message);}
    finally{setBusy(false);}
  }
  return <main className="login"><form onSubmit={login}><Brand/><h1>Entrar</h1><label>Usuário<input autoComplete="username" name="username" required maxLength={128}/></label><label>Senha<input autoComplete="current-password" name="password" type="password" required maxLength={128}/></label><label className="check"><input type="checkbox" name="remember"/> Manter sessão</label>{error&&<p role="alert">{error}</p>}<button className="primary" disabled={busy}>{busy?'Conectando…':'Entrar'}</button></form></main>;
}
function Card({item,select,badge,rank}:{item:Item;select:(item:Item)=>void;badge?:string;rank?:number}){
  return <button className={rank?'rank-card':'card'} onClick={()=>select(item)} aria-label={rank?rank+'. '+item.title:item.title}>
    {rank&&<span className="rank-number" aria-hidden="true">{rank}</span>}
    <span className={rank?'card rank-poster':'card-content'}>
    {item.image&&<img src={item.image} alt="" loading="lazy" onError={e=>e.currentTarget.hidden=true}/>}
    {badge&&<span className="badge">{badge}</span>}<span className="card-title">{item.title}</span>
    </span>
  </button>;
}
function Shelf({title,items,select,more,badge,ranked,subtitle,emptyMessage}:{title:string;items:Item[];select:(item:Item)=>void;more:()=>void;badge?:boolean;ranked?:boolean;subtitle?:string;emptyMessage?:string}){
  const row=useRef<HTMLDivElement>(null);
  if(!items.length)return emptyMessage?<section className="shelf empty-shelf"><h2>{title}</h2><p>{emptyMessage}</p></section>:null;
  function scroll(dir:number){row.current?.scrollBy({left:dir*row.current.clientWidth*.8,behavior:'smooth'});}
  return <section className="shelf"><div className="shelf-head"><h2>{title}</h2><div className="shelf-controls"><button className="arrow" aria-label="Capas anteriores" onClick={()=>scroll(-1)}><ArrowLeft size={17}/></button><button className="arrow" aria-label="Próximas capas" onClick={()=>scroll(1)}><ArrowRight size={17}/></button><button className="text-button" onClick={more}>Ver tudo</button></div></div>{subtitle&&<p className="shelf-subtitle">{subtitle}</p>}<div className={ranked?"row ranked-row":"row"} ref={row} onKeyDown={e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();const current=e.target as HTMLElement;const sibling=e.key==='ArrowRight'?current.nextElementSibling:current.previousElementSibling;if(sibling instanceof HTMLElement)sibling.focus();}}}>{items.slice(0,24).map((item,index)=><Card rank={ranked?index+1:undefined} key={key(item)} item={item} select={select} badge={(badge||undefined)&&(item.kind==='movie'?'Novo filme':item.kind==='series'?'Nova série':undefined)}/>)}</div></section>;
}
function Modal({title,close,children,wide=false}:{title:string;close:()=>void;children:React.ReactNode;wide?:boolean}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=dialog.current;el?.showModal();return()=>el?.close();},[]);
  return <dialog className={wide?'modal wide':'modal'} ref={dialog} onCancel={e=>{e.preventDefault();close();}}><div className="modal-head"><h2>{title}</h2><button className="icon" aria-label="Fechar" onClick={close}><X/></button></div>{children}</dialog>;
}
function Player({play,previous,save,close,next}:{play:Playback;previous?:Progress;save:(p:Progress)=>void;close:()=>void;next?:()=>void}){
  const video=useRef<HTMLVideoElement>(null);
  const [error,setError]=useState('');
  const [tracks,setTracks]=useState<{audio:string[];subtitles:string[]}>({audio:[],subtitles:[]});
  const hls=useRef<Hls|null>(null);
  const last=useRef(0);
  const callback=useRef(save);
  callback.current=save;
  function persist(el:HTMLVideoElement,force=false){
    if(play.item.kind==='live'||!Number.isFinite(el.duration)||el.duration<=0||el.currentTime<=0)return;
    if(force||Date.now()-last.current>=10000){last.current=Date.now();callback.current({position:el.currentTime,duration:el.duration,updated:Date.now()});}
  }
  useEffect(()=>{
    const el=video.current!;
    const flush=()=>persist(el,true);
    const visibility=()=>{if(document.hidden)flush();};
    document.addEventListener('visibilitychange',visibility);
    if(play.hls&&!el.canPlayType('application/vnd.apple.mpegurl')){
      if(Hls.isSupported()){
        const instance=new Hls();
        hls.current=instance;
        instance.on(Hls.Events.MANIFEST_PARSED,()=>{
          setTracks({audio:instance.audioTracks.map(t=>t.name),subtitles:instance.subtitleTracks.map(t=>t.name)});
          void el.play().catch(()=>{});
        });
        instance.on(Hls.Events.ERROR,(_event,data)=>{if(data.fatal)setError('A transmissão falhou. Feche o player e tente novamente.');});
        instance.loadSource(play.url);instance.attachMedia(el);
      }else setError('Este navegador não oferece suporte à transmissão HLS.');
    }else{el.src=play.url;void el.play().catch(()=>{});}
    return()=>{document.removeEventListener('visibilitychange',visibility);flush();hls.current?.destroy();hls.current=null;el.removeAttribute('src');el.load();};
  },[play]);
  return <Modal title={play.episode?.title||play.item.title} close={close} wide>
    <video ref={video} controls playsInline onLoadedMetadata={e=>{const el=e.currentTarget;if(previous&&previous.position<el.duration-8)el.currentTime=previous.position;}} onTimeUpdate={e=>persist(e.currentTarget)} onPause={e=>persist(e.currentTarget,true)} onEnded={e=>persist(e.currentTarget,true)} onError={()=>setError('O vídeo está indisponível ou o navegador não suporta seu formato.')}/>
    {error&&<p role="alert">{error}</p>}
    {tracks.audio.length>1&&<label>Áudio <select defaultValue="0" onChange={e=>{if(hls.current)hls.current.audioTrack=+e.target.value;}}>{tracks.audio.map((t,i)=><option key={i} value={i}>{t}</option>)}</select></label>}
    {!!tracks.subtitles.length&&<label>Legendas <select defaultValue="-1" onChange={e=>{if(hls.current)hls.current.subtitleTrack=+e.target.value;}}><option value="-1">Desativadas</option>{tracks.subtitles.map((t,i)=><option key={i} value={i}>{t}</option>)}</select></label>}
    {next&&<button className="primary" onClick={next}>Próximo episódio</button>}
  </Modal>;
}
function TitleDetails({item,metadata,close,play,favorite,toggle,loading,error,retry,season,setSeason,library,busy}:{item:Details;metadata?:Metadata;close:()=>void;play:(episode?:Episode)=>void;favorite:boolean;toggle:()=>void;loading:boolean;error:string;retry:()=>void;season:number;setSeason:(value:number)=>void;library:Library;busy:boolean}){
  const dialog=useRef<HTMLDialogElement>(null);
  const episodes=useRef<HTMLElement>(null);
  const [expanded,setExpanded]=useState(false);
  const [shareStatus,setShareStatus]=useState('');
  useEffect(()=>{const element=dialog.current;element?.showModal();return()=>element?.close();},[]);
  async function share(){
    const url=new URL(window.location.pathname,window.location.origin);
    url.searchParams.set('title',key(item));
    try{
      if(navigator.share)await navigator.share({title:item.title,url:url.href});
      else if(navigator.clipboard){await navigator.clipboard.writeText(url.href);setShareStatus('Link copiado.');}
      else setShareStatus(url.href);
    }catch(error){if((error as DOMException).name!=='AbortError')setShareStatus(url.href);}
  }
  const artwork=metadata?.backdrop||item.backdrop||item.image;
  const genres=(metadata?.genre||item.genre||'').split(/[,|/]/).map(genre=>genre.trim()).filter(Boolean);
  const plot=metadata?.plot||item.plot;
  const rating=metadata?.rating??item.rating;
  const year=metadata?.date?.slice(0,4)||item.year;
  const duration=metadata?.duration||item.duration;
  const classification=metadata?.classification||item.classification;
  const trailers=metadata?.trailers.length?metadata.trailers:item.trailer?[{key:item.trailer,title:'Trailer'}]:[];
  const regions=new Intl.DisplayNames('pt-BR',{type:'region'});
  const languages=new Intl.DisplayNames('pt-BR',{type:'language'});
  const statuses:Record<string,string>={Released:'Lançado',Ended:'Encerrada','Returning Series':'Em exibição',Canceled:'Cancelada','In Production':'Em produção','Post Production':'Em pós-produção',Planned:'Planejado',Rumored:'Em rumores',Pilot:'Piloto'};
  const technical=[
    ['Status',metadata?.status&&(statuses[metadata.status]||metadata.status)],
    ['Lançamento',metadata?.date?.split('-').reverse().join('/')||year],
    ['Duração',duration],['Classificação',classification],
    ['País de origem',metadata?.countries?.filter(code=>/^[A-Z]{2}$/.test(code)).map(code=>regions.of(code)).join(', ')],
    ['Idioma original',metadata?.language&&/^[a-z]{2,3}$/.test(metadata.language)?languages.of(metadata.language):undefined]
  ].filter(([,value])=>!!value);
  const jumpToEpisodes=()=>episodes.current?.scrollIntoView({block:'start'});
  return <dialog className="title-details" aria-labelledby="detail-title" ref={dialog} onCancel={e=>{e.preventDefault();close();}}>
    <div className="detail-toolbar"><button className="icon" aria-label="Compartilhar" onClick={()=>void share()}><Share size={21}/></button><button className="icon" aria-label="Fechar" onClick={close}><X size={24}/></button></div>
    <div className="detail-cover">
      {artwork&&<img key={artwork} src={artwork} alt="" onError={e=>{if(item.image&&e.currentTarget.src!==item.image)e.currentTarget.src=item.image;else e.currentTarget.hidden=true;}}/>}
      {item.kind!=='series'&&<button className="detail-play" aria-label="Reproduzir" onClick={()=>play()} disabled={busy}><Play size={29} fill="currentColor"/></button>}
      {item.kind==='series'&&item.episodes?.length? <button className="detail-play" aria-label="Ver episódios" onClick={jumpToEpisodes}><ListVideo size={29}/></button>:null}
    </div>
    <div className="detail-body">
      <h2 id="detail-title">{item.title}</h2>
      <div className="detail-metadata">
        {year&&<span><CalendarDays size={16}/>{year}</span>}
        {duration&&<span><Clock size={16}/>{duration}</span>}
        {classification&&<span>{classification}</span>}
        {!!rating&&<span className="rating">★ {rating.toLocaleString('pt-BR',{maximumFractionDigits:1})}{metadata?.rating!==undefined?' TMDB':''}</span>}
      </div>
      {shareStatus&&<p role="status" className="share-status">{shareStatus}</p>}
      {loading&&<p className="detail-status" role="status">Carregando {item.kind==='series'?'sinopse e episódios':'informações'}…</p>}
      {error&&<p role="alert">{error} <button className="text-button" onClick={retry}>Tentar novamente</button></p>}
      {plot&&<div><p className={expanded?'detail-plot':'detail-plot clamped'}>{plot}</p>{plot.length>110&&<button className="detail-expand" aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}><ChevronDown size={18}/>{expanded?'Mostrar menos':'Mostrar mais'}</button>}</div>}
      <div className="detail-actions"><button className={'secondary '+(favorite?'saved':'')} aria-pressed={favorite} onClick={toggle}><Star size={19} fill={favorite?'currentColor':'none'}/>{favorite?'Favorito':'Favoritar'}</button>
      {!!item.episodes?.length&&<button className="secondary" onClick={jumpToEpisodes}><ListVideo size={19}/>Episódios</button>}</div>
      {genres.length>0&&<section className="detail-section"><h3>Gêneros</h3><div className="detail-metadata">{genres.map((genre,index)=><span key={index}>{genre}</span>)}</div></section>}
      {!!(metadata?.cast.length||item.cast)&&<section className="detail-section"><h3>Elenco</h3>{metadata?.cast.length?<ul className="cast-strip">{metadata.cast.map(person=><li key={person.id}><span className="cast-photo">{person.photo?<img src={person.photo} loading="lazy" decoding="async" alt="" onError={e=>e.currentTarget.hidden=true}/>:<User size={28}/>}</span><strong>{person.name}</strong>{person.character&&<small>{person.character}</small>}</li>)}</ul>:<p>{item.cast}</p>}</section>}
      {!!trailers.length&&<section className="detail-section"><h3>Trailers</h3><div className="trailer-strip">{trailers.map(trailer=><a key={trailer.key} href={'https://www.youtube.com/watch?v='+trailer.key} target="_blank" rel="noreferrer"><span className="trailer-preview"><img src={'https://i.ytimg.com/vi/'+trailer.key+'/mqdefault.jpg'} loading="lazy" decoding="async" alt="" onError={e=>e.currentTarget.hidden=true}/><Play size={21} fill="currentColor"/></span><span>{trailer.title}</span></a>)}</div></section>}
      {item.kind!=='live'&&technical.length>0&&<section className="detail-section"><h3>Ficha técnica</h3><dl className="technical-list">{technical.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>}
      {item.kind==='series'&&!loading&&<section className="detail-section" ref={episodes}><h3>Episódios</h3>{item.episodes?.length?<><select aria-label="Temporada" value={season} onChange={e=>setSeason(+e.target.value)}>{[...new Set(item.episodes.map(e=>e.season))].map(s=><option key={s} value={s}>Temporada {s}</option>)}</select><div className="episode-list">{item.episodes.filter(e=>e.season===season).map(e=>{const p=library.progress[key(item,e)];return <button className="secondary episode" key={e.id} disabled={busy} onClick={()=>play(e)}><span>{e.number}. {e.title}</span>{p&&<progress aria-label="Progresso" value={p.position} max={p.duration}/>}<Play size={16}/></button>;})}</div></>:!error&&<p>Nenhum episódio disponível.</p>}</section>}
      {item.kind==='live'&&!loading&&<section className="detail-section"><h3>Programação</h3>{item.epg?.length?<ul>{item.epg.map((e,i)=><li key={i}>{e.start} · {e.title}</li>)}</ul>:!error&&<p>Programação indisponível para este canal.</p>}</section>}
    </div>
  </dialog>;
}
function Catalog({profile,signOut}:{profile:Profile;signOut:()=>void}){
  const [tab,setTab]=useState('home');
  const [library,setLibrary]=useState<Library>(empty);
  const [catalog,setCatalog]=useState<Record<Kind,Item[]>>({movie:[],series:[],live:[]});
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [revision,reload]=useState(0);
  const [menu,setMenu]=useState(false);
  const [account,setAccount]=useState(false);
  const [query,setQuery]=useState('');
  const [category,setCategory]=useState('');
  const [limit,setLimit]=useState(60);
  const [categoryLimit,setCategoryLimit]=useState(12);
  const [collection,setCollection]=useState<{title:string;items:Item[]}|null>(null);
  const [details,setDetails]=useState<Details|null>(null);
  const [metadata,setMetadata]=useState<Metadata|undefined>();
  const [detailLoading,setDetailLoading]=useState(false);
  const [detailError,setDetailError]=useState('');
  const detailRequest=useRef(0);
  const detailCache=useRef(new Map<string,{until:number;promise:Promise<Details>}>());
  const sharedTitle=useRef(new URLSearchParams(window.location.search).get('title'));
  const [season,setSeason]=useState(1);
  const [heroInfo,setHeroInfo]=useState<Details|null>(null);
  const [play,setPlay]=useState<Playback|null>(null);
  const [busy,setBusy]=useState(false);
  const all=[...catalog.movie,...catalog.series,...catalog.live];
  const current=tab==='movie'||tab==='series'||tab==='live'?catalog[tab]:all;
  const recent=useMemo(()=>newest(tab==='home'?[...catalog.movie,...catalog.series]:tab==='movie'||tab==='series'||tab==='live'?catalog[tab]:[]),[tab,catalog]);
  const shelves=useMemo(()=>tab==='movie'||tab==='series'?categoryShelves(recent,tab):[],[recent,tab]);
  const weekly=useMemo(()=>{
    const now=Date.now()/1000;
    const fresh=recent.filter(item=>item.added>=now-weekSeconds&&item.added<=now);
    const seen=new Set<string>();
    const picks=(fresh.length?fresh:recent)
      .filter(item=>item.image)
      .sort((a,b)=>fresh.length?(b.rating||0)-(a.rating||0):b.added-a.added)
      .filter(item=>{
        const id=item.kind+':'+normalize(item.title).trim();
        if(seen.has(id))return false;
        seen.add(id);
        return true;
      }).slice(0,10);
    return {picks,fallback:!fresh.length};
  },[recent]);
  const featured=[...recent].sort((a,b)=>(b.rating||0)-(a.rating||0));
  const hero=featured.find(i=>i.image)||featured[0];
  const heroDetail=hero&&heroInfo&&key(hero)===key(heroInfo)?heroInfo:null;
  const favoriteItems=all.filter(i=>library.favorites[key(i)]);
  const favoriteChannels=catalog.live.filter(i=>library.favorites[key(i)]);
  const watchedItems=useMemo(()=>{
    const titles=new Map([...catalog.movie,...catalog.series].map(item=>[key(item),item]));
    const recentKeys=new Set(Object.entries(library.progress).sort((a,b)=>b[1].updated-a[1].updated).map(([id])=>keyTitle(id)));
    return [...recentKeys].map(id=>titles.get(id)).filter((item):item is Item=>!!item);
  },[catalog.movie,catalog.series,library.progress]);
  const progressItems=[...new Set(Object.entries(library.progress).filter(([,p])=>p.position<p.duration-8).sort((a,b)=>b[1].updated-a[1].updated).map(([k])=>keyTitle(k)))].map(k=>all.find(i=>key(i)===k)).filter((i):i is Item=>!!i);
  const categories=[...new Set(current.map(i=>i.category).filter(Boolean))].sort();
  useEffect(()=>{
    let cancelled=false;
    const tasks=(['movie','series','live'] as const).map(async kind=>{
      const items=await api<Item[]>('/catalog/'+kind);
      if(!cancelled)setCatalog(prev=>({...prev,[kind]:items}));
    });
    Promise.allSettled([...tasks,api<Library>('/library').then(data=>{if(!cancelled)setLibrary(data);})]).then(results=>{
      if(cancelled)return;
      setLoading(false);
      const failure=results.find(r=>r.status==='rejected');
      if(failure?.status==='rejected')setError(failure.reason.message);
    });
    return()=>{cancelled=true;};
  },[revision]);
  const heroKind=hero?.kind, heroId=hero?.id;
  useEffect(()=>{
    if(!heroKind||!heroId)return;
    let active=true;
    getDetails({kind:heroKind,id:heroId}).then(data=>{if(active)setHeroInfo(data);}).catch(()=>{});
    return()=>{active=false;};
  },[heroKind,heroId]);
  function navigate(value:string){setTab(value);setQuery('');setCategory('');setLimit(60);setCategoryLimit(12);setCollection(null);setMenu(false);window.scrollTo(0,0);}
  function getDetails(item:Pick<Item,'kind'|'id'>){
    const id=item.kind+':'+item.id;
    const cached=detailCache.current.get(id);
    if(cached&&cached.until>Date.now())return cached.promise;
    const promise=api<Details>('/details/'+item.kind+'/'+item.id).catch(error=>{
      if(detailCache.current.get(id)?.promise===promise)detailCache.current.delete(id);
      throw error;
    });
    detailCache.current.set(id,{until:Date.now()+(item.kind==='live'?30000:300000),promise});
    return promise;
  }
  function closeDetails(){detailRequest.current++;setDetails(null);}
  async function open(item:Item){
    const request=++detailRequest.current;
    setDetails(item);setMetadata(undefined);setDetailLoading(true);setDetailError('');setError('');
    if(profile.tmdb&&item.kind!=='live'){
      void api<Metadata|undefined>('/metadata/'+item.kind+'/'+item.id).then(data=>{
        if(request===detailRequest.current)setMetadata(data);
      }).catch(()=>{});
    }
    try{
      const data=await getDetails(item);
      if(request===detailRequest.current){setDetails(data);setSeason(data.episodes?.[0]?.season||1);}
    }catch(err){if(request===detailRequest.current)setDetailError((err as Error).message);}
    finally{if(request===detailRequest.current)setDetailLoading(false);}
  }
  useEffect(()=>{
    if(!sharedTitle.current)return;
    const item=[...catalog.movie,...catalog.series,...catalog.live].find(item=>key(item)===sharedTitle.current);
    if(item){sharedTitle.current=null;void open(item);}
  },[catalog]);
  async function start(item:Item,episode?:Episode,resume=false){
    setBusy(true);setError('');
    try{
      const data=item.kind==='series'&&!('episodes' in item)?await getDetails(item):item as Details;
      if(data.kind==='series'&&!episode){
        const sorted=[...Object.entries(library.progress)].filter(([k,p])=>keyTitle(k)===key(item)&&p.position<p.duration-8).sort((a,b)=>b[1].updated-a[1].updated);
        const lastEpisode=sorted[0]?.[0].split(':')[2];
        episode=(resume?data.episodes?.find(e=>e.id===lastEpisode):undefined)||data.episodes?.[0];
        if(!episode)throw new Error('Esta série não tem episódios disponíveis.');
      }
      const source=await api<{url:string;hls:boolean}>('/play','POST',{kind:data.kind,id:data.id,episode:episode?.id});
      closeDetails();setPlay({item:data,episode,...source});
    }catch(err){setError((err as Error).message);}
    finally{setBusy(false);}
  }
  async function toggle(item:Item){
    const id=key(item), value=!library.favorites[id];
    try{await api('/library','PUT',{type:'favorites',key:id,value});setLibrary(prev=>({...prev,favorites:{...prev.favorites,[id]:value}}));}
    catch(err){setError((err as Error).message);}
  }
  function save(p:Progress){
    if(!play)return;
    const id=key(play.item,play.episode);
    setLibrary(prev=>({...prev,progress:{...prev.progress,[id]:p}}));
    void api('/library','PUT',{type:'progress',key:id,value:p}).catch(err=>setError(err.message));
  }
  function show(title:string,items:Item[]){navigate('collection');setCollection({title,items});}
  const grid=collection?.items??(tab==='favorites'?favoriteItems:tab==='history'?progressItems:current);
  const filtered=grid.filter(i=>(!category||i.category===category)&&(!query||normalize(i.title).includes(normalize(query))));
  const heroVisible=hero&&['home','movie','series'].includes(tab)&&!category;
  const next=play?.episode&&play.item.episodes?.[play.item.episodes.findIndex(e=>e.id===play.episode?.id)+1];
  const resume=tab==='history'||collection?.title==='Continuar assistindo';
  return <>
    <header className={heroVisible?'header overlay':'header'}><button className="brand-link" aria-label="Página inicial" onClick={()=>navigate('home')}><Brand/></button><nav aria-label="Seções">{tabs.map(([id,label])=><button key={id} className={tab===id?'active':''} aria-current={tab===id?'page':undefined} onClick={()=>navigate(id)}>{label}</button>)}</nav><div className="header-actions"><button className="icon" aria-label="Pesquisar" onClick={()=>navigate('search')}><Search size={21}/></button><button className="icon avatar" aria-label="Perfil" onClick={()=>setAccount(true)}><User size={20}/></button></div></header>
    <main>
      {heroVisible&&<section className="hero" aria-label="Destaque">
        {(heroDetail?.backdrop||hero.image)&&<img className="hero-img" src={heroDetail?.backdrop||hero.image} alt="" onError={e=>{if(hero.image&&e.currentTarget.src!==hero.image)e.currentTarget.src=hero.image;else e.currentTarget.hidden=true;}} key={key(hero)}/>}
        <div className="hero-shade"/><div className="hero-body"><div className="eyebrow">{hero.kind==='series'?'Série em destaque':'Filme em destaque'}</div><h1>{hero.title}</h1>
        <div className="metadata">{[heroDetail?.genre||hero.category,heroDetail?.year,heroDetail?.duration||(heroDetail?.episodes?.length?new Set(heroDetail.episodes.map(e=>e.season)).size+' temporadas':null),heroDetail?.classification].filter(Boolean).map((v,i)=><span key={i}>{v}</span>)}{!!hero.rating&&<span className="rating">★ {hero.rating.toLocaleString('pt-BR')}</span>}</div>
        <div className="hero-actions"><button className={'icon glass '+(library.favorites[key(hero)]?'saved':'')} aria-label="Alternar favorito" aria-pressed={!!library.favorites[key(hero)]} onClick={()=>void toggle(hero)}><Star/></button><button className="primary" disabled={busy} onClick={()=>void start(hero,undefined,true)}><Play fill="currentColor" size={18}/> Reproduzir</button><button className="icon glass" aria-label="Informações" onClick={()=>void open(hero)}><CircleHelp/></button></div></div>
      </section>}
      <div className="content">
      {loading&&<p role="status">Carregando catálogo…</p>}
      {error&&<div className="notice" role="alert">{error} <button className="text-button" onClick={()=>{setError('');setLoading(true);reload(r=>r+1);}}>Tentar novamente</button></div>}
      {heroVisible&&<>
        <Shelf title="Adicionados recentemente" items={recent} select={i=>void open(i)} more={()=>show('Adicionados recentemente',recent)} badge/>
        <Shelf title="Em destaque esta semana" items={weekly.picks} select={i=>void open(i)} more={()=>show('Em destaque esta semana',weekly.picks)} ranked subtitle={weekly.fallback?'Seleção do catálogo recente':undefined}/>
        {shelves.slice(0,categoryLimit).map(shelf=><Shelf key={shelf.name} title={shelf.title} items={shelf.items} select={i=>void open(i)} more={()=>show(shelf.title,shelf.items)}/>)}
        {shelves.length>categoryLimit&&<button className="secondary load" onClick={()=>setCategoryLimit(n=>n+12)}>Mostrar mais categorias</button>}
      </>}
      {tab==='home'&&!loading&&<>
        <Shelf title="Assistido recentemente" items={watchedItems} select={i=>void open(i)} more={()=>show('Assistido recentemente',watchedItems)} emptyMessage="Seus filmes e séries assistidos aparecem aqui."/>
        <FavoriteChannels channels={favoriteChannels} select={id=>{const channel=favoriteChannels.find(item=>item.id===id);if(channel)void open(channel);}}/>
      </>}
      {tab==='live'&&!loading&&<Guide channels={catalog.live} select={id=>{const channel=catalog.live.find(item=>item.id===id);if(channel)void open(channel);}}/>}
      {tab!=='home'&&tab!=='live'&&<section className="grid-section">
        <div className="grid-head"><h2>{collection?.title||({movie:'Todos os filmes',series:'Todas as séries',live:'TV ao vivo',favorites:'Meus favoritos',search:'Pesquisar',history:'Continuar assistindo'} as Record<string,string>)[tab]}</h2>
        {tab==='search'&&<input aria-label="Buscar títulos" placeholder="Filmes, séries ou canais" value={query} onChange={e=>{setQuery(e.target.value);setLimit(60);}} autoFocus/>}
        {['movie','series','live'].includes(tab)&&!!categories.length&&<select aria-label="Categoria" value={category} onChange={e=>{setCategory(e.target.value);setLimit(60);}}><option value="">Todas as categorias</option>{categories.map(c=><option key={c}>{c}</option>)}</select>}</div>
        {!loading&&!filtered.length&&<p>Nenhum conteúdo encontrado.</p>}
        <div className={'grid '+(tab==='live'?'channels':'')}>{filtered.slice(0,limit).map(i=><Card item={i} key={key(i)} select={value=>resume?void start(value,undefined,true):void open(value)}/>)}</div>
        {filtered.length>limit&&<button className="secondary load" onClick={()=>setLimit(limit+60)}>Carregar mais</button>}
      </section>}
      {!loading&&tab==='home'&&!all.length&&!error&&<p>Nenhum conteúdo disponível.</p>}
      </div>
    </main>
    <button className="floating" aria-label="Abrir menu" onClick={()=>setMenu(true)}><Menu size={28}/></button>
    {menu&&<Modal title="Menu" close={()=>setMenu(false)}><div className="menu-links">{[...tabs,['search','Pesquisar'],['favorites','Favoritos'],['history','Continuar assistindo']].map(([id,label])=><button key={id} onClick={()=>navigate(id)}>{label}</button>)}</div></Modal>}
    {account&&<Modal title="Perfil" close={()=>setAccount(false)}><p>{profile.username}</p><p>Assinatura {profile.status==='Active'?'ativa':profile.status}</p>{Number(profile.expires)>0&&<p>Validade até {new Date(Number(profile.expires)*1000).toLocaleDateString('pt-BR')}</p>}{profile.tmdb&&<section className="detail-section"><h3>Créditos</h3><a href="https://www.themoviedb.org" target="_blank" rel="noreferrer"><img className="tmdb-logo" alt="TMDB" src="https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg"/></a><p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p></section>}<button className="secondary" onClick={()=>void api('/logout','POST',{}).then(signOut).catch(err=>setError(err.message))}>Sair</button>{error&&<p role="alert">{error}</p>}</Modal>}
    {details&&<TitleDetails key={key(details)} item={details} metadata={metadata} close={closeDetails} play={episode=>void start(details,episode)} favorite={!!library.favorites[key(details)]} toggle={()=>void toggle(details)} loading={detailLoading} error={detailError||error} retry={()=>void open(details)} season={season} setSeason={setSeason} library={library} busy={busy}/>}
    {play&&<Player key={key(play.item,play.episode)} play={play} previous={library.progress[key(play.item,play.episode)]} save={save} close={()=>setPlay(null)} next={next?()=>void start(play.item,next):undefined}/>}
  </>;
}
function App(){
  const [profile,setProfile]=useState<Profile|null|undefined>(undefined);
  useEffect(()=>{api<Profile>('/me').then(setProfile).catch(()=>setProfile(null));},[]);
  if(profile===undefined)return <main className="login"><p role="status">Carregando…</p></main>;
  return profile?<Catalog profile={profile} signOut={()=>setProfile(null)}/>:<Login accept={setProfile}/>;
}
createRoot(document.getElementById('root')!).render(<App/>);
