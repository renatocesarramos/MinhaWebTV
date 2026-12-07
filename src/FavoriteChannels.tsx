import { useEffect, useState } from 'react';
import { Radio } from 'lucide-react';

type Channel = {id:string;title:string;image?:string};
type Programme = {title:string;image?:string;startAt:number;endAt:number};
type Schedule = Record<string,Programme[]|null>;
const pageSize=8;
const time=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'});

function ChannelCard({channel,programme,now,loading,select}:{channel:Channel;programme?:Programme;now:number;loading:boolean;select:()=>void}){
  const [failed,setFailed]=useState<string>();
  const artwork=programme?.image===failed?undefined:programme?.image;
  return <button className="favorite-channel" onClick={select} aria-label={channel.title+(programme?.title?' — '+programme.title:'')}>
    <span className="favorite-channel-frame">
      {artwork?<img className="favorite-channel-cover" src={artwork} alt="" loading="lazy" onError={()=>setFailed(artwork)}/>
        :channel.image?<img className="favorite-channel-logo" src={channel.image} alt="" loading="lazy" onError={event=>event.currentTarget.hidden=true}/>
        :<Radio className="favorite-channel-placeholder" aria-hidden="true" size={30}/>}
      <span className="favorite-channel-heading"><strong>{channel.title}</strong><span className="favorite-channel-live"><i/> AO VIVO</span></span>
      {programme&&<progress aria-label="Progresso do programa" max={programme.endAt-programme.startAt} value={now-programme.startAt}/>}
    </span>
    <strong className="favorite-channel-title">{programme?.title||(loading?'Carregando programação…':'Programação indisponível')}</strong>
    {programme&&<span className="favorite-channel-time">{time.format(programme.startAt)} – {time.format(programme.endAt)}</span>}
  </button>;
}

export default function FavoriteChannels({channels,select}:{channels:Channel[];select:(id:string)=>void}){
  const [page,setPage]=useState(0);
  const [now,setNow]=useState(Date.now);
  const [schedule,setSchedule]=useState<Schedule>({});
  const [loading,setLoading]=useState(true);
  const pages=Math.max(1,Math.ceil(channels.length/pageSize));
  const activePage=Math.min(page,pages-1);
  const visible=channels.slice(activePage*pageSize,(activePage+1)*pageSize);
  const ids=visible.map(channel=>channel.id).join(',');
  const minute=Math.floor(now/60000);
  useEffect(()=>{
    if(!ids)return;
    const timer=setInterval(()=>setNow(Date.now()),15000);
    return()=>clearInterval(timer);
  },[!!ids]);
  useEffect(()=>{
    if(!ids)return;
    setLoading(true);
    const controller=new AbortController();
    fetch('/api/guide?'+new URLSearchParams({ids}),{signal:controller.signal})
      .then(response=>{if(!response.ok)throw Error('Guia indisponível');return response.json() as Promise<Schedule>;})
      .then(data=>{if(!controller.signal.aborted)setSchedule(prev=>({...prev,...data}));})
      .catch(()=>{})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[ids,minute]);
  return <section className="shelf empty-shelf favorite-channels">
    <h2>Canais favoritos</h2>
    {!visible.length?<p>Favorite um canal na aba TV ao vivo para encontrá-lo aqui.</p>:<div className="favorite-channel-grid">
      {visible.map(channel=>{
        const programme=schedule[channel.id]?.find(row=>row.startAt<=now&&now<row.endAt);
        return <ChannelCard key={channel.id} channel={channel} programme={programme} now={now} loading={loading&&!(channel.id in schedule)} select={()=>select(channel.id)}/>;
      })}
    </div>}
    {pages>1&&<div className="guide-paging">
      <button className="secondary" disabled={activePage===0} onClick={()=>setPage(activePage-1)}>Anteriores</button>
      <span aria-live="polite">{activePage+1} de {pages}</span>
      <button className="secondary" disabled={activePage+1>=pages} onClick={()=>setPage(activePage+1)}>Próximos</button>
    </div>}
  </section>;
}
