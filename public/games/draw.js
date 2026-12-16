
// واجهة ارسم وخمّن. اللوحة تتزامن مع الخادم عبر game:action.
(() => {
  const S=window.Sahra,{el}=S;
  let state=null,root=null,canvas=null,ctx=null,drawing=false,points=[],color='#111827',width=5,clockTimer=null,clockNode=null,localTime=75;
  const palette=['#111827','#ffffff','#ef4444','#f97316','#eab308','#22c55e','#06b6d4','#3b82f6','#8b5cf6','#ec4899'];
  function send(action,data={}){S.send(action,data,r=>{if(!r.ok)S.toast(r.error);});}
  function drawStrokes(){
    if(!canvas||!state)return;
    const c=canvas.getContext('2d'),w=canvas.clientWidth,h=canvas.clientHeight,dpr=window.devicePixelRatio||1;
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
    c.setTransform(dpr,0,0,dpr,0,0);c.fillStyle='#fff';c.fillRect(0,0,w,h);
    for(const s of state.strokes||[]){
      if(!s.points.length)continue;c.strokeStyle=s.color;c.lineWidth=s.width;c.lineCap='round';c.lineJoin='round';
      c.beginPath();c.moveTo(s.points[0].x*w,s.points[0].y*h);
      if(s.points.length===1){c.lineTo(s.points[0].x*w+.1,s.points[0].y*h+.1);}else for(const p of s.points.slice(1))c.lineTo(p.x*w,p.y*h);
      c.stroke();
    }
  }
  function pos(e){const r=canvas.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))};}
  function pointerDown(e){if(state.drawerId!==state.you.id||state.finished)return;drawing=true;points=[pos(e)];canvas.setPointerCapture(e.pointerId);}
  function pointerMove(e){if(!drawing)return;points.push(pos(e));const c=canvas.getContext('2d'),r=canvas.getBoundingClientRect();drawStrokes();c.strokeStyle=color;c.lineWidth=width;c.lineCap='round';c.lineJoin='round';c.beginPath();points.forEach((p,i)=>{if(i===0)c.moveTo(p.x*r.width,p.y*r.height);else c.lineTo(p.x*r.width,p.y*r.height);});c.stroke();}
  function pointerUp(){if(!drawing)return;drawing=false;if(points.length)send('stroke',{points,color,width});points=[];}
  function render(s,container){state=s;root=container;localTime=s.timeLeft;build();if(clockTimer)clearInterval(clockTimer);clockTimer=setInterval(()=>{if(!state||state.finished)return;localTime=Math.max(0,localTime-1);if(clockNode)clockNode.textContent=`⏱ ${localTime}s`;},1000);}
  function build(){
    if(!state||!root)return;
    const drawer=state.drawerId===state.you.id,me=state.players.find(p=>p.id===state.you.id);
    const top=el('div',{class:'draw-top'},
      el('div',{},el('span',{class:'muted small',text:`الجولة ${state.round} من ${state.totalRounds}`}),el('h1',{text:'🎨 ارسم وخمّن'})),
      (clockNode=el('div',{class:'draw-clock',text:`⏱ ${state.timeLeft}s`})));
    const players=el('div',{class:'draw-players'},state.players.map(p=>el('div',{class:'draw-player'+(p.id===state.drawerId?' drawing-now':'' )+(p.id===state.you.id?' mine':'')},
      el('b',{text:p.name+(p.id===state.you.id?' (أنت)':'')}),
      el('span',{text:`⭐ ${p.score}`}),
      p.id===state.drawerId?el('small',{text:'يرسم الآن'}):p.guessed?el('small',{text:'خمّنها ✓'}):null)));
    const prompt=drawer?`ارسم: ${state.word}`:`خمن الكلمة (${state.wordLength} أحرف)`;
    const boardHead=el('div',{class:'draw-board-head'},el('strong',{text:prompt}),el('span',{class:'muted small',text:drawer?'الكلمة سرّية عن بقية اللاعبين':'اكتب تخمينك بالأسفل'}));
    canvas=document.createElement('canvas');canvas.className='draw-canvas';canvas.setAttribute('aria-label','لوحة الرسم');
    canvas.style.touchAction='none';
    canvas.addEventListener('pointerdown',pointerDown);canvas.addEventListener('pointermove',pointerMove);
    canvas.addEventListener('pointerup',pointerUp);canvas.addEventListener('pointercancel',pointerUp);
    const board=el('section',{class:'draw-board'},boardHead,canvas);
    const tools=el('div',{class:'draw-tools'});
    if(drawer&&!state.finished){
      const swatches=el('div',{class:'draw-palette'});
      palette.forEach(c=>swatches.append(el('button',{class:'draw-swatch'+(color===c?' selected':''),type:'button','aria-label':c,style:`background:${c}`,onclick:()=>{color=c;build();}})));
      const size=el('input',{type:'range',min:'2',max:'22',value:String(width),class:'draw-size','aria-label':'حجم القلم'});
      size.addEventListener('input',()=>width=Number(size.value));
      tools.append(swatches,size,el('button',{class:'btn',type:'button',text:'مسح اللوحة',onclick:()=>send('clear')}));
    }else if(!drawer&&!state.finished&&!me?.guessed){
      const input=el('input',{class:'draw-guess-input',maxlength:'60',placeholder:'اكتب تخمينك هنا…'});
      const submit=()=>{const v=input.value.trim();if(v){send('guess',{text:v});input.value='';}};
      input.addEventListener('keydown',e=>{if(e.key==='Enter')submit();});
      tools.append(input,el('button',{class:'btn primary',type:'button',text:'إرسال',onclick:submit}));
    }else if(me?.guessed)tools.append(el('p',{class:'draw-feedback',text:'أحسنت! خمنت الكلمة. انتظر بقية اللاعبين.'}));
    if(state.roundMessage)tools.append(el('p',{class:'draw-feedback',text:state.roundMessage}));
    if(state.finished)tools.append(el('div',{class:'draw-finished'},el('h2',{text:state.roundMessage}),state.you.isHost?el('button',{class:'btn primary',type:'button',text:'العودة للغرفة',onclick:()=>send('end')}):null));
    const footer=el('div',{class:'draw-footer'},`الرسام: ${state.players.find(p=>p.id===state.drawerId)?.name||'—'} • ${state.guessed}/${state.guessCount} خمّنوا`);
    root.replaceChildren(top,players,board,tools,footer);
    drawStrokes();
  }
  function cleanup(){if(clockTimer)clearInterval(clockTimer);clockTimer=null;state=null;root=null;canvas=null;ctx=null;clockNode=null;drawing=false;}
  S.games.draw={render,cleanup};
})();
