# UNO in Sahra

The third game is now enabled in the room catalog and uses the existing Socket.IO game interface.

## Included rules
- 2–10 players, seven cards each, standard 108-card deck.
- Match by color, number, or symbol; Wild chooses a color.
- Skip, Reverse, Draw Two, Wild, and Wild Draw Four.
- No stacking: Draw Two / Draw Four penalties cannot be passed onward.
- Draw one card; if it is playable, the player may play that drawn card immediately.
- Wild Draw Four is rejected when the player holds a card matching the current color; the next player can challenge it.
- Players can declare UNO or catch another player who forgot, causing a two-card penalty.
- Game state and hands are authoritative on the server; each player receives only their own hand.

## Run
`npm install`
`npm start`

The project uses the existing HTTPS deployment for microphone access and Socket.IO for game state. The UNO UI is loaded from `public/games/uno.js`.
