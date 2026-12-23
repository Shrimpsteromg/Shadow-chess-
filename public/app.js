import { Chess } from "https://esm.sh/chess.js@1.0.0";

const $ = id => document.getElementById(id);

const socket = io();
const game = new Chess();

let token = sessionStorage.getItem("token");

let selected = null;
let mode = "";
let gameId = null;
let side = "w";
let botElo = 1000;
let lastPgn = "";
let busy = false;

// TEN BOTS

const bots = [
  ["GothamChess", 800],
  ["Anna Cramling", 950],
  ["Alex Botez", 1100],
  ["Andrea Botez", 1250],
  ["Eric Rosen", 1400],
  ["Hikaru", 1600],
  ["Daniel Naroditsky", 1800],
  ["Magnus Carlsen", 2000],
  ["Judit Polgar", 2200],
  ["Garry Kasparov", 2400]
];

// TEN COACHES
// Original advice inspired by famous players,
// not quotations from those players.

const coaches = [
  [
    "Magnus Carlsen",
    "Keep pressing. Small advantages matter.",
    "Study where your position became difficult.",
    "Look for a way to create an imbalance."
  ],
  [
    "Garry Kasparov",
    "Your initiative made the difference.",
    "Revisit the critical tactical moment.",
    "Seek more active piece play."
  ],
  [
    "Judit Polgar",
    "Your courage at the board paid off.",
    "Calculate forcing moves before committing.",
    "Keep looking for tactical opportunities."
  ],
  [
    "Bobby Fischer",
    "Precise moves win games.",
    "Work on the fundamentals.",
    "Improve your least active piece."
  ],
  [
    "Mikhail Tal",
    "Your creativity shone through.",
    "Check your sacrifices more carefully.",
    "Complicate the position only when justified."
  ],
  [
    "Anatoly Karpov",
    "Excellent positional control.",
    "Watch for quiet positional weaknesses.",
    "Restrict your opponent before attacking."
  ],
  [
    "Jose Capablanca",
    "Your endgame technique was strong.",
    "Practice simple endgames.",
    "Simplify only when it helps you."
  ],
  [
    "Viswanathan Anand",
    "Great speed and clarity.",
    "Take a moment at critical decisions.",
    "Calculate candidate moves carefully."
  ],
  [
    "Paul Morphy",
    "Your development was excellent.",
    "Bring all your pieces into play.",
    "Prioritize development and king safety."
  ],
  [
    "Wilhelm Steinitz",
    "You converted your advantage well.",
    "Build advantages before attacking.",
    "Evaluate pawn structure and king safety."
  ]
];

// POPULATE BOT SELECTION

bots.forEach(([name, elo]) => {

  const option = document.createElement("option");

  option.value = elo;
  option.textContent = `${name} (${elo})`;

  $("bot").append(option);

});

// POPULATE COACH SELECTION

coaches.forEach(([name], index) => {

  const option = document.createElement("option");

  option.value = index;
  option.textContent = name;

  $("coach").append(option);

});

// CALCULATOR

let calculatorInput = "";

const keys = [
  "7", "8", "9", "÷",
  "4", "5", "6", "×",
  "1", "2", "3", "−",
  "0", "00", ".", "+",
  "C", "⌫", "=", "0001"
];

keys.forEach(key => {

  const button = document.createElement("button");

  button.textContent = key;

  button.onclick = () => {

    if (key === "0001") {
      showPage("portal");
      return;
    }

    if (key === "C") {
      calculatorInput = "";
    }

    else if (key === "⌫") {
      calculatorInput = calculatorInput.slice(0, -1);
    }

    else if (key === "=") {

      try {

        const expression = calculatorInput
          .replaceAll("×", "*")
          .replaceAll("÷", "/")
          .replaceAll("−", "-");

        if (!/^[0-9+*/.()\s-]+$/.test(expression)) {
          throw new Error("Invalid expression");
        }

        const result = Function(
          '"use strict"; return (' + expression + ')'
        )();

        calculatorInput = Number.isFinite(result)
          ? String(result)
          : "Error";

      } catch {
        calculatorInput = "Error";
      }

    }

    else {
      calculatorInput += key;
    }

    $("display").value = calculatorInput;

  };

  $("keys").append(button);

});

// PAGE NAVIGATION

function showPage(page) {

  ["calculator", "portal", "site"].forEach(id => {
    $(id).hidden = id !== page;
  });

}

$("chess").onclick = () => {

  showPage("site");

  if (token) {
    restoreSession();
  }

};

$("checkers").onclick = () => {
  alert("Checkers gameplay is coming in a later batch.");
};

$("home").onclick = () => {
  showPage("portal");
};

// ACCOUNTS

async function authenticate(mode) {

  const response = await fetch("/api/auth", {

    method: "POST",

    headers: {
      "Content-Type": "application/json"
    },

    body: JSON.stringify({
      username: $("username").value,
      password: $("password").value,
      mode
    })

  });

  const data = await response.json();

  if (!response.ok) {
    $("authError").textContent = data.error;
    return;
  }

  token = data.token;

  sessionStorage.setItem("token", token);

  welcome(data.user);

}

$("login").onclick = () => authenticate("login");

$("register").onclick = () => authenticate("register");

function welcome(user) {

  $("auth").hidden = true;
  $("dashboard").hidden = false;

  $("profile").textContent =
    `${user.username} | ${user.elo} Elo | ` +
    `${user.wins}W ${user.losses}L ${user.draws}D`;

  socket.emit("join", token);

  drawBoard();

}

async function restoreSession() {

  const response = await fetch("/api/me", {

    headers: {
      Authorization: "Bearer " + token
    }

  });

  if (response.ok) {

    welcome(await response.json());

  } else {

    token = null;

    sessionStorage.removeItem("token");

  }

}

// CHESS PIECES

const pieces = {

  w: {
    k: "♔",
    q: "♕",
    r: "♖",
    b: "♗",
    n: "♘",
    p: "♙"
  },

  b: {
    k: "♚",
    q: "♛",
    r: "♜",
    b: "♝",
    n: "♞",
    p: "♟"
  }

};

// DRAW CHESSBOARD

function drawBoard() {

  const board = $("board");

  board.replaceChildren();

  const files = side === "w"
    ? "abcdefgh"
    : "hgfedcba";

  const ranks = side === "w"
    ? "87654321"
    : "12345678";

  for (const rank of ranks) {

    for (const file of files) {

      const square = file + rank;

      const piece = game.get(square);

      const element = document.createElement("div");

      const isLight =
        (file.charCodeAt(0) - 97 + Number(rank)) % 2;

      element.className =
        "square " +
        (isLight ? "light" : "dark") +
        (selected === square ? " selected" : "");

      element.textContent = piece
        ? pieces[piece.color][piece.type]
        : "";

      element.setAttribute(
        "aria-label",
        square
      );

      element.onclick = () => handleSquare(square);

      board.append(element);

    }

  }

  $("moves").textContent = game.history().join(" ");

}

// HANDLE CHESS MOVES

function handleSquare(square) {

  if (!mode || mode === "waiting" || busy || game.isGameOver()) {
    return;
  }

  if (mode === "online" && game.turn() !== side) {
    return;
  }

  if (mode === "bot" && game.turn() !== "w") {
    return;
  }

  const piece = game.get(square);

  if (!selected) {

    if (piece && piece.color === game.turn()) {

      selected = square;

      drawBoard();

    }

    return;
  }

  const from = selected;

  selected = null;

  if (from === square) {
    drawBoard();
    return;
  }

  // ONLINE MOVES

  if (mode === "online") {

    socket.emit("move", {
      id: gameId,
      from,
      to: square,
      promotion: "q"
    });

    drawBoard();

    return;
  }

  // BOT MOVES

  try {

    game.move({
      from,
      to: square,
      promotion: "q"
    });

    drawBoard();

    if (game.isGameOver()) {
      finishGame();
    } else {
      botMove();
    }

  } catch {

    if (piece && piece.color === game.turn()) {
      selected = square;
    }

    drawBoard();

  }

}

// START BOT GAME

function startBot(elo, name) {

  mode = "bot";

  side = "w";

  botElo = elo;

  game.reset();

  selected = null;

  lastPgn = "";

  $("analysis").textContent = "";

  $("status").textContent =
    `Playing ${name} (${elo})`;

  drawBoard();

}

$("playBot").onclick = () => {

  const index = $("bot").selectedIndex;

  const [name, elo] = bots[index];

  startBot(elo, name);

};

// PLACEHOLDER BOT AI

function botMove() {

  busy = true;

  setTimeout(() => {

    const legalMoves = game.moves({
      verbose: true
    });

    if (!legalMoves.length) {

      busy = false;

      finishGame();

      return;
    }

    const captures = legalMoves.filter(
      move => move.captured
    );

    let choice;

    if (
      captures.length &&
      Math.random() < Math.min(0.9, botElo / 2800)
    ) {

      choice = captures[
        Math.floor(Math.random() * captures.length)
      ];

    } else {

      choice = legalMoves[
        Math.floor(Math.random() * legalMoves.length)
      ];

    }

    game.move(choice);

    busy = false;

    drawBoard();

    if (game.isGameOver()) {
      finishGame();
    }

  }, 350);

}

// FINISH GAME

function finishGame(scoreOverride) {

  lastPgn = game.pgn();

  const score = scoreOverride ?? (
    game.isDraw()
      ? 0.5
      : game.isCheckmate()
        ? game.turn() === "w" ? 0 : 1
        : 0.5
  );

  const result =
    score === 1 ? "Win" :
    score === 0 ? "Loss" :
    "Draw";

  $("status").textContent =
    `Game over: ${result}. ` +
    (mode === "bot" ? "Bot games are currently unrated." : "");

  const coach = coaches[
    Number($("coach").value)
  ];

  const adviceIndex =
    score === 1 ? 1 :
    score === 0 ? 2 :
    3;

  $("advice").textContent =
    `${coach[0]}-inspired advice: ` +
    coach[adviceIndex];

  mode = "";

}

// RESIGN

$("resign").onclick = () => {

  if (mode === "online") {

    socket.emit("resign", gameId);

  } else if (mode === "bot") {

    finishGame(0);

  }

};

// ONLINE MATCHMAKING

$("online").onclick = () => {

  mode = "waiting";

  $("status").textContent =
    "Searching for an opponent...";

  socket.emit("queue");

};

socket.on("waiting", () => {

  $("status").textContent =
    "Waiting up to 10 seconds for an opponent...";

});

socket.on("fallback", ({ elo, name }) => {

  startBot(elo, name);

});

socket.on("match", data => {

  mode = "online";

  gameId = data.id;

  side = data.color;

  game.load(data.fen);

  $("status").textContent =
    `Online vs ${data.opponent} (${data.elo})`;

  drawBoard();

});

socket.on("position", ({ fen, pgn }) => {

  game.load(fen);

  lastPgn = pgn;

  drawBoard();

});

socket.on("result", async ({ score, elo, pgn }) => {

  lastPgn = pgn;

  finishGame(score);

  $("status").textContent +=
    ` New Elo: ${elo}`;

  const response = await fetch("/api/me", {

    headers: {
      Authorization: "Bearer " + token
    }

  });

  if (response.ok) {

    const user = await response.json();

    $("profile").textContent =
      `${user.username} | ${user.elo} Elo`;

  }

});

socket.on("errorMessage", message => {

  $("status").textContent = message;

});

// GAME REVIEW PLACEHOLDER

$("review").onclick = () => {

  if (!lastPgn) {

    $("analysis").textContent =
      "Finish a game first.";

    return;
  }

  $("analysis").textContent =
    "Stockfish review is not integrated yet. " +
    "Game PGN: " + lastPgn;

};

// RESTORE LOGIN

if (token) {
  restoreSession();
}
