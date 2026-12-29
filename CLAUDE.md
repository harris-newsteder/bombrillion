# Bombrillion

Online versus game for a group of friends: monkeys on balls with lasers and coconut bazookas.
It began as a Bomberman-style game.
The name is a joke on "krillion". It was first called Rocket Guy, in a folder named
`rocket-guy`. See README.md for the rules, controls and file layout.

## Decisions

- Online rooms with codes, each player on their own computer. No same-screen play.
- Tropical theme: cute monkeys riding on top of balls, in the spirit of Super Monkey Ball, with
  original art and sound made in code. Don't copy that game's characters or logos.
- The 3D view is hand-written WebGL2, not a library. The flat view stays as the
  **3D off** option and the fallback, so anything new on the board needs drawing in both.
- The game is a simple arena shooter seen from above. There is no grid. First person, throwing, hopping,
  the Gorilla and ghosts were all built, weren't fun, and were removed on purpose (they
  are in git, up to commit 30913d6). Don't bring them back or add mechanics unasked.
- There are no crates, and the tiki walls are placed at random, because it took too long
  for players to meet.
- Monkeys roll with momentum and knock into each other. Speed is the
  only upgrade.
- Two weapons, dealt at random each round, as evenly as possible. The laser is like Halo's
  Spartan Laser: hold 1.25 s and it fires itself, 1 s cooldown, walls stop it. The bazooka's
  coconuts bounce off one wall and explode on the next impact, in a circle that walls don't
  block. Your own aiming line shows the bounce and the end.
- Each laser shot flashes the whole page. `showShot` limits how often, because fast flashing can
  cause seizures. Keep that limit.
- Distances are still measured in tiles (one tiki head), but nothing snaps to them.
- Plain JavaScript, no build step. `ws` is the only dependency.
- Hosting: GitHub, auto-deploying `main` to DigitalOcean App Platform as a Web
  Service. Run command `npm start`; the port comes from `PORT`.

## Things to keep true

- The server runs the real game. The browser only predicts its own player, by
  replaying unconfirmed inputs through `roll()` and `trigger()` in `public/shared.js`. Both sides must
  use that same code, or players will jitter.
- Others are drawn about 100 ms late, so the server judges a shot by where the shooter saw
  them (`whereWas` in `game.js`). Without that, good shots miss.
- Rooms live in memory: run exactly one instance. A deploy ends live matches.
- The server reads the browser's files once, at startup, so restart it after any change.
  Open pages notice the new version and reload themselves.
- Files are served from the `FILES` list in `server.js`. Add new public files there.
- Player names are untrusted. Show them with `textContent` or canvas text, never HTML.

## Checking changes

- `npm test` covers the rules in `game.js` and `public/shared.js`.
- There is no saved browser test. For client changes, play a match in two windows.
- In Windows PowerShell, use `npm.cmd` if script policy blocks `npm`.

## Not tested yet

Real gamepads, how the sounds come across, matches with more than two players, and
the live App Platform deploy.

## Ideas, not started

- Touch controls. Phones can join a room but can't play.
