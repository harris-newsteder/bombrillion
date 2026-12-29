# Bombrillion

An online versus game for 2 to 8 players. You are a cute monkey riding on
top of a ball on a tropical island, armed each round with either a
charge-up laser or a coconut bazooka. Be the last monkey standing.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
node server.js
```

Open http://localhost:3000, create a room, and send friends the invite link.

## Play with friends

**On the same network:** the invite link works as is. If Windows asks whether
Node may use the network, allow it.

**Over the internet:** your computer needs a public address. A free Cloudflare
quick tunnel gives you one without an account:

```
winget install Cloudflare.cloudflared
cloudflared tunnel --url http://localhost:3000
```

It prints an `https://….trycloudflare.com` address. Open the game at that address
yourself, so the invite link uses it too. Anyone with the address can reach the
game while the tunnel runs. Press Ctrl+C to stop it.

For something always on, any host that runs Node and allows WebSockets will do.
The start command is `node server.js`, and the port comes from `PORT`. Run a
single instance, because rooms live in memory.

## Controls

| Action | Keyboard and mouse | Gamepad |
| --- | --- | --- |
| Roll | WASD or arrow keys | D-pad or left stick |
| Aim | Mouse | Right stick |
| Fire (hold to charge the laser) | Click, Space or Enter | A, B, RB or RT |

Without a mouse or right stick, you aim the way you are rolling.

## Rules

- The balls have weight: they take a moment to get going, and roll on when you let go.
  Push the other way to brake. They roll in any direction, and knock into walls and each other.
- Weapons are dealt at random each round, as evenly as possible. Either one knocks a
  monkey out in one hit.
- **Laser:** hold the trigger for 1.25 seconds and it fires by itself. Let go early and the
  charge is lost. After a shot it needs a second to cool down. It goes through monkeys, but
  walls stop it. Everyone can see and hear it charging.
- **Bazooka:** coconuts fly straight, bounce off the first wall they hit, and explode on
  the next. They also explode on hitting a monkey or another coconut. You can have two in
  the air at once. Blasts are round, go through walls, and destroy bananas.
- Your own coconut can hit you once it has bounced, except in the first moment after you
  shoot. Any blast can get you, including your own.
- The tiki heads stand somewhere new every round. Nothing can break them.
- Bananas keep appearing on the sand. Each makes you faster.
- After 2 minutes the volcano erupts, and lava closes in from the edges.
- If the last players go down together, the round is a draw.
- Anyone who joins mid-round plays from the next round.

## Where things are

- `public/shared.js`: sizes, timings, rolling, and both weapons, used by server and browser
- `game.js`: the rules of a round
- `server.js`: web server, rooms, and match flow
- `public/client.js`: menus, input, movement prediction, and drawing
- `public/render3d.js`: the 3D view, a small WebGL renderer with models made in code
- `public/sprites.js`: art for the flat view, used when 3D is off or unavailable
- `public/sound.js`: music and sound effects, all made in code
- `test/`: rule tests, run with `npm test`
