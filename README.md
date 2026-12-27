# Bombrillion

An online versus game for 2 to 8 players. You are an evil monkey in a ball on a
tropical island. Drop coconut bombs, blast crates, grab upgrades, and be the last
monkey standing.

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

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Move | WASD or arrow keys | D-pad or left stick |
| Drop a bomb | Click or Enter | A or B |
| Throw a bomb | E or right-click | X |
| Hop to peek over the boxes | Space, standing still | Y |
| Leap over what's ahead | Space, while moving | Y |
| Look around, in first person | Mouse, or left and right arrows | Right stick |

In first person, click the game to look with the mouse and Esc to let it go. While the
mouse is captured, left-click drops a bomb and right-click throws one.

## Rules

- Coconut bombs go off after 2.5 seconds and set off any bomb they reach.
- Throw the bomb you're standing on, or the one in front of you. It flies three tiles,
  over walls and crates, and further if that spot is taken. Its fuse waits while it's
  in the air.
- A leap clears one or two tiles of anything: crates, bombs, pillars or the Gorilla. It
  needs a free tile to land on, or it's just a hop. Leaping over the Gorilla confuses it.
- A thrown bomb that hits someone bounces off and stuns them for a second.
- The Gorilla is let loose after 15 seconds. It heads for the loudest noise it can hear,
  smashes through crates, and catches anyone it touches. Rolling, hopping, bombs and
  blasts all make noise, and standing still makes none. It's slower than any player.
  A blast stuns it for 4 seconds, and a thrown bomb for 2.
- Players who are out become ghosts, who drift through walls. Every 10 seconds a ghost
  can screech (the button for dropping a bomb), which puts out the light of anyone
  within about two tiles for 4 seconds. The Gorilla hears it too.
- The host picks the view for the whole room: first person, or from above.
- A hop lasts under a second. You can't move during it, everyone can see you, and
  blasts still hit you.
- Crates can hide upgrades: extra bomb, longer range, more speed, or kick
  (walk into a bomb to slide it).
- After 2 minutes the volcano erupts, and boulders close in from the edges.
- If the last players go down together, the round is a draw.
- Anyone who joins mid-round plays from the next round.

## Where things are

- `public/shared.js`: board size, timings, and movement, used by server and browser
- `game.js`: the rules of a round
- `server.js`: web server, rooms, and match flow
- `public/client.js`: menus, input, movement prediction, and drawing
- `public/render3d.js`: the 3D view, a small WebGL renderer with models made in code
- `public/sprites.js`: art for the flat view, used when 3D is off or unavailable
- `public/sound.js`: music and sound effects, all made in code
- `test/`: rule tests, run with `npm test`
