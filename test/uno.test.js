const assert = require('assert');
const { create } = require('../games/uno');

const room = { hostId: 'p1', players: [
  { id: 'p1', name: 'A', connected: true },
  { id: 'p2', name: 'B', connected: true },
  { id: 'p3', name: 'C', connected: true },
] };
let pushes = 0;
const game = create({ room, push: () => pushes++, end: () => {} });
game.start();
const views = room.players.map(p => game.view(p.id));
assert(views.every(v => v.hand.length >= 7 && v.hand.length <= 11), 'each player receives seven cards (a starting action card may add draws)');
assert(views[0].top && ['red','yellow','green','blue'].includes(views[0].currentColor), 'starts with a colored card');
const allCards = views.flatMap(v => v.hand.map(c => c.id));
assert.strictEqual(new Set(allCards).size, allCards.length, 'hands contain no duplicate cards');
const active = views[0].turn;
const other = room.players.find(p => p.id !== active).id;
assert.strictEqual(game.handle(other, 'draw').ok, false, 'out-of-turn action is rejected');
assert.strictEqual(game.handle(active, 'draw').ok, true, 'active player can draw');
assert(pushes > 0, 'state is broadcast after actions');
console.log('UNO tests passed.');
