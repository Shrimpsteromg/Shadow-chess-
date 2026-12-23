import express from "express";
import http from "http";
import { Server } from "socket.io";
import { Chess } from "chess.js";
import bcrypt from "bcryptjs";
import Database from "better-sqlite3";
import crypto from "crypto";

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const db = new Database("users.db");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT UNIQUE,
    hash TEXT,
    elo INTEGER DEFAULT 1200,
    wins INTEGER DEFAULT 0,
    losses INTEGER DEFAULT 0,
    draws INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER
  );
`);

app.use(express.json());
app.use(express.static("public"));

function getUser(token) {
  return db.prepare(`
    SELECT users.*
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE token = ?
  `).get(token);
}

function publicUser(user) {
  return {
    username: user.username,
    elo: user.elo,
    wins: user.wins,
    losses: user.losses,
    draws: user.draws
  };
}

// REGISTER AND LOGIN

app.post("/api/auth", (req, res) => {
  const { username, password, mode } = req.body;

  if (
    typeof username !== "string" ||
    !/^[a-zA-Z0-9_]{3,20}$/.test(username) ||
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > 128
  ) {
    return res.status(400).json({
      error: "Username must be 3-20 characters and password at least 8."
    });
  }

  let user = db.prepare(
    "SELECT * FROM users WHERE username = ?"
  ).get(username);

  if (mode === "register") {

    if (user) {
      return res.status(409).json({
        error: "Username already taken."
      });
    }

    const hash = bcrypt.hashSync(password, 12);

    db.prepare(`
      INSERT INTO users(username, hash)
      VALUES (?, ?)
    `).run(username, hash);

    user = db.prepare(
      "SELECT * FROM users WHERE username = ?"
    ).get(username);

  } else {

    if (!user || !bcrypt.compareSync(password, user.hash)) {
      return res.status(401).json({
        error: "Invalid username or password."
      });
    }

  }

  const token = crypto.randomBytes(32).toString("hex");

  db.prepare(`
    INSERT INTO sessions(token, user_id)
    VALUES (?, ?)
  `).run(token, user.id);

  res.json({
    token,
    user: publicUser(user)
  });
});

// ACCOUNT PROFILE

app.get("/api/me", (req, res) => {
  const token = req.headers.authorization?.replace("Bearer ", "");

  const user = getUser(token);

  if (!user) {
    return res.sendStatus(401);
  }

  res.json(publicUser(user));
});

// ONLINE MATCHMAKING

const queue = [];
const games = new Map();
const active = new Map();

// ELO CALCULATION

function updateRating(user, score, opponentElo) {

  const expected =
    1 / (1 + 10 ** ((opponentElo - user.elo) / 400));

  const newElo = Math.max(
    100,
    Math.round(user.elo + 24 * (score - expected))
  );

  const column =
    score === 1 ? "wins" :
    score === 0 ? "losses" :
    "draws";

  db.prepare(`
    UPDATE users
    SET elo = ?, ${column} = ${column} + 1
    WHERE id = ?
  `).run(newElo, user.id);

  return newElo;
}

// START ONLINE MATCH

function startMatch(player1, player2) {

  const id = crypto.randomUUID();

  const game = {
    id,
    chess: new Chess(),
    players: [player1, player2],
    done: false
  };

  games.set(id, game);

  game.players.forEach((player, index) => {

    active.set(player.user.id, id);

    player.socket.emit("match", {
      id,
      color: index === 0 ? "w" : "b",
      opponent: game.players[1 - index].user.username,
      elo: game.players[1 - index].user.elo,
      fen: game.chess.fen()
    });

  });
}

// COMPLETE ONLINE MATCH

function finishMatch(game, scores) {

  if (game.done) return;

  game.done = true;

  const updated = game.players.map((player, index) => {
    return updateRating(
      player.user,
      scores[index],
      game.players[1 - index].user.elo
    );
  });

  game.players.forEach((player, index) => {

    active.delete(player.user.id);

    player.socket.emit("result", {
      score: scores[index],
      elo: updated[index],
      pgn: game.chess.pgn()
    });

  });

  games.delete(game.id);
}

// SOCKET.IO

io.on("connection", socket => {

  let user = null;

  socket.on("join", token => {

    user = getUser(token);

    if (!user) {
      socket.emit("errorMessage", "Please log in.");
      return;
    }

    socket.emit("profile", publicUser(user));
  });

  socket.on("queue", () => {

    if (!user || active.has(user.id)) return;

    const existing = queue.findIndex(
      entry => entry.user.id === user.id
    );

    if (existing >= 0) {
      queue.splice(existing, 1);
    }

    const opponentIndex = queue.findIndex(entry =>
      Math.abs(entry.user.elo - user.elo) <= 200 &&
      entry.socket.connected
    );

    if (opponentIndex >= 0) {

      const opponent = queue.splice(opponentIndex, 1)[0];

      startMatch(opponent, { socket, user });

    } else {

      const entry = { socket, user };

      queue.push(entry);

      socket.emit("waiting");

      setTimeout(() => {

        const position = queue.indexOf(entry);

        if (position >= 0) {

          queue.splice(position, 1);

          socket.emit("fallback", {
            elo: user.elo,
            name: "Guest_" + Math.floor(
              Math.random() * 9000 + 1000
            )
          });

        }

      }, 10000);

    }

  });

  socket.on("move", ({ id, from, to, promotion }) => {

    const game = games.get(id);

    if (!game || game.done || !user) return;

    const playerIndex = game.players.findIndex(
      player => player.user.id === user.id
    );

    if (playerIndex < 0) return;

    const color = playerIndex === 0 ? "w" : "b";

    if (game.chess.turn() !== color) return;

    let move;

    try {
      move = game.chess.move({
        from,
        to,
        promotion: promotion || "q"
      });
    } catch {
      return;
    }

    if (!move) return;

    const position = {
      fen: game.chess.fen(),
      san: move.san,
      pgn: game.chess.pgn()
    };

    game.players.forEach(player => {
      player.socket.emit("position", position);
    });

    if (game.chess.isGameOver()) {

      let scores;

      if (game.chess.isDraw()) {
        scores = [0.5, 0.5];
      } else {
        scores = game.chess.turn() === "w"
          ? [0, 1]
          : [1, 0];
      }

      finishMatch(game, scores);
    }

  });

  socket.on("resign", id => {

    const game = games.get(id);

    if (!game || game.done || !user) return;

    const index = game.players.findIndex(
      player => player.user.id === user.id
    );

    if (index < 0) return;

    finishMatch(
      game,
      index === 0 ? [0, 1] : [1, 0]
    );

  });

  socket.on("disconnect", () => {

    for (let i = queue.length - 1; i >= 0; i--) {

      if (queue[i].socket === socket) {
        queue.splice(i, 1);
      }

    }

  });

});

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
  console.log(`Shadow Chess running on port ${PORT}`);
});
