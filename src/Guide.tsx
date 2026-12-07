import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ChevronLeft, ChevronRight, Radio } from 'lucide-react';

type Channel = {id:string;title:string;image?:string;number?:number;category?:string};
type Programme = {title:string;startAt:number;endAt:number};
type Schedule = Record<string,Programme[]|null>;
const filters = [
  ['Todos',null],
  ['Esportes',/esport|sport|futebol|premiere|combate|espn/],
  ['Filmes',/filme|movie|cinema|telecine|\bhbo\b/],
  ['Notícias',/noticia|news|jornal|\bcnn\b/]
] as const;
const halfHour=30*60*1000;
const slots=6;
const pageSize=8;
const time=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'});
const clean=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();

export default function Guide({channels,select}:{channels:Channel[];select:(id:string)=>void}){
  const [filter,setFilter]=useState(0);
  const [category,setCategory]=useState('');
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(0);
  const [now,setNow]=useState(Date.now);
  const [offset,setOffset]=useState(0);
  const [schedule,setSchedule]=useState<Schedule>({});
  const [failure,setFailure]=useState('');
  const [revision,retry]=useState(0);
  const categories=useMemo(()=>[...new Set(channels.flatMap(channel=>channel.category?[channel.category]:[]))].sort(),[channels]);
  const matching=useMemo(()=>channels.filter(channel=>{
    const pattern=filters[filter][1];
    return (!pattern||pattern.test(clean(channel.category||''))||pattern.test(clean(channel.title)))&&
      (!category||channel.category===category)&&(!query.trim()||clean(channel.title).includes(clean(query.trim())));
  }),[channels,filter,category,query]);
  const pages=Math.max(1,Math.ceil(matching.length/pageSize));
  const activePage=Math.min(page,pages-1);
  const visible=matching.slice(activePage*pageSize,(activePage+1)*pageSize);
  const ids=visible.map(channel=>channel.id).join(',');
  const start=Math.floor(now/halfHour)*halfHour+offset*halfHour;
  const end=start+slots*halfHour;
  const percent=(value:number)=>100*(value-start)/(end-start);
  const nowLine=now>=start&&now<end?percent(now):null;
  const loading=!!ids&&!failure&&visible.some(channel=>!(channel.id in schedule));

  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),15000);
    return()=>clearInterval(timer);
  },[]);
  useEffect(()=>{
    setFailure('');
    if(!ids)return;
    const controller=new AbortController();
    fetch('/api/guide?'+new URLSearchParams({ids}),{signal:controller.signal}).then(async response=>{
      if(response.status===404)throw Error('Reinicie o servidor do WebApp TV para carregar a versão atual do Guia.');
      if(response.status===401)throw Error('Sua sessão expirou. Entre novamente para abrir o Guia de TV.');
      if(!response.ok)throw Error('Não foi possível carregar a programação.');
      const data:Schedule=await response.json();
      if(!controller.signal.aborted)setSchedule(data);
    }).catch(error=>{if(!controller.signal.aborted)setFailure(error instanceof TypeError?'Sem conexão com o servidor do WebApp TV.':error.message);});
    return()=>controller.abort();
  },[ids,revision,Math.floor(now/60000)]);

  return <section className="guide">
    <div className="guide-heading"><h2><Radio size={22}/> Guia de TV</h2><span>Agora <strong>{time.format(now)}</strong></span></div>
    <div className="guide-controls">
      <div className="guide-filters" aria-label="Filtrar canais">{filters.map(([label],index)=><button key={label} aria-pressed={filter===index} onClick={()=>{setFilter(index);setCategory('');setPage(0);}}>{label}</button>)}</div>
      <div className="guide-inputs"><input aria-label="Buscar canal" placeholder="Buscar canal" value={query} onChange={event=>{setQuery(event.target.value);setPage(0);}}/>
      {!!categories.length&&<select aria-label="Categoria do canal" value={category} onChange={event=>{setCategory(event.target.value);setPage(0);}}><option value="">Todas as categorias</option>{categories.map(value=><option key={value}>{value}</option>)}</select>}</div>
    </div>
    <div className="guide-navigation">
      <button className="icon" aria-label="Horário anterior" disabled={offset===0} onClick={()=>setOffset(value=>value-1)}><ChevronLeft size={18}/></button>
      <button className="text-button" onClick={()=>setOffset(0)}>Voltar ao agora</button>
      <button className="icon" aria-label="Próximo horário" disabled={offset>=6} onClick={()=>setOffset(value=>value+1)}><ChevronRight size={18}/></button>
    </div>
    {failure&&<p role="alert">{failure} <button className="text-button" onClick={()=>retry(n=>n+1)}>Tentar novamente</button></p>}
    {Object.values(schedule).some(row=>row===null)&&!failure&&<p>Alguns canais estão com a programação indisponível. <button className="text-button" onClick={()=>retry(n=>n+1)}>Tentar novamente</button></p>}
    {visible.length>0?<div className="guide-scroll" tabIndex={0} role="region" aria-label="Grade de horários. Deslize para ver mais.">
      <div className="guide-table">
        <div className="guide-row guide-header-row"><div className="guide-channel-label">Canais</div>
          <div className="guide-time-head">{Array.from({length:slots},(_,index)=><span key={index}>{time.format(start+index*halfHour)}</span>)}</div>
        </div>
        {visible.map(channel=>{
          const programmes=(schedule[channel.id]||[]).filter(programme=>programme.endAt>start&&programme.startAt<end);
          return <div className="guide-row" key={channel.id}>
            <button className="guide-channel-label guide-channel" onClick={()=>select(channel.id)}>
              {channel.number!==undefined&&<small>{String(channel.number).padStart(2,'0')}</small>}
              {channel.image&&<img src={channel.image} alt="" loading="lazy" onError={event=>event.currentTarget.hidden=true}/>}
              <strong>{channel.title}</strong>
            </button>
            <div className="guide-track">
              {!programmes.length&&<span className="guide-empty">{loading&&!(channel.id in schedule)?'Carregando programação…':'Sem programação neste horário'}</span>}
              {programmes.map((programme,index)=>{
                const from=Math.max(programme.startAt,start);
                const to=Math.min(programme.endAt,end);
                const current=programme.startAt<=now&&now<programme.endAt;
                const progress=Math.round(100*(now-programme.startAt)/(programme.endAt-programme.startAt));
                const label=programme.title||'Programa sem título';
                return <button className={'guide-program '+(current?'on-air':'')} key={programme.startAt+':'+index}
                  style={{'--block-left':percent(from)+'%','--block-width':percent(to)-percent(from)+'%'} as CSSProperties}
                  title={label+' · '+time.format(programme.startAt)+' – '+time.format(programme.endAt)}
                  onClick={()=>select(channel.id)}>
                  <strong>{label}</strong><small>{time.format(programme.startAt)} – {time.format(programme.endAt)}</small>
                  {current&&<progress value={progress} max={100} aria-label="Progresso da transmissão"/>}
                </button>;
              })}
              {nowLine!==null&&<span className="guide-now" style={{left:nowLine+'%'}} aria-hidden="true"/>}
            </div>
          </div>;
        })}
      </div>
    </div>:<p>Nenhum canal encontrado.</p>}
    {pages>1&&<div className="guide-paging">
      <button className="secondary" disabled={activePage===0} onClick={()=>setPage(activePage-1)}>Anteriores</button>
      <span aria-live="polite">{activePage+1} de {pages}</span>
      <button className="secondary" disabled={activePage+1>=pages} onClick={()=>setPage(activePage+1)}>Próximos</button>
    </div>}
  </section>;
}
