
// لعبة ارسم وخمّن: الخادم يتحقق من التخمينات ويخفي الكلمة عن غير الرسام.
const WORDS = [
  'تفاحة','سيارة','قطة','طائرة','بيت','شمس','قمر','هاتف','مدرسة','كرة قدم',
  'سمكة','أسد','فيل','دراجة','بيتزا','مفتاح','ساعة','كتاب','مظلة','نظارات',
  'حاسوب','كرسي','طاولة','قلم','شجرة','بحر','جبل','قارب','مصباح','كاميرا',
  'فراشة','سلحفاة','ثلج','قهوة','خبز','صاروخ','روبوت','تاج','حذاء','بالون',
  'نظافة','موز','بطيخ','ساعة رملية','ميكروفون','كرة سلة','نملة','ديناصور'
];
const COLORS = new Set(['#111827','#ffffff','#ef4444','#f97316','#eab308','#22c55e','#06b6d4','#3b82f6','#8b5cf6','#ec4899']);
const fail = error => ({ok:false,error});
const ok = () => ({ok:true});
const shuffle = a => { a=a.slice(); for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; };
function normalize(s){return String(s||'').toLowerCase().replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/[ًٌٍَُِّْـ]/g,'').replace(/[^\p{L}\p{N}]/gu,'').trim();}
function create(ctx){
  const players=ctx.room.players.map(p=>({id:p.id,name:p.name,score:0}));
  let round=0,drawerIndex=0,word='',strokes=[],guessed=[],started=false,finished=false,timeLeft=75,timer=null,roundMessage='',roundEndsAt=0;
  const ROUND_MS=75000;
  function stopTimer(){if(timer){clearInterval(timer);timer=null;}}
  function publicPlayers(){return players.map(p=>({id:p.id,name:p.name,score:p.score,guessed:guessed.includes(p.id)}));}
  function push(){ctx.push();}
  function startRound(){
    stopTimer();
    if(round>=players.length){finish();return;}
    const drawer=players[drawerIndex];
    word=WORDS[Math.floor(Math.random()*WORDS.length)];
    strokes=[];guessed=[];timeLeft=75;roundMessage='';
    roundEndsAt=Date.now()+ROUND_MS;
    started=true;
    timer=setInterval(()=>{
      timeLeft=Math.max(0,Math.ceil((roundEndsAt-Date.now())/1000));
      if(timeLeft<=0){roundMessage=`انتهى الوقت! الكلمة كانت: ${word}`;push();stopTimer();setTimeout(()=>nextRound(),2500);}
    },1000);
    if(timer.unref) timer.unref();
    push();
  }
  function nextRound(){if(finished)return; round++;drawerIndex=(drawerIndex+1)%players.length;startRound();}
  function finish(){
    stopTimer();finished=true;started=false;
    const top=Math.max(...players.map(p=>p.score));
    const winners=players.filter(p=>p.score===top).map(p=>p.name);
    roundMessage=top===0?'انتهت اللعبة!':'الفائز: '+winners.join(' و ');
    push();
  }
  function start(){startRound();}
  function handle(pid,action,data={}){
    if(finished)return action==='end'&&ctx.room.hostId===pid?(ctx.end('رجعنا للغرفة.'),ok()):fail('انتهت اللعبة.');
    if(!players.some(p=>p.id===pid))return fail('أنت لست ضمن اللعبة.');
    const drawer=players[drawerIndex];
    if(action==='stroke'){
      if(pid!==drawer.id)return fail('الرسم للرسام فقط.');
      if(!Array.isArray(data.points)||data.points.length<1||data.points.length>120)return fail('مسار الرسم غير صالح.');
      const points=data.points.map(p=>({x:Math.max(0,Math.min(1,Number(p.x)||0)),y:Math.max(0,Math.min(1,Number(p.y)||0))}));
      const color=COLORS.has(data.color)?data.color:'#111827';
      const width=Math.max(1,Math.min(28,Number(data.width)||4));
      strokes.push({points,color,width});
      if(strokes.length>500)strokes.shift();
      push();return ok();
    }
    if(action==='clear'){
      if(pid!==drawer.id)return fail('الرسام فقط يقدر يمسح.');
      strokes=[];push();return ok();
    }
    if(action==='guess'){
      if(pid===drawer.id)return fail('الرسام ما يقدرش يخمّن كلمته.');
      if(guessed.includes(pid))return fail('لقد خمنت الكلمة بالفعل.');
      const guess=String(data.text||'').slice(0,60);
      if(normalize(guess)===normalize(word)){
        guessed.push(pid);
        const p=players.find(x=>x.id===pid);
        const points=Math.max(2,Math.ceil(timeLeft/15)+1);
        p.score+=points;
        drawer.score+=2;
        roundMessage=`${p.name} خمّنها صح! +${points}`;
        if(guessed.length===players.length-1){roundMessage+=' • الكلمة: '+word;push();stopTimer();setTimeout(()=>nextRound(),2200);}
        else push();
        return ok();
      }
      return fail('مش هي الكلمة، جرّب مرة أخرى.');
    }
    if(action==='end'&&ctx.room.hostId===pid){ctx.end('رجعنا للغرفة.');return ok();}
    return fail('أمر غير معروف.');
  }
  function view(pid){
    const drawer=players[drawerIndex];
    return {game:'draw',players:publicPlayers(),you:{id:pid,isHost:ctx.room.hostId===pid},drawerId:drawer.id,word:pid===drawer.id?word:null,wordLength:word.length,strokes,guessed:guessed.length,guessCount:players.length-1,round:Math.min(round+1,players.length),totalRounds:players.length,timeLeft:Math.max(0,Math.ceil((roundEndsAt-Date.now())/1000)),roundMessage,finished};
  }
  function onPlayerRemoved(id){
    const i=players.findIndex(p=>p.id===id);if(i<0)return;
    players.splice(i,1);
    if(players.length<3){stopTimer();ctx.end('ما بقاوش لاعبين كفاية.');return;}
    if(i<drawerIndex)drawerIndex--;
    if(drawerIndex>=players.length)drawerIndex=0;
    guessed=guessed.filter(x=>x!==id);
    if(started&&players[drawerIndex]?.id===id){round=Math.min(round+1,players.length);drawerIndex%=players.length;startRound();}
    else push();
  }
  return {start,handle,view,onPlayerRemoved,onConnectionChange:push,destroy:stopTimer};
}
module.exports={create};
