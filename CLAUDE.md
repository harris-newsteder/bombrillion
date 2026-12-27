# Bombrillion

Online versus game in the style of the old Bomberman games, for a group of friends.
The name is a joke on "krillion". It was first called Rocket Guy, in a folder named
`rocket-guy`. See README.md for the rules, controls and file layout.

## Decisions

- Online rooms with codes, each player on their own computer. No same-screen play.
- Tropical theme: evil monkeys in balls, in the spirit of Super Monkey Ball, with
  original art and sound made in code. Don't copy that game's characters or logos.
- It began as a space game, so the code still says `rocket` for coconut bombs and
  `breach` for the volcano. Players should only see the tropical words.
- The 3D view is hand-written WebGL2, not a library. The flat view stays as the
  **3D off** option and the fallback, so anything new on the board needs drawing in both.
- First person is the default view, and is a room setting so that it's fair. Don't let
  anything on screen show living players what they couldn't see (names are hidden behind
  walls). Players who are out watch from above.
- Plain JavaScript, no build step. `ws` is the only dependency.
- Hosting: GitHub, auto-deploying `main` to DigitalOcean App Platform as a Web
  Service. Run command `npm start`; the port comes from `PORT`.

## Things to keep true

- The server runs the real game. The browser only predicts its own player, by
  replaying unconfirmed inputs through `advance()` in `public/shared.js`. Both sides must
  use that same code, or players will jitter.
- Rooms live in memory: run exactly one instance. A deploy ends live matches.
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

- A legend in the lobby explaining the upgrades. They already have one-word labels on
  the board.
- Touch controls. Phones can join a room but can't play.
