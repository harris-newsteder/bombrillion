# Bombrillion

Online versus game in the style of the old Bomberman games, for a group of friends.
The name is a joke on "krillion". It was first called Rocket Guy, in a folder named
`rocket-guy`. See README.md for the rules, controls and file layout.

## Decisions

- Online rooms with codes, each player on their own computer. No same-screen play.
- Space theme: astronauts and rockets, with original art and sound made in code.
- Plain JavaScript, no build step. `ws` is the only dependency.
- Hosting: GitHub, auto-deploying `main` to DigitalOcean App Platform as a Web
  Service. Run command `npm start`; the port comes from `PORT`.

## Things to keep true

- The server runs the real game. The browser only predicts its own player, by
  replaying unconfirmed inputs through `move()` in `public/shared.js`. Both sides must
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

- A legend in the lobby explaining the upgrade icons (offered, not yet answered).
- Touch controls. Phones can join a room but can't play.
