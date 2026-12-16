
const assert=require('assert');
const {create}=require('../games/draw');
const room={hostId:'player-1',players:[
{id:'player-1',name:'أمين',connected:true},
{id:'player-2',name:'سارة',connected:true},
{id:'player-3',name:'محمد',connected:true},
]};
let pushes=0,ended='';
const game=create({room,push:()=>pushes++,end:m=>ended=m});
game.start();
const views=room.players.map(p=>game.view(p.id));
const drawer=views.find(v=>v.word);
assert(drawer,'يجب أن يرى الرسام الكلمة');
assert(views.filter(v=>!v.word).every(v=>v.word===null),'يجب إخفاء الكلمة عن المخمنين');
assert.strictEqual(drawer.players.length,3);
const wrongDrawer=room.players.find(p=>p.id!==drawer.you.id).id;
assert.strictEqual(game.handle(wrongDrawer,'stroke',{points:[{x:.1,y:.2}]}).ok,false);
assert.strictEqual(game.handle(drawer.you.id,'stroke',{points:[{x:.1,y:.2},{x:.2,y:.3}],color:'#ef4444',width:5}).ok,true);
assert.strictEqual(game.view(wrongDrawer).strokes.length,1);
const guesser=room.players.find(p=>p.id!==drawer.you.id);
assert.strictEqual(game.handle(guesser.id,'guess',{text:drawer.word}).ok,true);
assert.strictEqual(game.view(guesser.id).players.find(p=>p.id===guesser.id).guessed,true);
game.destroy();
console.log('draw tests passed');
