/* MILITIA STUDIO — Phase 1 visual prototype (UI + navigation only; no real audio/AI yet) */
(() => {
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $('#view');

/* ---------- icons ---------- */
const P = {
  home:'<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  discover:'<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  studio:'<path d="M4 20V10M9 20V4M14 20v-7M19 20V8"/><circle cx="4" cy="8" r="2"/><circle cx="14" cy="11" r="2"/>',
  msg:'<path d="M4 5h16v11H8l-4 4z"/><path d="M8 10h8M8 13h5"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  bell:'<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  heart:'<path d="M12 20s-7-4.5-9-9a4.5 4.5 0 0 1 9-3 4.5 4.5 0 0 1 9 3c-2 4.5-9 9-9 9z"/>',
  chat:'<path d="M21 12a8 8 0 0 1-12 7l-5 1 1-4.5A8 8 0 1 1 21 12z"/>',
  share:'<path d="M4 12v7h16v-7M12 3v13M7 8l5-5 5 5"/>',
  bookmark:'<path d="M6 3h12v18l-6-4-6 4z"/>',
  file:'<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M12 11v6M9 14h6"/>',
  beat:'<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  spark:'<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
  vox:'<path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/><path d="M3 3l18 18"/>',
  tune:'<path d="M2 12h3l2-6 3 12 3-9 2 6 2-3h5"/>',
  piano:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v10M13 4v10M18 4v10M8 14v6M13 14v6M18 14v6"/>',
  rec:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>',
  import:'<path d="M12 3v12M7 10l5 5 5-5M4 19h16"/>',
  crown:'<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>',
  sliders:'<path d="M6 3v18M12 3v18M18 3v18"/><rect x="4" y="13" width="4" height="3" rx="1"/><rect x="10" y="6" width="4" height="3" rx="1"/><rect x="16" y="15" width="4" height="3" rx="1"/>',
  back:'<path d="M15 5l-7 7 7 7"/>',
  more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  send:'<path d="M4 12l16-8-6 16-2-6z"/>',
  link:'<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1"/><path d="M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  music:'<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  x:'<path d="M6 6l12 12M18 6L6 18"/>',
  fire:'<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-7 2 1 3 2 3-3z"/>',
  collab:'<circle cx="8" cy="8" r="3"/><circle cx="16" cy="8" r="3"/><path d="M2 20c1-3 3.5-5 6-5s5 2 6 5M14 15c3 0 6 2 8 5"/>',
};
const ic = (n, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}">${P[n]}</svg>`;
const playIco = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
const pauseIco = '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';

/* ---------- procedural cover art (no external images) ---------- */
function rnd(seed){let s=seed*9301+49297;return()=>((s=(s*9301+49297)%233280)/233280)}
const HUES=[['#1a1205','#3b2a08'],['#0d0d0d','#2a1f0a'],['#120a02','#4a3510'],['#0a0a0a','#1f1a12'],['#160e04','#2d2210'],['#0b0b0b','#352812']];
function art(seed, style){
  const r=rnd(seed+3), h=HUES[seed%HUES.length], st=style ?? seed%5, id='a'+seed+'_'+Math.floor(r()*1e6);
  let g='';
  if(st===0){ // sun rings
    for(let i=0;i<7;i++) g+=`<circle cx="${50+r()*10}" cy="${45+r()*10}" r="${12+i*9}" fill="none" stroke="url(#${id}g)" stroke-width="${.4+r()*1.4}" opacity="${.9-i*.11}"/>`;
  } else if(st===1){ // skyline LA
    let x=0; while(x<100){const w=4+r()*9,hh=15+r()*45; g+=`<rect x="${x}" y="${100-hh}" width="${w}" height="${hh}" fill="#0a0a0a" stroke="url(#${id}g)" stroke-width=".35"/>`; for(let k=0;k<4;k++) if(r()>.5) g+=`<rect x="${x+1+r()*(w-2)}" y="${100-hh+3+r()*(hh-6)}" width="1" height="1.4" fill="#F4C430" opacity=".8"/>`; x+=w+.6;}
    g=`<circle cx="70" cy="34" r="16" fill="url(#${id}g)" opacity=".9"/>`+g;
  } else if(st===2){ // graffiti strokes
    for(let i=0;i<9;i++){const y=10+r()*80; g+=`<path d="M${-5+r()*10} ${y} C ${30+r()*20} ${y-30+r()*60}, ${50+r()*20} ${y-30+r()*60}, 105 ${y-15+r()*30}" stroke="url(#${id}g)" stroke-width="${1+r()*4}" fill="none" stroke-linecap="round" opacity="${.35+r()*.6}"/>`;}
    for(let i=0;i<30;i++) g+=`<circle cx="${r()*100}" cy="${r()*100}" r="${r()*1.2}" fill="#F4C430" opacity="${r()}"/>`;
  } else if(st===3){ // waveform bars
    for(let i=0;i<40;i++){const hh=6+Math.abs(Math.sin(i*.45+seed))*38*r()+4; g+=`<rect x="${4+i*2.33}" y="${55-hh/2}" width="1.4" height="${hh}" rx=".7" fill="url(#${id}g)"/>`;}
  } else { // crown / diamond
    g+=`<path d="M50 12 L82 50 L50 88 L18 50 Z" fill="none" stroke="url(#${id}g)" stroke-width="1.2"/><path d="M50 24 L70 50 L50 76 L30 50 Z" fill="url(#${id}g)" opacity=".18"/><path d="M34 54l6-12 10 8 10-8 6 12z" fill="url(#${id}g)"/>`;
    for(let i=0;i<20;i++) g+=`<circle cx="${r()*100}" cy="${r()*100}" r="${r()*.9}" fill="#fff" opacity="${r()*.7}"/>`;
  }
  return `<svg class="art" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${h[1]}"/><stop offset="1" stop-color="${h[0]}"/></linearGradient><linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#D4AF37"/><stop offset=".5" stop-color="#F4C430"/><stop offset="1" stop-color="#BF953F"/></linearGradient><radialGradient id="${id}v" cx=".5" cy=".4" r=".7"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".7"/></radialGradient></defs><rect width="100" height="100" fill="url(#${id}b)"/>${g}<rect width="100" height="100" fill="url(#${id}v)"/></svg>`;
}
const cover = (seed, title='', style) => `<div class="cover">${art(seed, style)}${title?`<div class="ttl gt">${title}</div>`:''}</div>`;
const avatar = (init, seed=0, size='') => `<div class="av" style="background:${['linear-gradient(135deg,#D4AF37,#F4C430,#BF953F)','linear-gradient(135deg,#3a2a08,#D4AF37)','linear-gradient(135deg,#F4C430,#7a5c12)','linear-gradient(135deg,#BF953F,#2a1f0a)','linear-gradient(135deg,#fff1b8,#BF953F)'][seed%5]};${size}">${init}</div>`;
function wave(n, seed=1, cls=''){const r=rnd(seed);let s='';for(let i=0;i<n;i++){const v=.15+Math.abs(Math.sin(i*.33+seed))*.55+r()*.3;s+=`<b style="height:${Math.min(100,v*100)}%"></b>`}return `<div class="wave ${cls}">${s}</div>`}

/* ---------- mock data ---------- */
const ME = {name:'Melitia Marie', handle:'@iammelitia_marie444', init:'MM'};
const POSTS = [
  {t:'Grand Ronde Gold',a:'Melitia Marie',i:'MM',cap:'818 to the world. Recorded in Militia Studio 🏆 #IAM #ChicanaRap',snd:'Original sound · Melitia Marie',l:'24.8K',c:'1.2K',s:'3.4K',seed:7,st:0},
  {t:'Valley Nights',a:'OVERLORDZ',i:'OZ',cap:'Collective cypher — drop your verse on this beat 👇',snd:'Valley Nights (Beat) · 92 BPM',l:'18.1K',c:'964',s:'2.1K',seed:12,st:1},
  {t:'Healing Frequencies',a:'Melitia Marie',i:'MM',cap:'Music is how I process & heal. This one is for every caregiver. 🤍',snd:'Healing Frequencies · Melitia Marie',l:'41.3K',c:'3.8K',s:'9.7K',seed:3,st:3},
  {t:'Burbank Boulevard',a:'Kaila B',i:'KB',cap:'Mastered with Melitia Master in 30 seconds?? 🔥',snd:'Burbank Boulevard · Kaila B',l:'9.4K',c:'402',s:'811',seed:21,st:2},
  {t:'Crown Season',a:'TLB',i:'TL',cap:'Gold on black. Always. #MilitiaStudio',snd:'Crown Season · TLB ft. Melitia Marie',l:'12.6K',c:'733',s:'1.5K',seed:9,st:4},
  {t:'Lowrider Love',a:'Corlee DTM',i:'CD',cap:'AI Beat Generator → my vocals → posted. Easy.',snd:'Lowrider Love · Corlee DTM',l:'6.2K',c:'288',s:'510',seed:30,st:2},
];
const STORIES = [['Your Story','MM',0],['OVERLORDZ','OZ',1],['Kaila B','KB',2],['TLB','TL',3],['Corlee','CD',4],['I AM','IA',0],['Missy','MS',2],['Melody','ME',1],['818 Cypher','81',3]];
const SOUNDS = [
  ['Gold Teeth Drill','Melitia Marie','140 BPM',4,3],['Valley Lowrider','OVERLORDZ','88 BPM',11,1],['Sacred Smoke','I AM Beats','72 BPM',15,0],['Cyber Barrio','Kaila B','128 BPM',19,2],
  ['Umpqua Rain','Melitia Marie','80 BPM',23,3],['Night Shift','TLB','96 BPM',27,4],['818 Anthem','Corlee DTM','100 BPM',31,1],['Crown Me','Melitia Marie','94 BPM',35,4],
];
const CHART = [['Healing Frequencies','Melitia Marie',3],['Grand Ronde Gold','Melitia Marie',7],['Valley Nights','OVERLORDZ',12],['Crown Season','TLB ft. Melitia Marie',9],['Burbank Boulevard','Kaila B',21]];
const THREADS = [
  {id:'overlordz',n:'OVERLORDZ Collective',i:'OZ',m:'Kaila: that hook is crazy 🔥 send stems',tm:'2m',u:3,s:1},
  {id:'kaila',n:'Kaila B',i:'KB',m:'Collab invite: "Burbank Boulevard (Remix)"',tm:'14m',u:1,s:2},
  {id:'tlb',n:'TLB',i:'TL',m:'Shared a track with you',tm:'1h',u:0,s:3},
  {id:'corlee',n:'Corlee DTM',i:'CD',m:'Mastered version sounds 💯',tm:'3h',u:0,s:4},
  {id:'iam',n:'I AM Team',i:'IA',m:'Your release is live on the I AM app ✨',tm:'Yesterday',u:0,s:0},
];
const RELEASES = [['Grand Ronde Gold',7,0],['Healing Frequencies',3,3],['Crown Me',35,4],['Gold Teeth Drill',4,3],['Umpqua Rain',23,3],['Valley Queen',40,1],['Sacred Smoke',15,0],['818 Forever',44,2],['Elemental Love',48,4]];

/* ---------- nav ---------- */
const TABS=[['home','Home','home'],['discover','Discover','discover'],['create','Create','plus'],['studio','Studio','studio'],['messages','IM','msg'],['profile','Profile','user']];
function renderNav(){
  const cur=(location.hash.slice(1)||'home').split('/')[0];
  const map={ai:'create',chat:'messages'}; const act=map[cur]||cur;
  const items=TABS.map(([id,l,i])=>`<a href="#${id}" class="tab ${id==='create'?'create':''} ${act===id?'on':''}" aria-label="${l}">${id==='create'?`<span class="plus">${ic(i)}</span>`:ic(i)}<span>${l}</span></a>`).join('');
  $('#tabbar').innerHTML=items;
  $('#rail').innerHTML=`<div class="brand">${logo()}</div>${items}<div style="flex:1"></div><div class="notice">Phase 1 prototype — look &amp; feel + navigation. Audio &amp; AI not wired yet.</div>`;
}
const logo=()=>`<div class="logo"><div class="mark">I AM</div><div class="t wm gt">MILITIA STUDIO<small>MELITIA MARIE PRODUCTIONS</small></div></div>`;
function toast(t){const e=$('#toast');e.textContent=t;e.classList.add('on');clearTimeout(e._t);e._t=setTimeout(()=>e.classList.remove('on'),2200)}

/* ---------- screens ---------- */
const S={};
S.home=()=>`
<div class="wrap screen">
  <div class="hdr">${logo()}<div class="row"><button class="ibtn" data-toast="Search coming soon">${ic('search')}</button><button class="ibtn" data-toast="3 new notifications">${ic('bell')}<span class="dot"></span></button></div></div>
  <div class="stories">${STORIES.map(([n,i,s],k)=>`<button class="story ${k>5?'seen':''}" data-toast="${k?n+'’s story':'Add to your story'}"><div class="ring">${avatar(i,s,'width:100%;height:100%;border-radius:50%;border:3px solid #0A0A0A')}${k?'':'<span class="add">+</span>'}</div>${n}</button>`).join('')}</div>
  <div class="chips" style="margin-bottom:14px"><span class="chip on">For You</span><span class="chip">Following</span><span class="chip">818 Local</span><span class="chip">Collabs</span><span class="chip">New Beats</span></div>
  <div class="feed">${POSTS.map((p,k)=>`
    <article class="post" data-post="${k}">${art(p.seed,p.st)}<div class="shade"></div>
      <div class="top"><span class="badge">${k%3===0?'🔥 Trending':k%3===1?'Beat':'New Drop'}</span><button class="ibtn" style="width:34px;height:34px;background:rgba(0,0,0,.35)" aria-label="more">${ic('more')}</button></div>
      <button class="play" data-play="${k}" aria-label="Play">${playIco}</button>
      <div class="meta">
        <div class="who">${avatar(p.i,k)}${p.a}<span class="follow">Follow</span></div>
        <h3 class="gt">${p.t}</h3><p class="cap">${p.cap}</p>
        ${wave(46,p.seed,'dim')}
        <div class="snd">${ic('music').replace('<svg','<svg style="width:14px;height:14px;stroke:#F4C430;fill:none;stroke-width:2"')} ${p.snd}</div>
      </div>
      <div class="acts">
        <button class="act" data-like>${'<span class="c">'+ic('heart')+'</span>'}${p.l}</button>
        <button class="act" data-toast="Comments open in Phase 2"><span class="c">${ic('chat')}</span>${p.c}</button>
        <button class="act" data-share="${p.t}"><span class="c">${ic('share')}</span>${p.s}</button>
        <button class="act" data-toast="Saved to your sounds"><span class="c">${ic('bookmark')}</span>Save</button>
      </div>
    </article>`).join('')}</div>
  <p class="proto">MILITIA STUDIO · PHASE 1 VISUAL PROTOTYPE</p>
</div>`;

S.discover=()=>`
<div class="wrap screen">
  <div class="hdr"><h1 class="wm gt">DISCOVER</h1><button class="ibtn" data-toast="Filters coming soon">${ic('sliders')}</button></div>
  <label class="search">${ic('search')}<input placeholder="Search sounds, beats, artists, collabs…"></label>
  <div class="chips" style="margin-top:12px"><span class="chip on">Trending</span><span class="chip">Hip-Hop</span><span class="chip">Drill</span><span class="chip">Oldies Soul</span><span class="chip">Cumbia Trap</span><span class="chip">R&amp;B</span><span class="chip">Lo-Fi</span></div>
  <div class="hero" style="margin-top:16px">${art(50,1)}<div class="hshade"></div><span class="badge" style="align-self:flex-start">Featured Artist</span><h2 class="gt">MELITIA MARIE</h2><div class="mut" style="font-size:13px;margin-bottom:12px">Chicana · 818 · OVERLORDZ — new single “Grand Ronde Gold”</div><div><a href="#profile" class="btn gold">Listen now</a></div></div>
  <div class="two">
    <div><div class="sec"><h2>🔥 Trending Sounds</h2><a href="#discover">See all</a></div>
      <div class="grid">${SOUNDS.map(([t,a,b,s,st])=>`<button class="tile" style="text-align:left" data-toast="Previewing “${t}”">${cover(s,'',st)}<div class="nm">${t}</div><div class="by">${a} · ${b}</div></button>`).join('')}</div></div>
    <div><div class="sec"><h2>Top 5 · This Week</h2><a href="#discover">Charts</a></div>
      <div class="chart card" style="padding:6px">${CHART.map(([t,a,s],k)=>`<div class="crow"><span class="n ${k<3?'gt':'mut'}">${k+1}</span>${cover(s)}<div class="i"><b>${t}</b><span>${a}</span></div><button class="mini" data-toast="Previewing “${t}”">${playIco}</button></div>`).join('')}</div>
      <div class="sec"><h2>Rising Producers</h2></div>
      <div class="hs">${STORIES.slice(1,8).map(([n,i,s])=>`<div style="text-align:center;flex:none;width:76px;font-size:12px">${avatar(i,s,'width:64px;height:64px;border-radius:50%;margin:0 auto 6px;border:2px solid #D4AF37')}${n}</div>`).join('')}</div>
    </div>
  </div>
</div>`;

const TOOLS=[
  ['New Project','Multitrack DAW','file','#studio',1],['AI Beat Generator','Beats from a vibe','beat','#ai/beat',1],['AI Song','Suno-style vocals','spark','#ai/song',1],
  ['Vocal Remover','Split stems','vox','',0],['Auto-Tune','Pitch & key','tune','',0],['Piano Roll','MIDI editor','piano','',0],
  ['Record','Voice & instrument','rec','#studio',0],['Import','Files & stems','import','',0],['Melitia Master','Pro mastering','crown','#studio/master',1],
  ['Collab','Invite artists','collab','',0],
];
S.create=()=>`
<div class="wrap screen">
  <div class="hdr"><div><h1 class="wm gt">CREATE</h1><div class="mut" style="font-size:13px;margin-top:4px">What are we making today, Melitia?</div></div><button class="ibtn" data-toast="Templates coming soon">${ic('more')}</button></div>
  <div class="tools">${TOOLS.map(([n,d,i,h,f])=>`<a class="tool card ${f?'feat':''}" ${h?`href="${h}"`:`data-toast="${n} — UI coming in Phase 2"`}>${n==='AI Song'?'<span class="badge new">AI</span>':n==='Melitia Master'?'<span class="badge new">PRO</span>':''}<span class="ic">${ic(i)}</span>${n}<small>${d}</small></a>`).join('')}</div>
  <div class="sec"><h2>Recent Projects</h2><a href="#studio">Open Studio</a></div>
  <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(250px,1fr))">${[['Grand Ronde Gold (v3)','4 tracks · 92 BPM · edited 2h ago',7],['Healing Frequencies','6 tracks · 80 BPM · yesterday',3],['818 Cypher ft. OVERLORDZ','8 tracks · 96 BPM · Dec 2',12]].map(([t,d,s])=>`<a href="#studio" class="recent card"><div style="width:58px;flex:none">${cover(s)}</div><div style="min-width:0"><b style="font-size:14px">${t}</b><div class="mut" style="font-size:12px;margin-top:3px">${d}</div></div></a>`).join('')}</div>
</div>`;

const TRACKS=[['Drums','#F4C430',[[0,.48],[.52,.46]],5],['Bass','#D4AF37',[[.08,.4],[.5,.42]],8],['Melody','#E8C77A',[[.0,.3],[.34,.62]],13],['Vocals','#FFE9A8',[[.16,.36],[.58,.38]],17]];
const knob=(v,l)=>{const a=-135+v*270,rad=(a-90)*Math.PI/180,x=22+14*Math.cos(rad),y=22+14*Math.sin(rad),len=v*0.75*2*Math.PI*18;return `<div class="knob" data-knob="${v}"><svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="18" fill="none" stroke="#2a2a2a" stroke-width="3" stroke-dasharray="${.75*2*Math.PI*18} 999" transform="rotate(135 22 22)" stroke-linecap="round"/><circle class="kr" cx="22" cy="22" r="18" fill="none" stroke="url(#gold)" stroke-width="3" stroke-dasharray="${len} 999" transform="rotate(135 22 22)" stroke-linecap="round" style="filter:drop-shadow(0 0 3px #F4C430)"/><circle cx="22" cy="22" r="13" fill="#1a1a1a" stroke="#333"/><line class="kp" x1="22" y1="22" x2="${x}" y2="${y}" stroke="#F4C430" stroke-width="2.5" stroke-linecap="round"/></svg><div class="kl">${l}</div></div>`};
const fader=(v)=>`<div class="fader" data-fader="${v}"><div class="tr"><i style="height:${v*100}%"></i></div><div class="cap" style="bottom:${v*100}%"></div></div>`;
S.studio=()=>`
<div class="wrap screen studio" style="max-width:1300px">
  <div class="hdr" style="margin-bottom:2px"><div class="row"><a href="#create" class="ibtn">${ic('back')}</a><div><div class="wm gt" style="font-size:15px">GRAND RONDE GOLD</div><div class="mut" style="font-size:11px;margin-top:3px">Project · autosaved</div></div></div><button class="mmbtn" data-master>${ic('crown')} Melitia Master</button></div>
  <div class="transport card">
    <div class="tp"><button class="tbtn" data-stop aria-label="Stop"><svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></button><button class="tbtn tplay" data-tplay aria-label="Play">${playIco}</button><button class="tbtn rec" data-rec aria-label="Record"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/></svg></button></div>
    <div class="lcd"><div><span>TIME</span><b id="clock">00:00.0</b></div><div><span>BAR</span><b id="bar">1.1</b></div><div><span>BPM</span><b>92</b></div><div><span>KEY</span><b>F♯m</b></div></div>
    <div class="tp"><button class="chip on" data-toast="Metronome on">♩ Click</button><button class="chip" data-toast="Loop on">⟲ Loop</button></div>
  </div>
  <div class="arr">
    <div class="tracks card" id="tracks">
      <div class="ruler">${[1,2,3,4,5,6,7,8].map(n=>`<span>${n}</span>`).join('')}</div>
      ${TRACKS.map(([n,c,clips,s],k)=>`<div class="lane"><div class="lh"><b><i style="color:${c}"></i>${n}</b><div class="ms"><button data-tg>M</button><button data-tg>S</button><button data-tg class="${k===3?'on':''}">R</button></div></div><div class="lt">${clips.map(([x,w],j)=>`<div class="clip" style="left:${x*100}%;width:${w*100}%;color:${c};background:linear-gradient(90deg,${c}22,${c}0d);box-shadow:inset 0 0 0 1px ${c}55"><span class="cl">${n.toUpperCase()} ${j+1}</span>${wave(Math.round(w*90),s+j,'trk')}</div>`).join('')}</div></div>`).join('')}
      <div class="playhead" id="ph" style="left:118px"></div>
    </div>
    <div class="master card"><div class="lbl">MASTER</div><div class="meters"><div class="meter"><i id="mL" style="height:10%"></i></div><div class="meter"><i id="mR" style="height:10%"></i></div></div><div class="vslider" data-vs style="min-height:120px"><div class="fill" style="height:78%"></div><div class="cap" style="bottom:78%"></div></div><div class="lbl gt" style="font-family:ui-monospace,monospace">-0.8 dB</div></div>
  </div>
  <div class="mixer card"><div class="row" style="justify-content:space-between;margin-bottom:12px"><b style="font-size:14px">Mixer</b><span class="badge">VoxBox FX ready</span></div><div class="strips">${TRACKS.map(([n,c],k)=>`<div class="strip"><div class="nm" style="color:${c}">${n.toUpperCase()}</div><div class="row">${knob([.5,.4,.62,.55][k],'PAN')}${knob([.3,.6,.45,.7][k],'FX')}</div>${knob([.65,.5,.55,.72][k],'EQ')}<div class="mixrow">${fader([.72,.64,.58,.8][k])}<div class="meter" style="height:120px;width:6px"><i data-lm style="height:20%"></i></div></div><div class="db">${['-2.1','-4.0','-5.3','-1.2'][k]} dB</div></div>`).join('')}<div class="strip" style="border-color:#D4AF37;box-shadow:0 0 18px rgba(212,175,55,.15)"><div class="nm gt">MASTER</div><div class="row">${knob(.5,'WIDTH')}${knob(.4,'GLUE')}</div>${knob(.6,'DRIVE')}<div class="mixrow">${fader(.78)}<div class="meter" style="height:120px;width:6px"><i data-lm style="height:20%"></i></div></div><div class="db">-0.8 dB</div></div></div></div>
  <p class="proto">STUDIO VISUAL PROTOTYPE · PLAYBACK IS ANIMATED ONLY — AUDIO ENGINE COMES IN PHASE 2</p>
</div>`;

const masterPanel=()=>`<div class="pan" role="dialog" aria-label="Melitia Master">
  <div class="grab"></div>
  <div class="row" style="justify-content:space-between;margin-bottom:14px"><div class="row">${'<span class="mmbtn" style="padding:8px">'+ic('crown')+'</span>'}<div><div class="wm gt" style="font-size:18px">MELITIA MASTER</div><div class="mut" style="font-size:12px">Mastering module · inside Militia Studio</div></div></div><button class="ibtn" data-close>${ic('x')}</button></div>
  <div class="presets" style="margin-bottom:14px">${['Streaming Gold','Club Loud','Warm Vinyl','Vocal Forward','Healing Soft','Trap Punch'].map((p,k)=>`<button class="chip ${k?'':'on'}" data-preset>${p}</button>`).join('')}</div>
  <div class="mm-grid">
    <div class="card eq"><svg viewBox="0 0 400 150" preserveAspectRatio="none"><defs><linearGradient id="eqf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F4C430" stop-opacity=".45"/><stop offset="1" stop-color="#D4AF37" stop-opacity="0"/></linearGradient></defs>${[30,60,90,120].map(y=>`<line x1="0" x2="400" y1="${y}" y2="${y}" stroke="#222"/>`).join('')}${[50,100,150,200,250,300,350].map(x=>`<line y1="0" y2="150" x1="${x}" x2="${x}" stroke="#1d1d1d"/>`).join('')}<path id="spec" d="" fill="#D4AF3722"/><path d="M0 80 C 40 62, 70 60, 110 72 S 190 84, 240 76 S 330 52, 400 58 L400 150 L0 150Z" fill="url(#eqf)"/><path d="M0 80 C 40 62, 70 60, 110 72 S 190 84, 240 76 S 330 52, 400 58" fill="none" stroke="url(#gold)" stroke-width="2.5" style="filter:drop-shadow(0 0 5px #F4C430)"/>${[[48,64],[150,79],[260,72],[352,55]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="7" fill="#0A0A0A" stroke="#F4C430" stroke-width="2"/>`).join('')}<text x="6" y="144" fill="#777" font-size="10">20Hz</text><text x="360" y="144" fill="#777" font-size="10">20kHz</text></svg></div>
    <div class="card" style="padding:14px;display:flex;gap:14px;align-items:flex-end;justify-content:center">
      ${['IN L','IN R','GR','OUT L','OUT R'].map(l=>`<div style="text-align:center"><div class="meter" style="height:150px;width:12px;margin:0 auto"><i data-mm style="height:30%"></i></div><div class="mut" style="font-size:9px;margin-top:6px;letter-spacing:.1em">${l}</div></div>`).join('')}
    </div>
  </div>
  <div class="card lufs" style="margin-top:14px"><div><b class="gt" id="lufs">-9.2</b><span>LUFS-I</span></div><div><b class="gt">-1.0</b><span>TRUE PEAK</span></div><div><b class="gt">7.4</b><span>LRA</span></div><div><b class="gt">98%</b><span>STEREO</span></div></div>
  <div class="card knobrow" style="margin-top:14px">${[[.55,'TONE'],[.7,'LIMITER'],[.45,'CEILING'],[.6,'WIDTH'],[.35,'WARMTH']].map(([v,l])=>knob(v,l)).join('')}</div>
  <div class="row" style="margin-top:16px;gap:10px"><button class="btn gold" style="flex:1" data-toast="Mastering preview is visual-only in Phase 1">${ic('crown').replace('<svg','<svg style="width:18px;height:18px;stroke:#0A0A0A;fill:none;stroke-width:2.2"')} Master My Track</button><button class="btn ghost" data-toast="A/B compare coming in Phase 2">A / B</button></div>
  <div class="notice" style="margin-top:12px">✦ Concept UI. Melitia Master’s real engine already lives in the melitia-master app and plugs in here in a later phase.</div>
</div>`;

S.ai=(sub)=>{const beat=sub==='beat'||location.hash.startsWith('#ai/beat');return `
<div class="wrap screen" style="max-width:820px">
  <div class="hdr"><div class="row"><a href="#create" class="ibtn">${ic('back')}</a><h1 class="wm gt" style="font-size:20px">${beat?'AI BEAT GENERATOR':'AI SONG'}</h1></div><span class="badge">Concept</span></div>
  <div class="chips" style="margin-bottom:14px"><a href="#ai/song" class="chip ${beat?'':'on'}">✦ Full Song</a><a href="#ai/beat" class="chip ${beat?'on':''}">▦ Beat Only</a><span class="chip" data-toast="Lyrics assistant in Phase 2">✎ Lyrics</span></div>
  <div class="card prompt"><textarea id="prompt" placeholder="Describe your song…">${beat?'Dark West Coast beat, 92 BPM, deep 808s, lowrider bounce, gold-chain bells, room for a hook':'A Chicana rap anthem about rising from the 818, gold on black, healing but hard, catchy hook in English & Spanish'}</textarea>
    <div class="row" style="justify-content:space-between;color:var(--mut);font-size:12px"><span>✦ Powered by AI — concept preview</span><span>0:30 – 3:00</span></div></div>
  <div class="sec"><h2>Genre</h2></div>
  <div class="chips" data-multi>${['West Coast Hip-Hop','Drill','Chicano Soul','Trap','R&B','Cumbia Trap','Boom Bap','Lo-Fi'].map((g,k)=>`<button class="chip ${k<2?'on':''}">${g}</button>`).join('')}</div>
  <div class="sec"><h2>Mood</h2></div>
  <div class="chips" data-multi>${['Empowering','Dark','Healing','Hype','Romantic','Gritty','Spiritual'].map((g,k)=>`<button class="chip ${k===0||k===2?'on':''}">${g}</button>`).join('')}</div>
  <div class="card" style="margin:18px 0;padding:16px;display:flex;align-items:center;gap:18px;flex-wrap:wrap;justify-content:center">
    <div class="dial">${composerDial()}</div>
    <div style="flex:1;min-width:200px;display:grid;gap:12px">${[['Energy',.75],['Vocal presence',beat?0:.8],['Bass weight',.85],['Creativity',.6]].map(([l,v])=>`<div><div class="row" style="justify-content:space-between;font-size:12px;margin-bottom:6px"><span>${l}</span><span class="gt" style="font-weight:700">${Math.round(v*100)}</span></div><div style="height:6px;border-radius:3px;background:#222"><div style="height:100%;width:${v*100}%;border-radius:3px;background:var(--g);box-shadow:var(--glow)"></div></div></div>`).join('')}</div>
  </div>
  <button class="btn gold gen" data-gen="${beat?'beat':'song'}">${ic('spark').replace('<svg','<svg style="width:22px;height:22px;stroke:#0A0A0A;fill:none;stroke-width:2"')} GENERATE</button>
  <div id="genout" style="margin-top:16px"></div>
  <div class="notice" style="margin-top:14px">✦ This is a concept preview. Generation is simulated — no AI model is connected yet. Real AI generation arrives when the API is wired in a later phase.</div>
</div>`};
function composerDial(){let t='';for(let i=0;i<48;i++){const a=i*7.5*Math.PI/180,r1=86,r2=i%4?80:74;t+=`<line x1="${95+r1*Math.cos(a)}" y1="${95+r1*Math.sin(a)}" x2="${95+r2*Math.cos(a)}" y2="${95+r2*Math.sin(a)}" stroke="${i<34?'#F4C430':'#333'}" stroke-width="2" stroke-linecap="round"/>`}
 return `<svg viewBox="0 0 190 190"><circle cx="95" cy="95" r="66" fill="#121212" stroke="#2a2a2a"/><circle cx="95" cy="95" r="58" fill="none" stroke="url(#gold)" stroke-width="3" stroke-dasharray="250 400" transform="rotate(-90 95 95)" style="filter:drop-shadow(0 0 6px #F4C430)"/>${t}<text x="95" y="88" text-anchor="middle" font-family="Unbounded" font-weight="900" font-size="22" fill="url(#gold)">AI</text><text x="95" y="108" text-anchor="middle" font-size="9" letter-spacing="2" fill="#9A968C">COMPOSER</text></svg>`}

S.messages=(sub)=>{const t=THREADS.find(x=>x.id===sub);return `
<div class="wrap screen">
  <div class="hdr"><h1 class="wm gt">IM</h1><button class="ibtn" data-toast="New message">${ic('plus')}</button></div>
  <div class="msgs">
    <div ${t?'class="hide-sm"':''}>
      <a href="https://melitiamarie.netlify.app/" target="_blank" rel="noopener" class="card imlink" style="margin-bottom:12px"><span class="mmbtn" style="padding:10px">${ic('link')}</span><div style="flex:1"><b class="gt wm" style="font-size:13px">I AM APP LINK</b><div class="mut" style="font-size:12px;margin-top:3px">Opens your I AM app · releases &amp; NFTs</div></div><span class="badge">Live</span></a>
      <label class="search" style="margin-bottom:8px">${ic('search')}<input placeholder="Search messages"></label>
      ${THREADS.map(x=>`<a href="#chat/${x.id}" class="thread ${t&&t.id===x.id?'on':''}">${avatar(x.i,x.s)}<div class="i"><b>${x.n}<small>${x.tm}</small></b><p>${x.m}</p></div>${x.u?`<span class="unread">${x.u}</span>`:''}</a>`).join('')}
    </div>
    ${t?convo(t):`<div class="card convo hide-sm" style="display:grid;place-items:center;text-align:center;padding:30px"><div><div class="mmbtn" style="width:64px;height:64px;justify-content:center;border-radius:20px;margin:0 auto 14px">${ic('msg')}</div><b class="wm gt">YOUR IM INBOX</b><p class="mut" style="font-size:13px">Pick a conversation to share tracks, stems &amp; collab invites.</p></div></div>`}
  </div>
</div>`};
function convo(t){return `<div class="card convo">
  <div class="head"><a href="#messages" class="ibtn" style="width:34px;height:34px">${ic('back')}</a>${avatar(t.i,t.s,'width:42px;height:42px;border-radius:50%')}<div style="flex:1"><b>${t.n}</b><div style="font-size:11px;color:#7fd67f">● online</div></div><button class="ibtn" data-toast="Collab session invite sent (demo)">${ic('collab')}</button></div>
  <div class="bubbles">
    <div class="bub">yo Melitia that new hook is crazy 🔥🔥</div>
    <div class="bub">can you send the stems? wanna lay a verse tonight</div>
    <div class="bub me">Bet 🙌 just mastered it in Melitia Master — sending now</div>
    <div class="bub me trk"><div>${cover(7)}</div><div><b style="font-size:13px">Grand Ronde Gold</b><div style="font-size:11px;opacity:.75">Stems · 4 tracks · 92 BPM</div></div></div>
    <div class="bub">🙏 pulling it into Militia Studio rn</div>
    <div class="bub">collab invite incoming — 818 cypher vol. 2 👑</div>
  </div>
  <form class="compose" onsubmit="return false"><button type="button" class="ibtn" data-toast="Attach a track">${ic('music')}</button><input placeholder="Message…" id="msgin"><button class="mmbtn" style="padding:11px" data-send>${ic('send')}</button></form>
</div>`}
S.chat=S.messages;

S.profile=()=>`
<div class="wrap screen" style="max-width:980px">
  <div class="pcover">${art(55,2)}<div style="position:absolute;top:14px;right:14px" class="row"><button class="ibtn" style="background:rgba(0,0,0,.4)" data-share="Melitia Marie">${ic('share')}</button><button class="ibtn" style="background:rgba(0,0,0,.4)" data-toast="Settings">${ic('more')}</button></div><div class="wm gt" style="position:absolute;left:18px;top:16px;font-size:30px;opacity:.9">I AM</div></div>
  <div class="phead"><div class="pav">${avatar('MM',0,'background:#111;color:#F4C430')}</div>
    <h1 class="gt">Melitia Marie <svg class="verified" viewBox="0 0 24 24"><path fill="url(#gold)" d="M12 2l2.4 2.2 3.2-.4.9 3.1 2.8 1.6-1 3.1 1 3.1-2.8 1.6-.9 3.1-3.2-.4L12 22l-2.4-2.2-3.2.4-.9-3.1-2.8-1.6 1-3.1-1-3.1 2.8-1.6.9-3.1 3.2.4z"/><path d="M8 12l3 3 5-6" stroke="#0A0A0A" stroke-width="2.2" fill="none"/></svg></h1>
    <div class="mut" style="font-size:13px">${ME.handle} · Rapper · Singer · Producer</div>
    <p style="font-size:14px;max-width:520px;color:#ddd;margin:10px 0 0">Chicana &amp; Native (Grand Ronde) from the 818. OVERLORDZ. Music is how I heal. 👑 Melitia Marie Productions / I AM</p>
    <div class="stats">${[['48.2K','FOLLOWERS'],['1,204','FOLLOWING'],['36','TRACKS'],['2.1M','PLAYS']].map(([b,s])=>`<div class="stat card"><b class="gt">${b}</b><span>${s}</span></div>`).join('')}</div>
    <div class="row"><button class="btn gold" data-toast="Edit profile — Phase 2">Edit Profile</button><a href="#studio" class="btn ghost">${ic('studio').replace('<svg','<svg style="width:18px;height:18px;stroke:#F4C430;fill:none;stroke-width:2"')} Open Studio</a></div>
  </div>
  <div class="tabsline"><button class="on">Releases</button><button data-toast="Beats tab — Phase 2">Beats</button><button data-toast="Collabs tab — Phase 2">Collabs</button><button data-toast="NFTs via I AM app — Phase 2">NFTs</button></div>
  <div class="grid" style="grid-template-columns:repeat(3,1fr)">${RELEASES.map(([t,s,st])=>`<button class="tile" style="text-align:left" data-toast="Playing “${t}” (preview)">${cover(s,t.toUpperCase(),st)}</button>`).join('')}</div>
  <p class="proto">MILITIA STUDIO · BY MELITIA MARIE PRODUCTIONS / I AM</p>
</div>`;

/* ---------- router ---------- */
let anim=null;
function route(){
  stopTransport(); stopFeed();
  const [r,sub]=(location.hash.slice(1)||'home').split('/');
  const fn=S[r]||S.home;
  view.innerHTML=fn(sub);
  view.scrollTop=0; renderNav();
  if(r==='studio'){ initStudio(); if(sub==='master') openMaster(); }
  if(r==='ai' && location.hash.endsWith('/demo')){ const g=$('[data-gen]'); if(g) setTimeout(()=>generate(g),300); }
  bindKnobs(view);
}
window.addEventListener('hashchange',route);

/* ---------- interactions ---------- */
document.addEventListener('click',e=>{
  const t=e.target.closest('[data-toast],[data-like],[data-share],[data-play],[data-master],[data-close],[data-tplay],[data-stop],[data-rec],[data-tg],[data-preset],[data-gen],[data-send],.chips[data-multi] .chip,.sheet');
  if(!t) return;
  if(t.classList.contains('sheet')){ if(e.target===t) closeMaster(); return; }
  if(t.dataset.toast!==undefined) toast(t.dataset.toast);
  if(t.hasAttribute('data-like')){t.classList.toggle('on'); if(t.classList.contains('on')) toast('Liked ♥');}
  if(t.dataset.share){ if(navigator.share) navigator.share({title:t.dataset.share,text:t.dataset.share+' — on Militia Studio',url:location.href}).catch(()=>{}); else toast('Share link copied'); }
  if(t.dataset.play!==undefined) toggleFeed(+t.dataset.play);
  if(t.hasAttribute('data-master')) openMaster();
  if(t.hasAttribute('data-close')) closeMaster();
  if(t.hasAttribute('data-tplay')) togglePlay();
  if(t.hasAttribute('data-stop')) { stopTransport(true); }
  if(t.hasAttribute('data-rec')) { t.classList.toggle('on'); toast(t.classList.contains('on')?'Record armed (visual demo)':'Record off'); }
  if(t.hasAttribute('data-tg')) t.classList.toggle('on');
  if(t.hasAttribute('data-preset')) { $$('[data-preset]').forEach(x=>x.classList.remove('on')); t.classList.add('on'); const l=$('#lufs'); if(l) l.textContent=(-14+Math.random()*6).toFixed(1); }
  if(t.closest('.chips[data-multi]')) t.classList.toggle('on');
  if(t.dataset.gen) generate(t);
  if(t.hasAttribute('data-send')) { const i=$('#msgin'); if(i&&i.value.trim()){ const b=document.createElement('div'); b.className='bub me'; b.textContent=i.value; $('.bubbles').appendChild(b); i.value=''; b.scrollIntoView({behavior:'smooth'}); } }
});

/* feed fake playback */
let feedT=null,feedIdx=-1;
function toggleFeed(k){
  const post=$(`[data-post="${k}"]`); const was=post.classList.contains('playing'); stopFeed();
  if(was) return; feedIdx=k; post.classList.add('playing'); $('.play',post).innerHTML=pauseIco;
  const bars=$$('.wave b',post); let i=0;
  feedT=setInterval(()=>{ bars.forEach((b,j)=>b.classList.toggle('p',j<=i)); i=(i+1)%bars.length; },140);
  toast('Preview playing (visual only)');
}
function stopFeed(){ clearInterval(feedT); feedT=null; $$('.post.playing').forEach(p=>{p.classList.remove('playing'); $('.play',p).innerHTML=playIco; $$('.wave b',p).forEach(b=>b.classList.remove('p'));}); }

/* studio transport */
let playing=false,t0=0,elapsed=0,raf=0;
function initStudio(){ elapsed=0; placeHead(0); }
function placeHead(frac){ const tr=$('#tracks'), ph=$('#ph'); if(!tr||!ph) return; const lt=$('.lt',tr); const left=lt.offsetLeft, w=lt.offsetWidth; ph.style.left=(left+frac*w)+'px'; }
function togglePlay(){ playing?pause():play(); }
function play(){ playing=true; $('[data-tplay]').classList.add('on'); $('[data-tplay]').innerHTML=pauseIco; t0=performance.now()-elapsed; loop(); }
function pause(){ playing=false; cancelAnimationFrame(raf); const b=$('[data-tplay]'); if(b){b.classList.remove('on'); b.innerHTML=playIco;} }
function stopTransport(reset){ pause(); if(reset){ elapsed=0; placeHead(0); const c=$('#clock'); if(c) c.textContent='00:00.0'; const br=$('#bar'); if(br) br.textContent='1.1'; $$('.meter i').forEach(m=>m.style.height='10%'); } }
const LEN=20900; // 8 bars @ 92bpm
function loop(){
  raf=requestAnimationFrame(loop);
  elapsed=(performance.now()-t0)%LEN; const f=elapsed/LEN; placeHead(f);
  const s=elapsed/1000; const c=$('#clock'); if(c) c.textContent=`${String(Math.floor(s/60)).padStart(2,'0')}:${(s%60).toFixed(1).padStart(4,'0')}`;
  const beats=elapsed/(60000/92); const br=$('#bar'); if(br) br.textContent=`${Math.floor(beats/4)+1}.${Math.floor(beats%4)+1}`;
  const pulse=Math.pow(1-((beats%1)),2);
  $$('.meter i').forEach((m,i)=>{ m.style.height=(38+pulse*42+Math.random()*16-(i%3)*4)+'%'; });
  // animate waveforms under playhead
  $$('.clip').forEach(cl=>{ const lt=cl.parentElement, x=f*lt.offsetWidth, cx=cl.offsetLeft, cw=cl.offsetWidth; cl.style.filter=(x>=cx&&x<=cx+cw)?'brightness(1.35) drop-shadow(0 0 8px currentColor)':''; });
}

/* master sheet */
let mmT=null;
function openMaster(){ const s=$('#sheet'); s.innerHTML=masterPanel(); s.hidden=false; bindKnobs(s);
  mmT=setInterval(()=>{ $$('[data-mm]').forEach((m,i)=>m.style.height=(i===2?15+Math.random()*20:55+Math.random()*35)+'%'); },110); }
function closeMaster(){ const s=$('#sheet'); s.hidden=true; s.innerHTML=''; clearInterval(mmT); if(location.hash==='#studio/master') history.replaceState(null,'','#studio'); }

/* draggable knobs & faders */
function bindKnobs(root){
  $$('.knob',root).forEach(k=>drag(k,(v)=>{ const len=v*.75*2*Math.PI*18; $('.kr',k).setAttribute('stroke-dasharray',`${len} 999`); const a=(-135+v*270-90)*Math.PI/180; const l=$('.kp',k); l.setAttribute('x2',22+14*Math.cos(a)); l.setAttribute('y2',22+14*Math.sin(a)); }, +k.dataset.knob));
  $$('.fader',root).forEach(f=>drag(f,(v)=>{ $('.tr i',f).style.height=v*100+'%'; $('.cap',f).style.bottom=v*100+'%'; const db=f.closest('.strip')?.querySelector('.db'); if(db) db.textContent=(v<=0.01?'-∞':((v-.85)*24).toFixed(1))+' dB'; }, +f.dataset.fader, true));
  $$('[data-vs]',root).forEach(f=>drag(f,(v)=>{ $('.fill',f).style.height=v*100+'%'; $('.cap',f).style.bottom=v*100+'%'; }, .78, true));
}
function drag(el,set,init,abs){
  let v=init,sy=0,sv=0;
  el.addEventListener('pointerdown',e=>{ el.setPointerCapture(e.pointerId); sy=e.clientY; sv=v; if(abs){ const r=el.getBoundingClientRect(); v=Math.min(1,Math.max(0,1-(e.clientY-r.top)/r.height)); set(v); sv=v; } e.preventDefault(); });
  el.addEventListener('pointermove',e=>{ if(!el.hasPointerCapture(e.pointerId)) return; const r=el.getBoundingClientRect(); v=abs?Math.min(1,Math.max(0,1-(e.clientY-r.top)/r.height)):Math.min(1,Math.max(0,sv+(sy-e.clientY)/150)); set(v); });
}

/* simulated AI generation */
function generate(btn){
  const out=$('#genout'); const beat=btn.dataset.gen==='beat';
  btn.disabled=true; btn.style.opacity=.7;
  const N=64; out.innerHTML=`<div class="card" style="padding:16px"><div class="row" style="justify-content:space-between;margin-bottom:6px"><b class="gt wm" style="font-size:13px" id="gstat">COMPOSING…</b><span class="mut" style="font-size:12px" id="gpct">0%</span></div><div class="genwave">${'<b></b>'.repeat(N)}</div></div>`;
  const bars=$$('.genwave b',out); const steps=beat?['ANALYZING VIBE…','BUILDING DRUMS…','LAYING 808s…','ADDING MELODY…','MIXING…']:['WRITING LYRICS…','COMPOSING…','BUILDING BEAT…','SINGING VOCALS…','MASTERING…'];
  let p=0; const r=rnd(Date.now()%999);
  const iv=setInterval(()=>{ p+=2+Math.random()*3; const n=Math.floor(p/100*N);
    bars.forEach((b,i)=>{ b.style.height=i<=n?(14+Math.abs(Math.sin(i*.4))*60+r()*24)+'%':(4+Math.random()*8)+'%'; });
    const g=$('#gpct'); if(g) g.textContent=Math.min(100,Math.round(p))+'%'; const st=$('#gstat'); if(st) st.textContent=steps[Math.min(steps.length-1,Math.floor(p/20))];
    if(p>=100){ clearInterval(iv); btn.disabled=false; btn.style.opacity=1;
      const title=beat?'Lowrider Gold (Beat)':'Rise From The 818';
      out.insertAdjacentHTML('beforeend',`<div class="card result" style="margin-top:12px">${cover(60+Math.floor(Math.random()*30),'',beat?3:4)}<div style="flex:1;min-width:0"><span class="badge">Concept result</span><div class="wm gt" style="font-size:16px;margin:8px 0 2px">${title}</div><div class="mut" style="font-size:12px">${beat?'92 BPM · F♯ minor · 2:48':'2:56 · Chicana Rap · EN/ES hook'}</div>${wave(40,7,'')}<div class="row" style="margin-top:8px;flex-wrap:wrap"><a href="#studio" class="btn gold" style="padding:9px 14px;font-size:13px">Open in Studio</a><button class="btn ghost" style="padding:9px 14px;font-size:13px" data-toast="Saved to My Beats (demo)">Save</button><button class="btn ghost" style="padding:9px 14px;font-size:13px" data-share="${title}">Share</button></div></div></div>`);
      $('.result',out).scrollIntoView({behavior:'smooth',block:'center'});
    }
  },120);
}

/* particles */
(function(){const p=$('#particles');if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;for(let i=0;i<22;i++){const d=document.createElement('i');d.style.left=Math.random()*100+'%';d.style.animationDuration=(14+Math.random()*18)+'s';d.style.animationDelay=(-Math.random()*30)+'s';d.style.transform=`scale(${.5+Math.random()})`;p.appendChild(d)}})();

window.addEventListener('resize',()=>{ if(!playing) placeHead(elapsed/LEN); });
route();
if('serviceWorker' in navigator && location.protocol==='https:') navigator.serviceWorker.register('sw.js').catch(()=>{});
})();
