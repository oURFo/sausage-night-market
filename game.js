"use strict";

const settings = { cash: 100, supply: 100, fee: 20, price: 30, queueLimit: 8, customerEntry: 650, rackLimit: 8, cookTime: 1500 };
const byId = (id) => document.getElementById(id);
const view = Object.fromEntries([
  "opening", "game", "ending", "start", "restart", "pay", "roll", "roll-label", "roll-power", "claim", "double",
  "supply", "cash", "stock", "sold", "queue", "message", "customers", "download",
  "bowl", "bowl-dice", "player-score", "vendor-score", "shop-status", "vendor-speech", "farewell", "vendor-portrait", "farewell-portrait",
  "rack-sausages", "vendor-grill", "grill-status",
  "score-card", "download-status", "start-tutorial", "tutorial", "tutorial-step", "dismiss-tutorial", "serving-stock", "sale-scene", "departing-customer",
].map((id) => [id, byId(id)]));

let state;
let customerTimer;
let lastTick;
let scoreImage;
let rollCharge;
const startingPower = .16;

const dialogue = {
  welcome: ["少年欸，來擲一把啦！贏了香腸給你。", "來喔，二十塊一把，骰碗在這裡。"],
  low: ["才 {點數} 點喔？換阿伯擲給你看！", "{點數} 點齁，這碗換我啦！"],
  middle: ["你有 {點數} 點，這把還有得比。來，換我擲！", "{點數} 點喔，我來試試手氣！"],
  high: ["哇，{點數} 點！這把難追，換阿伯拚看看。", "{點數} 點這麼大？好啦，換我擲！"],
  leopard: ["四粒攏仝款！豹子啦，這把算你贏。", "哎唷，豹子！阿伯這碗省下來了。"],
  win: ["你贏啦！香腸要先拿，還是再拚一把？", "這把你的！趁熱拿回去，還是要翻倍？"],
  tie: ["同點啦，這把照攤上的規矩算我贏。", "哎呀，點數剛好一樣！這把我守住了。"],
  loss: ["這把阿伯點數大啦，下把再拚！", "香腸先留我這裡，下把再來。"],
  lostDouble: ["翻倍沒過，這一串香腸先留在我這裡啦。", "差一點喔！剛才那串這把沒保住。"],
  cooking: ["架上有空位，我先翻幾根，香腸才會熟得均勻。", "火還旺著，我再補幾根上去。"],
  waiting: ["這串比較多，先拿架上的，剩下阿伯慢慢烤給你。", "稍等喔，還有幾根在烤，熟了我再叫你。"],
  served: ["都烤好了，來，趁熱拿！", "攏齊啦！袋子底下托一下，香腸還燙喔。"],
  soldOut: ["哇，讓你把一百根全贏走啦！阿伯今天可以收攤囉。", "連最後一根都被你贏走啦，今仔日真厲害！"],
  closed: ["今天先收攤啦，下次來再比一把！", "辛苦啦，改天來，阿伯再陪你擲。"],
};

const portraits = {
  smile: ["vendor-stall-cutout.webp", "阿伯笑著看向你"],
  surprised: ["vendor-surprised-cutout.webp", "阿伯睜大眼睛，張著嘴"],
  focused: ["vendor-focused-cutout.webp", "阿伯皺著眉專注看著面前"],
  confident: ["vendor-confident-cutout.webp", "阿伯挑起眉毛，露出得意的笑容"],
};

const expressions = {
  low: "confident", middle: "focused", high: "surprised",
  leopard: "surprised", tie: "confident", loss: "confident", lostDouble: "confident",
  cooking: "focused", waiting: "focused", soldOut: "surprised",
};

function showVendor(expression, portrait = view["vendor-portrait"]) {
  const [file, description] = portraits[expression];
  const source = "./" + file;
  if (portrait.getAttribute("src") !== source) portrait.setAttribute("src", source);
  portrait.alt = description;
}

function say(event, score, portrait) {
  const lines = dialogue[event];
  const choices = lines.filter((line) => line !== state.lastLine);
  const line = choices[Math.floor(Math.random() * choices.length)];
  state.lastLine = line;
  const spoken = line.replace("{點數}", score);
  showVendor(expressions[event] || "smile", portrait);
  view["vendor-speech"].textContent = spoken;
  return spoken;
}

function newGame(tutorial = false) {
  clearInterval(customerTimer);
  state = {
    cash: settings.cash, supply: settings.supply, stock: 0, sold: 0, queue: 0,
    phase: "ready", reward: 0, cooked: settings.rackLimit, cookProgress: 0,
    tutorial, demoUsed: false, delivery: 0,
    announcedCooking: false, arrivals: 0, arrival: customerDelay(), sale: 0, salePhase: "idle",
    message: "阿伯：來啦！一局二十塊，贏了請你吃香腸。",
  };
  view.customers.replaceChildren();
  view.opening.hidden = true;
  view.ending.hidden = true;
  view.game.hidden = false;
  view["download-status"].textContent = "";
  clearBowl();
  say("welcome");
  view["player-score"].textContent = "尚未擲骰";
  view["vendor-score"].textContent = "尚未擲骰";
  lastTick = performance.now();
  customerTimer = setInterval(updateMarket, 100);
  render();
  view.pay.focus({ preventScroll: true });
}

function customerDelay() {
  return 4000 + Math.random() * 3000;
}

function updateMarket() {
  const now = performance.now();
  const elapsed = now - lastTick;
  lastTick = now;
  if (document.hidden || state.phase === "finished") return;

  state.sale = Math.max(0, state.sale - elapsed);
  if (state.queue < settings.queueLimit) {
    state.arrival -= elapsed;
    if (state.arrival <= 0) {
      if (state.queue === 0) state.sale = Math.max(state.sale, settings.customerEntry);
      state.queue += 1;
      addCustomer();
      state.arrival = customerDelay();
      renderShop();
    }
  }

  if (state.sale === 0) advanceSale();
  updateGrill(elapsed);
}

const saleSteps = {
  packing: 520,
  handoff: 540,
  payment: 680,
  leaving: 520,
};

function advanceSale() {
  const transitions = {
    idle: "packing",
    packing: "handoff",
    handoff: "payment",
    payment: "leaving",
    leaving: "idle",
  };
  if (state.salePhase === "idle" && (state.stock === 0 || state.queue === 0)) return;

  if (state.salePhase === "payment") {
    const customer = view.customers.firstElementChild;
    view["departing-customer"].src = customer.src;
    customer.remove();
    state.queue -= 1;
    state.stock -= 1;
    state.cash += settings.price;
    state.sold += 1;
  }

  state.salePhase = transitions[state.salePhase];
  state.sale = saleSteps[state.salePhase] || 0;
  render();
}

function canCook() {
  return state.phase !== "rolling" && state.phase !== "finished" &&
    state.cooked < Math.min(state.supply - state.delivery, settings.rackLimit);
}

function updateGrill(elapsed) {
  if (!canCook()) return;
  state.cookProgress += elapsed;
  if (state.cookProgress < settings.cookTime) return;
  state.cookProgress = 0;
  state.cooked += 1;
  if (state.phase === "ready" && !state.announcedCooking) {
    state.announcedCooking = true;
    say("cooking");
  }
  if (state.phase === "collecting" && state.delivery === 0) transferReward();
  else renderGrill();
}

function scoreHand(faces) {
  const [a, b, c, d] = [...faces].sort((x, y) => x - y);
  if (a === d) return { faces, score: Infinity };
  if (a === b && b < c && c < d) return { faces, score: c + d };
  if (a < b && b === c && c < d) return { faces, score: a + d };
  if (a < b && b < c && c === d) return { faces, score: a + b };
  return null;
}

function rollFaces() {
  return Array.from({ length: 4 }, () => 1 + Math.floor(Math.random() * 6));
}

const faceNormals = [[0, 0, 1], [1, 0, 0], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [0, 0, -1]];
const facePositions = [
  "rotateY(0deg)", "rotateY(90deg)", "rotateX(90deg)",
  "rotateX(-90deg)", "rotateY(-90deg)", "rotateY(180deg)",
];

function makeFace(face) {
  const side = document.createElement("span");
  side.className = "die";
  side.dataset.face = face;
  side.style.transform = facePositions[face - 1] + " translateZ(calc(var(--die-size) / 2))";
  for (let index = 0; index < face; index += 1) side.append(document.createElement("i"));
  return side;
}

function clearBowl() {
  view["bowl-dice"].replaceChildren();
}

function makeRollingDice(power) {
  clearBowl();
  return Array.from({ length: 4 }, (_, index) => {
    const slot = document.createElement("span");
    const cube = document.createElement("span");
    slot.className = "die-slot";
    cube.className = "die-cube";
    cube.setAttribute("aria-hidden", "true");
    cube.append(...[1, 2, 3, 4, 5, 6].map(makeFace));
    slot.append(cube);
    view["bowl-dice"].append(slot);

    const angle = index * Math.PI / 2 + .4 + Math.random() * .3;
    const heading = angle + .8 + Math.random() * .7;
    const speed = (2.6 + Math.random() * 1.8) * (.58 + .97 * power);
    return {
      slot, cube, x: .36 * Math.cos(angle), y: .36 * Math.sin(angle),
      vx: speed * Math.cos(heading), vy: speed * Math.sin(heading),
      orientation: randomOrientation(),
    };
  });
}

function collideDice(first, second, diameter) {
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  const distance = Math.hypot(dx, dy);
  if (distance >= diameter) return;
  const nx = distance ? dx / distance : 1;
  const ny = distance ? dy / distance : 0;
  const push = (diameter - distance) / 2;
  first.x -= nx * push;
  first.y -= ny * push;
  second.x += nx * push;
  second.y += ny * push;
  const speed = (second.vx - first.vx) * nx + (second.vy - first.vy) * ny;
  if (speed >= 0) return;
  const impulse = speed * .86;
  first.vx += impulse * nx;
  first.vy += impulse * ny;
  second.vx -= impulse * nx;
  second.vy -= impulse * ny;
}

function bounceOffRim(die, limit) {
  const distance = Math.hypot(die.x, die.y);
  if (distance <= limit) return;
  const nx = die.x / distance;
  const ny = die.y / distance;
  die.x = nx * limit;
  die.y = ny * limit;
  const outward = die.vx * nx + die.vy * ny;
  if (outward <= 0) return;
  die.vx -= 1.82 * outward * nx;
  die.vy -= 1.82 * outward * ny;
}

function randomOrientation() {
  const height = Math.random();
  const first = Math.random() * Math.PI * 2;
  const second = Math.random() * Math.PI * 2;
  return [Math.sqrt(1 - height) * Math.sin(first), Math.sqrt(1 - height) * Math.cos(first),
    Math.sqrt(height) * Math.sin(second), Math.sqrt(height) * Math.cos(second)];
}

function multiplyRotation([x, y, z, w], [a, b, c, d]) {
  return [
    w * a + x * d + y * c - z * b,
    w * b - x * c + y * d + z * a,
    w * c + x * b - y * a + z * d,
    w * d - x * a - y * b - z * c,
  ];
}

function rotationMatrix([x, y, z, w]) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 0,
    2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), 0,
    2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
}

function paintDie(die) {
  die.slot.style.left = (50 + die.x * 50) + "%";
  die.slot.style.top = (50 + die.y * 50) + "%";
  die.cube.style.transform = "matrix3d(" + rotationMatrix(die.orientation).join(",") + ")";
}

function upwardFace(die) {
  const matrix = rotationMatrix(die.orientation);
  const x = matrix[2], y = matrix[6], z = matrix[10];
  const heights = [z, x, -y, y, -x, -z];
  return heights.indexOf(Math.max(...heights)) + 1;
}

function landingCorrection(die, face) {
  const [x, y, z] = faceNormals[face - 1];
  const m = rotationMatrix(die.orientation);
  const nx = m[0] * x + m[4] * y + m[8] * z;
  const ny = m[1] * x + m[5] * y + m[9] * z;
  const nz = m[2] * x + m[6] * y + m[10] * z;
  const length = Math.hypot(ny, nx, 1 + nz);
  return length < 1e-9 ? [1, 0, 0, 0] : [ny / length, -nx / length, 0, (1 + nz) / length];
}

function blendLanding(correction, amount) {
  const [x, y, z, w] = correction;
  const blend = [x * amount, y * amount, z * amount, 1 + (w - 1) * amount];
  const length = Math.hypot(...blend);
  return blend.map((value) => value / length);
}

function tumbleInBowl(dice, duration, scriptedFaces) {
  const area = view["bowl-dice"].clientWidth;
  const size = dice[0].slot.offsetWidth;
  const dieRadius = Math.min(.31, size / Math.max(area, 1) * Math.SQRT2);
  const limit = .95 - dieRadius;
  const diameter = dieRadius * 1.78;
  const settleStart = duration * .65;
  dice.forEach(paintDie);
  return new Promise((resolve) => {
    let start;
    let previous;
    function frame(now) {
      start ??= now;
      const time = now - start;
      const dt = Math.min(.028, (now - (previous ?? now)) / 1000);
      previous = now;
      const drag = Math.exp(-(time < duration * .36 ? .48 : 3.5) * dt);
      for (const die of dice) {
        die.x += die.vx * dt;
        die.y += die.vy * dt;
        die.vx *= drag;
        die.vy *= drag;
        bounceOffRim(die, limit);
      }
      for (let index = 0; index < dice.length; index += 1) {
        for (let next = index + 1; next < dice.length; next += 1) {
          collideDice(dice[index], dice[next], diameter);
        }
      }
      dice.forEach((die, index) => {
        bounceOffRim(die, limit);
        if (time < settleStart) {
          const speed = Math.hypot(die.vx, die.vy);
          if (speed > 0) {
            const angle = speed * dt * 2.6;
            const scale = Math.sin(angle) / speed;
            const spin = [die.vy * scale, die.vx * scale, 0, Math.cos(angle)];
            die.orientation = multiplyRotation(spin, die.orientation);
          }
        } else {
          die.landing ??= {
            start: die.orientation,
            correction: landingCorrection(die, scriptedFaces?.[index] ?? upwardFace(die)),
          };
          const progress = Math.min(1, (time - settleStart) / (duration - settleStart));
          const eased = progress * progress * (3 - 2 * progress);
          die.orientation = multiplyRotation(blendLanding(die.landing.correction, eased), die.landing.start);
        }
        paintDie(die);
      });
      if (time >= duration) resolve(dice.map(upwardFace));
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}

async function animateRoll(side, reducedMotion, demoHand, power = .53) {
  const label = view[side + "-score"];
  label.textContent = "擲骰中…";
  const scriptedFaces = demoHand?.faces;
  let duration = 1150 + 1300 * power;
  let dice;
  let faces;
  let hand;
  do {
    dice = makeRollingDice(power);
    if (reducedMotion) {
      faces = scriptedFaces ?? rollFaces();
      dice.forEach((die, index) => {
        die.orientation = multiplyRotation(landingCorrection(die, faces[index]), die.orientation);
        paintDie(die);
      });
    } else {
      faces = await tumbleInBowl(dice, duration, scriptedFaces);
    }
    hand = scoreHand(faces);
    if (!hand && side === "vendor" && !reducedMotion) {
      label.textContent = "沒成點，重擲…";
      await new Promise((resolve) => setTimeout(resolve, 380));
      duration = 850 + 650 * power;
    }
  } while (!hand && side === "vendor");

  dice.forEach(({ cube }, index) => {
    cube.removeAttribute("aria-hidden");
    cube.setAttribute("role", "img");
    cube.setAttribute("aria-label", faces[index] + " 點");
  });
  label.textContent = !hand ? "沒點數" : hand.score === Infinity ? "豹子！" : hand.score + " 點";
  return hand;
}

function showPower(power) {
  const value = Math.round(power * 100) + "%";
  view.roll.style.setProperty("--roll-power", value);
  if (view["roll-power"].textContent !== value) view["roll-power"].textContent = value;
}

function chargePower(elapsed) {
  const cycle = (elapsed / 1550 + startingPower / 2) % 1;
  return 1 - Math.abs(1 - cycle * 2);
}

function beginCharge(input) {
  if (state.phase !== "waiting-roll" || rollCharge) return false;
  const charge = { input, start: performance.now() };
  rollCharge = charge;
  view.roll.dataset.charging = "true";
  function update(now) {
    if (rollCharge !== charge) return;
    showPower(chargePower(now - charge.start));
    charge.frame = requestAnimationFrame(update);
  }
  charge.frame = requestAnimationFrame(update);
  return true;
}

function endCharge(input, release) {
  if (!rollCharge || rollCharge.input !== input) return;
  const charge = rollCharge;
  rollCharge = undefined;
  cancelAnimationFrame(charge.frame);
  delete view.roll.dataset.charging;
  const power = release ? chargePower(performance.now() - charge.start) : startingPower;
  showPower(power);
  if (release) play(power);
}

function prepareRoll(double) {
  if (double) {
    if (state.phase !== "offer" || state.reward >= state.supply) return;
  } else {
    if (state.phase !== "ready" || state.cash < settings.fee) return;
    state.cash -= settings.fee;
  }

  state.phase = "waiting-roll";
  state.message = double ? "翻倍已選好，按住蓄力，放開再擲。" : "已付 20 元。按住蓄力，放開擲骰。";
  showPower(startingPower);
  view["roll-label"].textContent = "按住擲骰";
  clearBowl();
  view["player-score"].textContent = "等你擲骰";
  view["vendor-score"].textContent = "等你先擲";
  render();
  view.roll.focus();
}

async function play(power) {
  if (state.phase !== "waiting-roll") return;
  const double = state.reward > 0;
  const demo = state.tutorial && !state.demoUsed;
  state.demoUsed = true;
  state.phase = "rolling";
  state.message = "你以 " + Math.round(power * 100) + "% 力道擲骰。";
  view["vendor-score"].textContent = "等你擲完";
  render();

  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const player = await animateRoll("player", reducedMotion, demo ? { faces: [2, 2, 4, 5], score: 9 } : undefined, power);
  if (!player) {
    state.phase = "waiting-roll";
    state.message = "這把沒點數。按住重擲，免再付費。";
    view["vendor-score"].textContent = "等你重擲";
    view["roll-label"].textContent = "按住重擲";
    showPower(startingPower);
    render();
    view.roll.focus({ preventScroll: true });
    return;
  }
  let won = player.score === Infinity;
  let outcome = "阿伯贏了";
  if (won) {
    view["vendor-score"].textContent = "本把免擲";
  } else {
    say(player.score <= 5 ? "low" : player.score <= 8 ? "middle" : "high", player.score);
    view["vendor-score"].textContent = "準備擲骰";
    await new Promise((resolve) => setTimeout(resolve, 1500));
    state.message = "換阿伯擲骰。";
    render();
    showVendor("focused");
    const vendor = await animateRoll("vendor", reducedMotion, demo ? { faces: [1, 1, 3, 4], score: 7 } : undefined);
    won = player.score > vendor.score;
    if (player.score === vendor.score) outcome = "平手";
  }

  if (won) {
    state.reward = Math.min(state.supply, double ? state.reward * 2 : 1);
    state.phase = "offer";
    say(player.score === Infinity ? "leopard" : "win");
    state.message = (player.score === Infinity ? "豹子！" : "你贏了！") +
      " 現在可以領 " + state.reward + " 根香腸。";
  } else {
    state.reward = 0;
    state.phase = "ready";
    say(double ? "lostDouble" : outcome === "平手" ? "tie" : "loss");
    state.message = outcome + (double ? "，這局待領的香腸全沒了。" : "，這局沒有香腸。");
  }
  if (!settleIfNeeded()) {
    render();
    if (state.phase === "offer") view.claim.focus();
    else if (!view.pay.disabled) view.pay.focus();
  }
}

function claim() {
  if (state.phase !== "offer") return;
  state.phase = "collecting";
  say(state.reward > state.cooked ? "waiting" : "served");
  transferReward();
}

function flySausages(quantity) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden || !Element.prototype.animate) {
    return Promise.resolve();
  }
  const rack = view["rack-sausages"].getBoundingClientRect();
  const tray = view["serving-stock"].getBoundingClientRect();
  const left = rack.left + rack.width / 2 + window.scrollX;
  const top = rack.top + rack.height / 2 + window.scrollY;
  const dx = tray.left + tray.width / 2 + window.scrollX - left;
  const dy = tray.top + tray.height / 2 + window.scrollY - top;
  const flights = [];
  for (let index = 0; index < quantity; index += 1) {
    const sausage = document.createElement("i");
    sausage.className = "sausage-flight";
    sausage.setAttribute("aria-hidden", "true");
    sausage.style.left = left + "px";
    sausage.style.top = top + "px";
    document.body.append(sausage);
    const spread = (index - (quantity - 1) / 2) * 7;
    const animation = sausage.animate([
      { transform: "translate(-50%, -50%) rotate(-12deg)", opacity: 0.85 },
      { transform: "translate(calc(-50% + " + (dx * 0.48 + 24 + spread) + "px), calc(-50% + " +
          (dy * 0.48 - 28) + "px)) rotate(-35deg)", offset: 0.48 },
      { transform: "translate(calc(-50% + " + (dx + spread) + "px), calc(-50% + " + dy + "px)) rotate(8deg) scale(.78)",
        opacity: 1 },
    ], { duration: 690, delay: index * 42, easing: "ease-in-out", fill: "both" });
    flights.push(animation.finished.finally(() => sausage.remove()));
  }
  if (tray.top < 100 || tray.bottom > window.innerHeight) {
    view["serving-stock"].scrollIntoView({ behavior: "smooth", block: "center" });
  }
  return Promise.allSettled(flights);
}

async function transferReward() {
  if (state.delivery > 0) return;
  const quantity = Math.min(state.cooked, state.reward);
  if (quantity === 0) {
    state.message = "阿伯正在加烤，你還有 " + state.reward + " 根待領。";
    render();
    return;
  }

  state.delivery = quantity;
  const flight = flySausages(quantity);
  state.cooked -= quantity;
  state.announcedCooking = false;
  state.message = quantity + " 根香腸正在送往你的攤位。";
  render();
  await flight;

  state.delivery = 0;
  state.supply -= quantity;
  state.stock += quantity;
  state.reward -= quantity;
  const complete = state.reward === 0;
  if (complete) {
    state.phase = "ready";
    if (dialogue.waiting.includes(state.lastLine)) say("served");
  }
  state.message = complete ? "香腸已全數送到你的攤位。" :
    "阿伯正在加烤，你還有 " + state.reward + " 根待領。";

  if (!settleIfNeeded()) {
    render();
    if (complete && !view.pay.disabled) view.pay.focus({ preventScroll: true });
    if (!complete && state.cooked > 0) transferReward();
  }
}

function renderGrill() {
  const cooking = canCook();
  view["vendor-grill"].classList.toggle("cooking", cooking);
  const rack = view["rack-sausages"];
  if (rack.childElementCount !== state.cooked) {
    rack.replaceChildren(...Array.from({ length: state.cooked }, () => document.createElement("i")));
  }
  view["grill-status"].textContent = "烤架 " + state.cooked + "／" + settings.rackLimit + " 根 · " +
    (state.phase === "rolling" ? "阿伯先放下夾子" : cooking ? "阿伯正在烤香腸" : "香腸已烤好");
}

const customerImages = [
  "./customer-cardigan-front.webp",
  "./customer-jacket-front.webp",
  "./customer-burgundy-front.webp",
];

function addCustomer() {
  const customer = document.createElement("img");
  customer.className = "customer";
  customer.alt = "";
  customer.src = customerImages[state.arrivals % customerImages.length];
  state.arrivals += 1;
  view.customers.append(customer);
}

function renderShop() {
  const tray = view["serving-stock"];
  const packed = state.salePhase !== "idle" && state.salePhase !== "leaving" ? 1 : 0;
  const visibleStock = Math.min(state.stock - packed, 5);
  if (tray.childElementCount !== visibleStock) {
    tray.replaceChildren(...Array.from({ length: visibleStock }, () => document.createElement("i")));
  }
  view.queue.textContent = state.queue;
  const saleScene = view["sale-scene"];
  saleScene.hidden = state.salePhase === "idle";
  saleScene.dataset.stage = state.salePhase;
  const saleStatus = {
    packing: "香腸裝袋中",
    handoff: "把香腸交給客人",
    payment: "客人正在付 30 元",
    leaving: "已收 30 元",
  };
  const status = saleStatus[state.salePhase] ||
    (state.queue === 0 ? "等客人上門" : state.stock === 0 ? "等香腸中" : "準備出餐");
  if (view["shop-status"].textContent !== status) view["shop-status"].textContent = status;
}

function renderTutorial() {
  view.tutorial.hidden = !state.tutorial;
  if (!state.tutorial) return;

  const prompts = {
    ready: "按「付 20 元」開局。示範局會帶你看一次怎麼贏香腸。",
    "waiting-roll": "按住蓄力，放開擲骰。一對以外的兩顆相加。",
    rolling: "比阿伯大才贏。平手算輸，擲出豹子直接贏。",
    offer: "領香腸可補貨。翻倍輸了，這串獎勵就沒了。",
    collecting: "看香腸從烤架送到櫃檯。熟香腸不夠時，阿伯會再補烤。",
  };
  const text = state.sold > 0 ? "教學完成！客人買走了一根香腸，你收到 30 元。" :
    state.stock > 0 ? "香腸到貨了。等客人來，出餐時庫存減一，現金加 30 元。" :
    state.phase === "ready" && state.demoUsed ? "再付 20 元開一局，贏了就能領香腸。" :
    prompts[state.phase];
  if (view["tutorial-step"].textContent !== text) view["tutorial-step"].textContent = text;
  view["dismiss-tutorial"].textContent = state.sold > 0 ? "完成教學" : "略過教學";
}

function render() {
  view.supply.textContent = state.supply;
  view.cash.textContent = "NT$" + state.cash;
  view.stock.textContent = state.stock;
  view.sold.textContent = state.sold;
  renderShop();
  renderGrill();
  renderTutorial();
  const offer = state.phase === "offer";
  view.pay.hidden = state.phase !== "ready";
  view.pay.disabled = state.phase !== "ready" || state.cash < settings.fee;
  view.roll.hidden = state.phase !== "waiting-roll" && state.phase !== "rolling";
  view.roll.disabled = state.phase !== "waiting-roll";
  view.claim.hidden = !offer;
  view.claim.textContent = "拿 " + state.reward + " 根香腸";
  view.double.hidden = !offer || state.reward >= state.supply;
  view.double.textContent = offer ? "翻倍拚 " + Math.min(state.reward * 2, state.supply) + " 根" : "翻倍再擲";
  const message = state.phase === "ready" && state.cash < settings.fee
    ? state.message + " 現金不足，等顧客買香腸。"
    : state.message;
  if (view.message.textContent !== message) view.message.textContent = message;
}

function settleIfNeeded() {
  const empty = state.supply === 0;
  const broke = state.phase === "ready" && state.cash < settings.fee && state.stock === 0;
  if (!empty && !broke) return false;

  state.phase = "finished";
  clearInterval(customerTimer);
  view.farewell.textContent = say(empty ? "soldOut" : "closed", undefined, view["farewell-portrait"]);
  drawScore(empty ? "阿伯被你清空了" : "今天先收攤");
  view.game.hidden = true;
  view.ending.hidden = false;
  view.download.focus();
  return true;
}

function drawScore(title) {
  const card = view["score-card"];
  const rows = [
    ["剩餘現金", "NT$" + state.cash],
    ["手上庫存", state.stock + " 根"],
    ["從阿伯手上贏走", (settings.supply - state.supply) + "／" + settings.supply + " 根"],
  ];
  const summary = "香腸的香腸，" + title + "，總共賣出 " + state.sold + " 根。";
  card.setAttribute("aria-label", summary + rows.map(([label, value]) => label + " " + value).join("，"));
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 840;
  const ctx = canvas.getContext("2d");
  scoreImage = ctx ? canvas : null;
  view.download.disabled = !ctx;
  if (!ctx) {
    card.textContent = card.getAttribute("aria-label");
    return;
  }

  ctx.fillStyle = "#2e1d17";
  ctx.fillRect(0, 0, 720, 840);
  ctx.strokeStyle = "#a96a48";
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, 672, 792);
  for (let n = 0; n < 12; n += 1) {
    ctx.fillStyle = n % 2 ? "#f4c88e" : "#d95638";
    ctx.fillRect(24 + n * 56, 24, 56, 30);
  }

  function label(value, x, y, size, color, weight = 700, align = "center") {
    ctx.fillStyle = color;
    ctx.font = weight + " " + size + "px system-ui, Microsoft JhengHei, sans-serif";
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
  }

  label("香腸的香腸", 360, 146, 59, "#ffeac5", 900);
  label(title, 360, 219, 38, "#ffae6a");
  label("總共賣出", 360, 335, 36, "#edc5a1");
  label(state.sold + " 根", 360, 474, 110, "#ffd28d", 900);
  rows.forEach(([name, value], index) => {
    const y = 541 + index * 76;
    ctx.fillStyle = "#412a20";
    ctx.fillRect(65, y, 590, 62);
    label(name, 86, y + 42, 29, "#edc5a1", 650, "left");
    label(value, 634, y + 42, 30, "#ffeac5", 800, "right");
  });
  card.replaceChildren(canvas);
}

view.start.addEventListener("click", () => newGame());
view["start-tutorial"].addEventListener("click", () => newGame(true));
view.restart.addEventListener("click", () => newGame());
view["dismiss-tutorial"].addEventListener("click", () => {
  state.tutorial = false;
  renderTutorial();
});
view.pay.addEventListener("click", () => prepareRoll(false));
view.roll.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0 || !beginCharge(event.pointerId)) return;
  view.roll.setPointerCapture(event.pointerId);
});
view.roll.addEventListener("pointerup", (event) => endCharge(event.pointerId, true));
view.roll.addEventListener("contextmenu", (event) => event.preventDefault());
for (const event of ["pointercancel", "lostpointercapture"]) {
  view.roll.addEventListener(event, (pointer) => endCharge(pointer.pointerId, false));
}
view.roll.addEventListener("keydown", (event) => {
  if (event.key !== " " && event.key !== "Enter") return;
  event.preventDefault();
  if (!event.repeat) beginCharge(event.key);
});
view.roll.addEventListener("keyup", (event) => {
  if (event.key !== " " && event.key !== "Enter") return;
  event.preventDefault();
  endCharge(event.key, true);
});
view.roll.addEventListener("blur", () => {
  if (rollCharge) endCharge(rollCharge.input, false);
});
view.roll.addEventListener("click", (event) => {
  if (event.detail === 0 && !rollCharge) play(startingPower);
});
view.double.addEventListener("click", () => prepareRoll(true));
view.claim.addEventListener("click", claim);
document.addEventListener("visibilitychange", () => { lastTick = performance.now(); });
view.download.addEventListener("click", () => {
  if (!scoreImage) return;
  const link = document.createElement("a");
  link.href = scoreImage.toDataURL("image/png");
  link.download = "香腸的香腸-成績.png";
  document.body.append(link);
  link.click();
  link.remove();
});
