// واجهة UNO. كل القرارات والتحقق من القواعد على الخادم.
(() => {
  const S=window.Sahra,{el}=S; let st=null,root=null;
  const colors={red:'أحمر',yellow:'أصفر',green:'أخضر',blue:'أزرق',wild:'بري'};
  const symbols={skip:'🚫',reverse:'🔄',draw2:'+2',wild:'🌈',draw4:'+4'};
  function send(action,data={}){S.send(action,data,r=>{if(!r.ok)S.toast(r.error);});}
  function colorPick(){
    return new Promise(resolve=>{
      const box=el('div',{class:'uno-color-pick'},el('strong',{text:'اختر اللون'}));
      ['red','yellow','green','blue'].forEach(c=>box.append(el('button',{class:'uno-color '+c,type:'button',text:colors[c],onclick:()=>{box.remove();resolve(c);}})));
      root.append(box);
    });
  }
  async function play(card,action='play'){
    let color; if(card.color==='wild') color=await colorPick();
    send(action,{cardId:card.id,color});
  }
  function cardNode(card,clickable=false,action='play'){
    const c=card.color==='wild'?'wild':card.color;
    return el('button',{class:'uno-card '+c+(clickable?' playable':'')+(card.color==='wild'?' wild-card':''),type:'button',disabled:clickable?null:'disabled',onclick:clickable?()=>play(card,action):null},
      el('span',{class:'uno-corner'},symbols[card.value]||card.value),
      el('span',{class:'uno-face'},symbols[card.value]||card.value),
      el('span',{class:'uno-corner bottom'},symbols[card.value]||card.value));
  }
  function render(state,container){st=state;root=container;draw();}
  function draw(){
    if(!st||!root)return; const mine=st.turn===st.you.id; const pending=st.pending&&st.pending.target===st.you.id;
    const current=st.currentColor;
    const head=el('div',{class:'uno-header'},el('div',{},el('div',{class:'muted small',text:'سهرة • لعبة الورق'}),el('h1',{text:'🃏 أونو'})),el('div',{class:'uno-color-indicator '+current},'اللون: '+colors[current]));
    const players=el('div',{class:'uno-players'},st.players.map(p=>el('div',{class:'uno-player'+(p.id===st.turn?' active':'')+(p.id===st.you.id?' self':'')},el('span',{class:'uno-avatar',text:p.id===st.you.id?'👤':'🎮'}),el('b',{text:p.name+(p.id===st.you.id?' (أنت)':'')}),el('span',{class:'uno-count',text:p.count+' ورقة'}),p.id===st.turn?el('small',{text:'دوره الآن'}):null)));
    const top=el('div',{class:'uno-table'},el('div',{class:'uno-pile'},el('div',{class:'uno-pile-label',text:'كومة السحب'}),el('div',{class:'uno-back'},'UNO'),el('small',{text:'اسحب'})),el('div',{class:'uno-pile'},el('div',{class:'uno-pile-label',text:'آخر ورقة'}),cardNode(st.top),el('small',{text:'اللون الحالي: '+colors[current]})));
    const actions=el('div',{class:'uno-actions'});
    if(st.finished){
      actions.append(el('div',{class:'uno-result'},el('h2',{text:'🏆 '+(st.winner===st.you.id?'ربحت اللعبة!':st.players.find(p=>p.id===st.winner)?.name+' فاز!')}),el('p',{text:'انتهت الجولة.'})));
      if(st.you.isHost) actions.append(el('button',{class:'btn primary',type:'button',text:'العبوا من جديد',onclick:()=>send('restart')}),el('button',{class:'btn ghost',type:'button',text:'العودة للغرفة',onclick:()=>send('end')}));
    } else if(st.pending?.type==='draw4'&&pending){
      actions.append(el('p',{class:'uno-notice',text:'اللاعب السابق لعب +4. اسحب 4 أو تحدّى إذا تشك أنه يملك لوناً مطابقاً.'}),el('button',{class:'btn',type:'button',text:'تحدّي +4',onclick:()=>send('challenge')}),el('button',{class:'btn primary',type:'button',text:'اقبل واسحب 4',onclick:()=>send('accept')}));
    } else if(st.pending?.type==='draw'&&pending){
      actions.append(el('p',{class:'uno-notice',text:'عليك سحب ورقتين وتفويت الدور.'}),el('button',{class:'btn primary',type:'button',text:'اسحب ورقتين',onclick:()=>send('draw')}));
    } else if(st.pending?.type==='drawn'&&pending){
      const drawn=st.hand.find(c=>c.id===st.pending.cardId);
      actions.append(el('p',{class:'uno-notice',text:'اسحبت ورقة قابلة للعب. تقدر تلعبها الآن أو تمرّر.'}),drawn?cardNode(drawn,true,'playDrawn'):null,el('button',{class:'btn',type:'button',text:'مرّر الدور',onclick:()=>send('pass')}));
    } else if(mine){
      actions.append(el('p',{class:'uno-notice',text:'دورك! العب ورقة مطابقة للون أو الرقم، أو اسحب ورقة.'}),el('button',{class:'btn primary',type:'button',text:'اسحب ورقة',onclick:()=>send('draw')}));
    } else actions.append(el('p',{class:'uno-notice',text:'انتظر دورك…'}));
    if(st.unoWindow===st.you.id&&!st.finished) actions.append(el('button',{class:'btn primary',type:'button',text:'📣 أونو!',onclick:()=>send('sayUno')}));
    else if(st.unoWindow&&st.unoWindow!==st.you.id&&!st.finished) actions.append(el('button',{class:'btn danger',type:'button',text:'📣 نسي يقول أونو! +2',onclick:()=>send('callUno')}));
    const hand=el('div',{class:'uno-hand-wrap'},el('div',{class:'uno-hand-title'},el('h2',{text:'أوراقك'}),el('span',{class:'muted small',text:st.hand.length+' ورقة'})),el('div',{class:'uno-hand'},st.hand.map(c=>cardNode(c,mine&&!st.pending))));
    const footer=el('div',{class:'uno-footer'},'القواعد الأصلية • لا يوجد تجميع لأوراق السحب • +4 قابل للتحدّي');
    root.replaceChildren(head,players,top,actions,hand,footer);
  }
  function cleanup(){st=null;root=null;}
  S.games.uno={render,cleanup};
})();
