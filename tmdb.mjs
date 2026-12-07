const normalize = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const validId = value => /^[1-9]\d{0,11}$/.test(String(value));
const image = (path,size) => /^\/[\w-]+\.(?:jpg|png|webp)$/i.test(path || '') ? 'https://image.tmdb.org/t/p/'+size+path : undefined;
const day = 86400000;

function titleQuery(title) {
  const year = /\(((?:19|20)\d{2})\)/.exec(title)?.[1];
  const name = title.trim().replace(/^(?:\[[^\]]+\]\s*)+/, '')
    .replace(/\s*\(((?:19|20)\d{2})\)/, '')
    .replace(/(?:\s*\[(?:4K|UHD|FHD|HD|DUB|LEG|DUAL|LEGENDADO|DUBLADO)\])+$/i, '').trim();
  return {name:name || title,year};
}

export function createTmdb(db, token, namespace) {
  if (!token) return null;
  db.exec('CREATE TABLE IF NOT EXISTS tmdb_metadata (cache_key TEXT PRIMARY KEY, title TEXT NOT NULL, payload TEXT NOT NULL, expires INTEGER NOT NULL)');
  const read = db.prepare('SELECT payload FROM tmdb_metadata WHERE cache_key=? AND title=? AND expires>?');
  const store = db.prepare('INSERT INTO tmdb_metadata VALUES (?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET title=excluded.title,payload=excluded.payload,expires=excluded.expires');
  const pending = new Map();
  async function request(path, params) {
    const url = new URL('https://api.themoviedb.org/3/'+path);
    url.search = new URLSearchParams(params);
    const response = await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(5000)});
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('TMDB indisponível');
    return response.json();
  }
  async function identify(type,item,details) {
    for (const id of [details?.tmdbId,item.tmdbId]) if (validId(id)) return String(id);
    const {name,year:parsedYear} = titleQuery(item.title);
    const year = /^\d{4}$/.test(details?.year || '') ? details.year : parsedYear;
    const results = await request('search/'+type,{query:name,language:'pt-BR',include_adult:'false',...(year?{[type==='movie'?'year':'first_air_date_year']:year}:{})});
    if (!results || results.total_pages > 1) return null;
    const matches = (results.results || []).filter(candidate=>{
      const names = [candidate.title,candidate.original_title,candidate.name,candidate.original_name];
      const date = candidate.release_date || candidate.first_air_date;
      return names.some(value=>normalize(value)===normalize(name)) && (!year || date?.startsWith(year));
    });
    return matches.length===1 && validId(matches[0].id) ? String(matches[0].id) : null;
  }
  async function load(item,details) {
    const type=item.kind==='movie'?'movie':'tv';
    const id=await identify(type,item,details);
    if (!id) return null;
    const raw=await request(type+'/'+id,{language:'pt-BR',append_to_response:'credits,videos,release_dates,content_ratings'});
    if (!raw) return null;
    const duration=raw.runtime || raw.episode_run_time?.[0];
    const certification=raw.release_dates?.results?.find(entry=>entry.iso_3166_1==='BR')?.release_dates?.find(entry=>entry.certification)?.certification ||
      raw.content_ratings?.results?.find(entry=>entry.iso_3166_1==='BR')?.rating;
    const trailers=(raw.videos?.results || []).filter(video=>video.site==='YouTube'&&['Trailer','Teaser'].includes(video.type)&&/^[\w-]{11}$/.test(video.key));
    return {
      id,plot:raw.overview || undefined,backdrop:image(raw.backdrop_path,'w1280'),
      genre:raw.genres?.map(genre=>genre.name).filter(Boolean).join(', '),
      date:raw.release_date || raw.first_air_date,duration:duration?duration+' min':undefined,
      classification:certification,rating:raw.vote_count>0?raw.vote_average:undefined,
      status:raw.status,countries:raw.origin_country?.length?raw.origin_country:raw.production_countries?.map(country=>country.iso_3166_1),
      language:raw.original_language,
      cast:(raw.credits?.cast || []).slice(0,16).map(person=>({id:person.cast_id || person.credit_id || person.id,name:person.name,character:person.character,photo:image(person.profile_path,'w185')})),
      trailers:[...new Map(trailers.map(video=>[video.key,{key:video.key,title:video.name}])).values()].slice(0,6)
    };
  }
  return (item,getDetails)=>{
    const key=JSON.stringify([namespace,item.kind,item.id]);
    if(pending.has(key))return pending.get(key);
    const cached=read.get(key,item.title,Date.now());
    if(cached)return Promise.resolve(JSON.parse(cached.payload));
    const promise=(async()=>{
      const details=validId(item.tmdbId)?undefined:await getDetails().catch(()=>null);
      const payload=await load(item,details);
      store.run(key,item.title,JSON.stringify(payload),Date.now()+(payload?7*day:day));
      return payload;
    })().finally(()=>pending.delete(key));
    pending.set(key,promise);
    return promise;
  };
}
