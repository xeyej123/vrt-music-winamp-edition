const fs = require('fs');
const path = require('path');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const readline = require('readline');
const { spawn } = require('child_process');
const { app, dialog } = require('electron');
const axios = require('axios');
const { callMusic } = require('./ipc/music-handlers');
const userData = require('./user-data');

const clean = value => String(value ?? '').replace(/[\t\r\n]/g,' ').slice(0,4000);
const origin = () => [process.env.YAAMP_WINAMP,process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'],'Winamp'),
  process.env.ProgramFiles && path.join(process.env.ProgramFiles,'Winamp')].find(dir=>dir && fs.existsSync(path.join(dir,'Skins/Winamp Modern/skin.xml')));

async function copyTree(source,dest) {
  const stat=await fs.promises.stat(source);
  if(stat.isDirectory()) {
    await fs.promises.mkdir(dest,{recursive:true});
    for(const name of await fs.promises.readdir(source)) {
      if(path.basename(source).toLowerCase()==='plugins' && /^(pmp_|ml_(pmp|devices|online|nowplaying|wire)|gen_(tray|crasher))/i.test(name)) continue;
      await copyTree(path.join(source,name),path.join(dest,name));
    }
  } else await fs.promises.copyFile(source,dest);
}
async function runtime(source) {
  const home=path.join(app.getPath('userData'),'Winamp-5.666');
  const config=path.join(home,'Profile');
  if(!fs.existsSync(path.join(home,'.ready'))){
    await fs.promises.mkdir(config,{recursive:true});
    for(const name of await fs.promises.readdir(source)){
      if(['winamp.exe','Microsoft.VC90.CRT','Components','System','Plugins','Skins'].includes(name)||name.toLowerCase().endsWith('.dll'))
        await copyTree(path.join(source,name),path.join(home,name));
    }
    // Configure the private instance only. No existing Winamp profile or playlist is imported.
    await fs.promises.writeFile(path.join(home,'paths.ini'),'[Winamp]\r\ninidir=Profile\r\n');
    await fs.promises.writeFile(path.join(config,'winamp.ini'),'[Winamp]\r\nskin=Winamp Modern\r\nconfig_extlist=0\r\nshow_welcome=0\r\ninstallcheck=0\r\nfirstinst=0\r\nallowmul=1\r\ncheckversion=0\r\ncheckversion2=0\r\noutname=out_ds.dll\r\n[WinampReg]\r\nIsFirstInst=0\r\n');
    await fs.promises.writeFile(path.join(home,'.ready'),'1');
  }
  await fs.promises.copyFile(path.join(app.getAppPath(),'native/ml_yaamp.dll'),path.join(home,'Plugins/ml_yaamp.dll'));
  return home;
}

exports.available=()=>process.platform==='win32' && !!origin();
exports.launch=async function launch({login,classic}) {
  const home=await runtime(origin());
  // URLs from a previous local proxy are tied to that process. Keep local files.
  const profile=path.join(home,'Profile','Winamp.m3u8');
  try {
    const current=await fs.promises.readFile(profile,'utf8');
    const filtered=current.replace(/^(?:#EXTINF:[^\r\n]*\r?\n)?http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{40}\/[^\r\n]+(?:\r?\n|$)/gm,'');
    if(current!==filtered)await fs.promises.writeFile(profile,filtered);
  } catch(error) {
    if(error.code!=='ENOENT')throw error;
  }
  const nonce=crypto.randomBytes(20).toString('hex');
  const pipeName='\\\\.\\pipe\\yaamp-modern-'+nonce;
  let socket, child, generation=0, section=0, rows=[], sort=-1, reverse=false;
  let switching=false, collection=null, playRequest=0, wave=null, mediaNumber=0;
  const media=new Map();
  const line=(...parts)=>{if(socket&&!socket.destroyed)socket.write(parts.map(clean).join('\t')+'\n');};
  const services=['',null,'getLikedTracks','getUserPlaylists','getUserAlbums','getUserArtists','catalogSearch','getHistory'];
  const fields=t=>[t.title||t.name||'',Array.isArray(t.artists)?t.artists.map(a=>a.name).join(', '):t.artists||'',
    (t.albums||[]).map(a=>a.title).join(', '),Math.round((t.durationMs||0)/1000)];
  function display(){
    if(sort>=0)rows.sort((a,b)=>{const x=fields(a)[sort],y=fields(b)[sort];return (sort===3?x-y:String(x).localeCompare(y,'ru'))*(reverse?-1:1);});
    line('CLEAR',generation);
    rows.forEach((t,i)=>{const [title,artist,album,n]=fields(t);line('ROW',generation,i,title,artist,album,n?Math.floor(n/60)+':'+String(n%60).padStart(2,'0'):'');});
    line('MSG',generation,rows.length+' записей');
  }
  function enqueue(track, waveIndex) {
    const key = '/' + nonce + '/' + (++mediaNumber) + '.mp3';
    media.set(key, { track, waveIndex, wave: Number.isInteger(waveIndex) ? wave : null });
    const [title, artist, , length] = fields(track);
    line('QUEUE_ITEM', 0, 'http://127.0.0.1:' + server.address().port + key,
      [artist, title].filter(Boolean).join(' – '), length);
  }

  function replaceQueue(tracks, selected, newWave = null) {
    const start = tracks.slice(0, selected).filter(t => t?.id).length;
    const playable = tracks.filter(t => t?.id);
    if (!playable.length) return false;
    wave = newWave;
    media.clear();
    line('QUEUE_RESET', 0);
    playable.forEach((track, i) => enqueue(track, i));
    line('QUEUE_START', 0, start);
    return true;
  }

  async function replenish(current, position) {
    if (!current || wave !== current || !current.id || current.pending ||
        current.tracks.length - position > 4 || Date.now() < current.retryAt) return;
    current.pending = true;
    try {
      const queued = current.tracks.slice(position).map(t => String(t.id));
      const batch = await callMusic('nativeWaveNext', current.id, queued);
      if (wave !== current) return;
      const fresh = batch.filter(t => {
        if (!t?.id || current.ids.has(String(t.id))) return false;
        current.ids.add(String(t.id));
        return true;
      });
      if (!fresh.length) current.retryAt = Date.now() + 5000;
      for (const track of fresh) {
        const index = current.tracks.push(track) - 1;
        enqueue(track, index);
      }
    } catch {
      current.retryAt = Date.now() + 10000;
      line('MSG', generation, 'Не удалось продолжить Мою волну. Нажмите «Моя волна», чтобы перезапустить.');
    } finally {current.pending = false;}
  }

  const server=http.createServer(async(req,res)=>{
    const item=media.get(req.url);
    if(!item||!['GET','HEAD'].includes(req.method)){res.writeHead(404).end();return;}
    const {track, wave: sourceWave, waveIndex} = item;
    if (req.method === 'GET') void replenish(sourceWave, waveIndex);
    try{
      const url=await callMusic('getTrackByID',String(track.id));
      const audio=await axios({url,method:req.method,responseType:'stream',timeout:25000,headers:req.headers.range?{Range:req.headers.range}:{},
        validateStatus:status=>[200,206,416].includes(status)});
      const headers={};for(const k of ['content-length','content-type','content-range','accept-ranges'])if(audio.headers[k])headers[k]=audio.headers[k];
      res.writeHead(audio.status,headers);res.on('close',()=>audio.data.destroy());audio.data.on('error',()=>res.destroy());audio.data.pipe(res);
    }catch{if(!res.headersSent)res.writeHead(502);res.end();line('MSG',generation,'Не удалось загрузить аудио. Проверьте подписку и соединение.');}
  });
  const pipe=net.createServer(s=>{
    if(socket&&!socket.destroyed){s.destroy();return;}socket=s;
    s.on('error',()=>s.destroy());
    const reader=readline.createInterface({input:s});
    reader.on('line',async request=>{
      const [op,seq,...args]=request.split('\t');const n=Number(seq);
      try{
        if(op==='READY'){clearTimeout(startupTimeout);return;}
        if(op==='LOGIN'){
          if(await login())line('SIGNED_IN',0);
          return;
        }
        if(op==='CLASSIC'){switching=true;line('EXIT',0);return;}
        if(op==='VIEW'){
          generation=n;
          line("ACCOUNT", n, userData.yaAuthToken ? 1 : 0);
          const nextSection=Number(args[0]),term=(args[1]||'').trim();
          if(section!==nextSection || !term)collection=null;
          section=nextSection;rows=[];sort=-1;
          if(collection && term){rows=collection.filter(t=>fields(t).join(' ').toLowerCase().includes(term.toLowerCase()));display();return;}
          if(section===0){line('MSG',n,userData.yaAuthToken?'Выберите раздел слева.':'Войдите, чтобы открыть свои плейлисты, любимые треки и Мою волну.');return;}
          if(section!==7&&!userData.yaAuthToken){line('MSG',n,'Для этого раздела нужен вход в Яндекс Музыку');return;}
          if(section===6&&!term){line('MSG',n,'Введите запрос и нажмите «Найти»');return;}
          const response=await callMusic(services[section],term);
          if(n!==generation)return;
          const all=(response?.result||response||[]).map(t=>({...t,collection:({3:'playlist',4:'album',5:'artist'})[section]}));
          rows=all.filter(t=>section===6||!term||fields(t).join(' ').toLowerCase().includes(term.toLowerCase()));display();return;
        }
        if(n!==generation)return;
        if(op==='WAVE'){
          const request=++playRequest;
          const {radioSessionId, tracks}=await callMusic('nativeWave');
          if(request!==playRequest)return;
          const playable=tracks.filter(t=>t?.id);
          const nextWave={id:radioSessionId,tracks:playable,ids:new Set(playable.map(t=>String(t.id))),retryAt:0,pending:false};
          if(!replaceQueue(playable,0,nextWave)){line('MSG',generation,'Моя волна не вернула доступных треков');return;}
          line('MSG',generation,'Моя волна запущена');return;
        }
        if(op==='SORT'){reverse=sort===+args[0]&&!reverse;sort=+args[0];display();return;}
        const index=Number(op==='PLAY_FROM'?args[0]:args[1]);
        const track=rows[index];if(!track)return;
        if(op==='LIKE'&&!track.collection){await callMusic('libraryLike',{ids:[String(track.id)],like:args[0]==='1'});line('MSG',n,'Отметка сохранена');return;}
        if(op==='PLAY_FROM'||op==='CHOOSE'){
          if(track.collection){
            const result=await callMusic('collectionTracks',track);
            if(n===generation){collection=result.filter(Boolean);rows=collection.slice();display();}
            return;
          }
          if(op==='PLAY_FROM'||args[0]==='1'){++playRequest;replaceQueue(rows,index);}
          else if(track.id){enqueue(track);}
        }
      }catch{line('MSG',n,'Запрос не выполнен. Проверьте вход и соединение, затем повторите.');}
    });
  });
  const listen=(srv,...args)=>new Promise((resolve,reject)=>{srv.once('error',reject);srv.listen(...args,resolve);});
  await listen(server,0,'127.0.0.1');
  try{await listen(pipe,pipeName);}catch(e){server.close();throw e;}
  child=spawn(path.join(home,'winamp.exe'),['/NEW','/NOREG'],{cwd:home,env:{...process.env,YAAMP_LIBRARY_PIPE:pipeName},stdio:'ignore'});
  const startupTimeout=setTimeout(()=>{
    child.kill();
    dialog.showErrorBox('Winamp Modern','Winamp не загрузил модуль Яндекс Музыки.');
  }, 20000);
  const close=()=>{clearTimeout(startupTimeout);socket?.destroy();pipe.close();server.close();};
  child.once('error',err=>{close();dialog.showErrorBox('Winamp Modern',err.message);app.quit();});
  child.once('exit',()=>{close();if(switching)classic();else app.quit();});
  app.once('before-quit',()=>line('EXIT',0));
};
