// UNO classic rules: no stacking, draw one, wild +4 challenge, 7 cards.
const COLORS = ['red', 'yellow', 'green', 'blue'];
const fail = (error) => ({ ok: false, error });
const ok = () => ({ ok: true });
const shuffle = (a) => { a = a.slice(); for (let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; };
function makeDeck() {
  const d=[]; let n=0;
  for (const color of COLORS) {
    d.push({id:'c'+n++,color,value:'0'});
    for(let v=1;v<=9;v++) for(let k=0;k<2;k++) d.push({id:'c'+n++,color,value:String(v)});
    for(const value of ['skip','reverse','draw2']) for(let k=0;k<2;k++) d.push({id:'c'+n++,color,value});
  }
  for(let k=0;k<4;k++) d.push({id:'c'+n++,color:'wild',value:'wild'},{id:'c'+n++,color:'wild',value:'draw4'});
  return shuffle(d);
}
function create(ctx) {
  const room=ctx.room, ids=room.players.map(p=>p.id), names=Object.fromEntries(room.players.map(p=>[p.id,p.name]));
  let hands={}, drawPile=[], discard=[], turn=0, direction=1, currentColor=null, pending=null, winner=null, finished=false, unoWindow=null;
  function refill(){ if(drawPile.length) return; if(discard.length<=1) return; const top=discard.pop(); drawPile=shuffle(discard); discard=[top]; }
  function draw(pid,count=1){ for(let i=0;i<count;i++){refill(); if(!drawPile.length) break; hands[pid].push(drawPile.pop());} }
  function nextIndex(from=turn, steps=1){ let x=from; for(let i=0;i<steps;i++) x=(x+direction+ids.length)%ids.length; return x; }
  function advance(steps=1){turn=nextIndex(turn,steps);}
  function active(){return ids[turn];}
  function start(){
    const deck=makeDeck(); hands={}; ids.forEach(id=>hands[id]=[]);
    for(let n=0;n<7;n++) ids.forEach(id=>hands[id].push(deck.pop()));
    drawPile=deck; discard=[]; direction=1; turn=0; pending=null; winner=null; finished=false; unoWindow=null;
    let first=drawPile.pop(); while(first.value==='wild'||first.value==='draw4'){drawPile.unshift(first);first=drawPile.pop();}
    discard.push(first); currentColor=first.color;
    if(first.value==='skip') advance(1);
    else if(first.value==='reverse'){direction=-1; if(ids.length===2) turn=0;}
    else if(first.value==='draw2'){advance(1);draw(active(),2);advance(1);}
    ctx.push();
  }
  function finish(pid){winner=pid;finished=true;pending=null;unoWindow=null;ctx.push();}
  function playable(card){const top=discard[discard.length-1];return card.color==='wild'||card.color===currentColor||card.value===top.value;}
  function applyCard(pid, card, chosenColor){
    const i=hands[pid].findIndex(c=>c.id===card.id); if(i<0) return fail('هذه الورقة ليست عندك.');
    if(!playable(card)) return fail('لا يمكنك لعب هذه الورقة الآن.');
    if(card.color==='wild'&&!COLORS.includes(chosenColor)) return fail('اختر اللون بعد الورقة البرية.');
    const colorBefore=currentColor;
    hands[pid].splice(i,1); discard.push(card); currentColor=card.color==='wild'?chosenColor:card.color;
    unoWindow=hands[pid].length===1?pid:null;
    if(hands[pid].length===0){finish(pid);return ok();}
    if(card.value==='draw4'){
      const hadColor=hands[pid].some(c=>c.color===colorBefore);
      advance(); pending={type:'draw4',offender:pid,target:active(),hadColor};
    } else if(card.value==='draw2'){
      advance(); pending={type:'draw',target:active(),count:2};
    } else if(card.value==='skip') advance(2);
    else if(card.value==='reverse'){direction*=-1; if(ids.length===2) advance(2); else advance();}
    else advance();
    return ok();
  }
  function handle(pid,action,data={}){
    if(finished){if(action==='end'&&room.hostId===pid){ctx.end('رجعنا للغرفة.');return ok();} if(action==='restart'&&room.hostId===pid){start();return ok();} return fail('الجولة انتهت.');}
    if(!ids.includes(pid)) return fail('أنت لست ضمن هذه الجولة.');
    if(action==='sayUno'){
      if(unoWindow!==pid||hands[pid].length!==1) return fail('ما تحتاجش تقول أونو الآن.');
      unoWindow=null; ctx.push(); return ok();
    }
    if(action==='callUno'){
      if(!unoWindow||unoWindow===pid||hands[unoWindow].length!==1) return fail('ما كاين حتى لاعب نسى يقول أونو.');
      draw(unoWindow,2); unoWindow=null; ctx.push(); return ok();
    }
    if(pending&&pending.type==='drawn'){
      if(pid!==pending.target) return fail('استنى دورك.');
      if(action==='playDrawn'){const card=hands[pid].find(c=>c.id===pending.cardId);pending=null;const r=applyCard(pid,card,data.color);if(r.ok)ctx.push();return r;}
      if(action==='pass'){pending=null;advance();unoWindow=null;ctx.push();return ok();}
      return fail('تقدر تلعب الورقة المسحوبة أو تمرّر الدور.');
    }
    if(pending){
      if(pid!==pending.target) return fail('استنى، لازم اللاعب التالي يتعامل مع الورقة الخاصة.');
      if(pending.type==='draw4'&&action==='challenge'){
        if(pending.hadColor){draw(pending.offender,4);turn=ids.indexOf(pid);pending=null;ctx.push();return ok();}
        draw(pid,6);advance();pending=null;unoWindow=null;ctx.push();return ok();
      }
      if(action==='draw'){
        draw(pid,pending.count||4); advance(); pending=null; unoWindow=null; ctx.push(); return ok();
      }
      if(pending.type==='draw4'&&action==='accept'){draw(pid,4);advance();pending=null;unoWindow=null;ctx.push();return ok();}
      return fail(pending.type==='draw4'?'اسحب 4 أو تحدّى الورقة +4.':'اسحب ورقتين.');
    }
    if(pid!==active()) return fail('مش دورك.');
    if(action==='play'){
      const card=hands[pid].find(c=>c.id===data.cardId); if(!card)return fail('الورقة غير موجودة.');
      // A +4 is legal only when the player has no card matching the current color.
      if(card.value==='draw4'&&hands[pid].some(c=>c.color===currentColor)) return fail('لا يمكنك لعب +4 وعندك ورقة من نفس اللون.');
      const result=applyCard(pid,card,data.color); if(result.ok)ctx.push(); return result;
    }
    if(action==='draw'){
      const cardBefore=discard[discard.length-1]; draw(pid,1); const newCard=hands[pid][hands[pid].length-1];
      // Drawing ends the turn; the newly drawn card may be played immediately if legal.
      if(newCard&&playable(newCard)){pending={type:'drawn',target:pid,cardId:newCard.id};ctx.push();return ok();}
      advance();unoWindow=null;ctx.push();return ok();
    }
    return fail('أمر غير معروف.');
  }
  function view(pid){return {game:'uno',players:ids.map(id=>({id,name:names[id],count:hands[id].length,connected:!!room.players.find(p=>p.id===id)?.connected})),you:{id:pid,isHost:room.hostId===pid},hand:hands[pid]||[],top:discard[discard.length-1],currentColor,turn:active(),direction,pending:pending?{type:pending.type,target:pending.target,offender:pending.offender}:null,unoWindow,winner,finished,canChallenge:!!(pending&&pending.type==='draw4'&&pending.target===pid)};}
  function onPlayerRemoved(id){const i=ids.indexOf(id);if(i<0)return; if(ids.length<2){ctx.end('ما بقاوش لاعبين كفاية.');return;} ids.splice(i,1);delete hands[id]; if(i<turn)turn--; if(turn>=ids.length)turn=0; if(pending&&(pending.target===id||pending.offender===id))pending=null; if(unoWindow===id)unoWindow=null; if(!finished)ctx.push();}
  return {start,handle,view,onPlayerRemoved,onConnectionChange:()=>ctx.push(),destroy:()=>{}};
}
module.exports={create};
