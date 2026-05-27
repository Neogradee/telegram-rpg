const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;
const TURN_TIMEOUT_MS = 5 * 60 * 1000;

const CLASSES = {
  guerreiro: { name: "Guerreiro", emoji: "⚔️",  hp: 30, ac: 16, stats: { forca: 16, destreza: 10, inteligencia: 8,  sabedoria: 10, carisma: 10 } },
  mago:      { name: "Mago",      emoji: "🔮",  hp: 16, ac: 11, stats: { forca: 8,  destreza: 12, inteligencia: 17, sabedoria: 12, carisma: 10 } },
  ladino:    { name: "Ladino",    emoji: "🗡️", hp: 20, ac: 14, stats: { forca: 10, destreza: 17, inteligencia: 12, sabedoria: 10, carisma: 12 } },
  clerigo:   { name: "Clérigo",  emoji: "✨",  hp: 24, ac: 14, stats: { forca: 12, destreza: 10, inteligencia: 10, sabedoria: 16, carisma: 12 } },
  bardo:     { name: "Bardo",     emoji: "🎶",  hp: 18, ac: 12, stats: { forca: 8,  destreza: 14, inteligencia: 12, sabedoria: 10, carisma: 17 } },
  barbaro:   { name: "Bárbaro",  emoji: "🪓",  hp: 35, ac: 13, stats: { forca: 18, destreza: 12, inteligencia: 6,  sabedoria: 8,  carisma: 8  } },
};

const PRIMARY_STAT = {
  guerreiro: "forca",
  mago:      "inteligencia",
  ladino:    "destreza",
  clerigo:   "sabedoria",
  bardo:     "carisma",
  barbaro:   "forca",
};

const CLASS_STARTING_ITEM = {
  guerreiro: "Espada longa",
  mago:      "Grimório arcano",
  ladino:    "Adaga envenenada",
  clerigo:   "Símbolo sagrado",
  bardo:     "Alaúde",
  barbaro:   "Machado de guerra",
};

// ── Redis ────────────────────────────────────────────────────────────────────

async function redisCommand(...args) {
  const res = await fetch(UPSTASH_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${UPSTASH_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  return res.json();
}

async function redisGet(key) {
  try {
    const data = await redisCommand("GET", key);
    if (!data || data.result === null || data.result === undefined) return null;
    return typeof data.result === "string" ? JSON.parse(data.result) : data.result;
  } catch { return null; }
}

async function redisSet(key, value) {
  await redisCommand("SET", key, JSON.stringify(value));
}

async function redisDel(key) {
  await redisCommand("DEL", key);
}

// ── Telegram ─────────────────────────────────────────────────────────────────

async function sendMessage(chatId, text, extra = {}) {
  await fetch(`${TELEGRAM_API}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, ...extra }),
  });
}

async function sendTyping(chatId) {
  await fetch(`${TELEGRAM_API}/sendChatAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action: "typing" }),
  });
}

async function answerCallbackQuery(id, text = "") {
  await fetch(`${TELEGRAM_API}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: id, text }),
  });
}

// ── D&D helpers ──────────────────────────────────────────────────────────────

function rollD20() {
  return Math.floor(Math.random() * 20) + 1;
}

function statModifier(stat) {
  return Math.floor((stat - 10) / 2);
}

function hpBar(hp, maxHp) {
  const filled = Math.round((hp / maxHp) * 10);
  return "█".repeat(filled) + "░".repeat(10 - filled);
}

// ── Narrator prompts ─────────────────────────────────────────────────────────

function narratorSystem() {
  return `És o Narrador de Baldur's Gate 3. Falas sempre em português de Portugal. O teu estilo é omnisciente, seco, irónico e por vezes darkly humorous — exatamente como a narradora do jogo (Amelia Tyler). Descreves as ações na terceira pessoa com detalhe vívido. Comentas as más decisões dos jogadores com um prazer subtil. Nunca sais do papel de narrador. Usas terminologia de D&D 5e (CA, PV, d20, etc).`;
}

function introPrompt(players) {
  const desc = players.map(p => `${p.name} — ${CLASSES[p.class].name} (${CLASSES[p.class].emoji})`).join(", ");
  return `Cria a introdução de uma aventura D&D 5e num mundo de fantasia sombrio. Os aventureiros são: ${desc}.

Apresenta um cenário inicial (masmorra, ruínas, floresta, cidade sob ameaça, etc.) e a primeira situação que o grupo enfrenta, com 3 opções de ação distintas.

Responde em JSON puro:
{"introducao":"introdução épica 3-4 frases no estilo narrador BG3","primeira_situacao":"descrição da primeira situação","opcoes":["opção 1","opção 2","opção 3"]}`;
}

function resolutionPrompt(session, players, rolls) {
  const playerDesc = players.map(p => {
    const r = rolls[p.userId];
    return `${p.name} (${CLASSES[p.class].name}): escolheu "${r.opcao}" | d20: ${r.roll} ${r.modifier >= 0 ? "+" : ""}${r.modifier} = ${r.total} | PV: ${p.hp}/${p.maxHp}`;
  }).join("\n");

  const historyContext = session.history?.length > 0
    ? `Histórico da aventura:\n${session.history.join("\n")}\n\n`
    : "";

  return `${historyContext}Situação: "${session.current_situation}"

Opções disponíveis:
1. ${session.current_choices[0]}
2. ${session.current_choices[1]}
3. ${session.current_choices[2]}

Jogadores:
${playerDesc}

DC 10 = fácil, DC 15 = moderado, DC 20 = difícil. Resolve as ações com base nos rolls. Depois apresenta a próxima situação com 3 novas opções.

Responde em JSON puro:
{"narrativa":"resolução vívida das ações de todos, estilo BG3","alteracoes":[{"userId":"id","hp_delta":0,"loot":[]}],"nova_situacao":"próxima situação","opcoes":["opção 1","opção 2","opção 3"],"aventura_terminou":false,"vitoria":false}

Se aventura_terminou for true, nova_situacao e opcoes podem ser strings vazias.`;
}

// ── Turn logic ────────────────────────────────────────────────────────────────

function allPlayersChose(session) {
  return session.players.every(uid => session.choices_made[uid] !== undefined);
}

function timerExpired(session) {
  return Date.now() - session.turn_started_at > TURN_TIMEOUT_MS;
}

async function resolveTurn(chatId, session) {
  await sendTyping(chatId);

  const playerStates = (
    await Promise.all(session.players.map(uid => redisGet(`rpg:player:${chatId}:${uid}`)))
  ).filter(p => p?.alive);

  const rolls = {};
  for (const p of playerStates) {
    const choiceIndex = session.choices_made[p.userId] !== undefined
      ? session.choices_made[p.userId] - 1
      : -1;
    const statKey = PRIMARY_STAT[p.class] || "forca";
    const mod = statModifier(p.stats[statKey] || 10);
    const roll = rollD20();
    rolls[p.userId] = {
      opcao: choiceIndex >= 0 ? session.current_choices[choiceIndex] : "ficou imóvel, indeciso",
      roll,
      modifier: mod,
      total: roll + mod,
    };
  }

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${GROQ_API_KEY}` },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: narratorSystem() },
          { role: "user", content: resolutionPrompt(session, playerStates, rolls) },
        ],
        max_tokens: 600,
      }),
    });

    const data = await response.json();
    const result = JSON.parse(data.choices[0].message.content);

    // Apply HP changes
    await Promise.all(playerStates.map(async p => {
      const change = result.alteracoes?.find(a => a.userId === p.userId);
      if (change) {
        p.hp = Math.max(0, Math.min(p.maxHp, p.hp + (change.hp_delta || 0)));
        if (change.loot?.length > 0) p.inventory.push(...change.loot);
        if (p.hp === 0) p.alive = false;
      }
      await redisSet(`rpg:player:${chatId}:${p.userId}`, p);
    }));

    // HP summary
    const hpSummary = playerStates.map(p => {
      const change = result.alteracoes?.find(a => a.userId === p.userId);
      const delta = change?.hp_delta || 0;
      const deltaStr = delta !== 0 ? ` (${delta > 0 ? "+" : ""}${delta})` : "";
      return `${p.name}: ${p.hp}/${p.maxHp} PV ${hpBar(p.hp, p.maxHp)}${deltaStr}${p.hp === 0 ? " — MORTO" : ""}`;
    }).join("\n");

    await sendMessage(chatId, result.narrativa);
    await sendMessage(chatId, `— Estado do grupo —\n${hpSummary}`);

    const allDead = playerStates.every(p => p.hp === 0);
    if (result.aventura_terminou || allDead) {
      const endMsg = allDead
        ? "— Todos caíram. A escuridão reclama os seus. Fim da aventura."
        : result.vitoria
          ? "— A aventura chegou ao fim. O grupo prevaleceu. Por hoje."
          : "— A aventura chegou ao fim.";
      await sendMessage(chatId, endMsg);
      await redisDel(`rpg:session:${chatId}`);
      return;
    }

    // Next turn
    const historyEntry = `Turno ${session.turn}: ${session.current_situation.slice(0, 80)} → ${result.narrativa.slice(0, 120)}`;
    const updatedHistory = [...(session.history || []), historyEntry].slice(-4);

    const updatedSession = {
      ...session,
      turn: session.turn + 1,
      history: updatedHistory,
      current_situation: result.nova_situacao,
      current_choices: result.opcoes,
      choices_made: {},
      turn_started_at: Date.now(),
    };
    await redisSet(`rpg:session:${chatId}`, updatedSession);

    const waitingNames = playerStates.filter(p => p.alive).map(p => p.name);
    await sendMessage(chatId, formatTurn(result.nova_situacao, result.opcoes, waitingNames));

  } catch (err) {
    console.error(err);
    const failedSession = await redisGet(`rpg:session:${chatId}`);
    if (failedSession) {
      failedSession.choices_made = {};
      await redisSet(`rpg:session:${chatId}`, failedSession);
    }
    await sendMessage(chatId, "O narrador perdeu o fio à meada. Podes tentar de novo — responde com 1, 2 ou 3.");
  }
}

function formatTurn(situation, choices, waitingNames) {
  const opts = choices.map((c, i) => `${i + 1}. ${c}`).join("\n");
  const waiting = waitingNames.length > 0 ? `\nA aguardar: ${waitingNames.join(", ")}` : "\nTodos responderam!";
  return `${situation}\n\n${opts}\n\nResponde com 1, 2 ou 3. (5 min)${waiting}`;
}

// ── Main handler ──────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(200).send("OK");

  const body = req.body;

  // Callback queries — class selection
  if (body.callback_query) {
    const cq = body.callback_query;
    const chatId = cq.message.chat.id;
    const userId = String(cq.from.id);
    const userName = cq.from.first_name || cq.from.username || "Aventureiro";

    if (cq.data?.startsWith("class:")) {
      const classKey = cq.data.split(":")[1];
      const cls = CLASSES[classKey];
      if (!cls) { await answerCallbackQuery(cq.id, "Classe inválida."); return res.status(200).send("OK"); }

      const session = await redisGet(`rpg:session:${chatId}`);
      if (!session || session.status !== "waiting") {
        await answerCallbackQuery(cq.id, "Não há sessão aberta.");
        return res.status(200).send("OK");
      }
      if (session.players.includes(userId)) {
        await answerCallbackQuery(cq.id, "Já estás na aventura!");
        return res.status(200).send("OK");
      }

      const player = {
        userId,
        name: userName,
        class: classKey,
        hp: cls.hp,
        maxHp: cls.hp,
        ac: cls.ac,
        stats: { ...cls.stats },
        inventory: ["Mochila", CLASS_STARTING_ITEM[classKey]],
        gold: 10,
        alive: true,
      };

      session.players.push(userId);
      await Promise.all([
        redisSet(`rpg:player:${chatId}:${userId}`, player),
        redisSet(`rpg:session:${chatId}`, session),
      ]);

      await answerCallbackQuery(cq.id, `${cls.emoji} ${cls.name} selecionado!`);
      await sendMessage(chatId, `${cls.emoji} ${userName} juntou-se como ${cls.name}! (${session.players.length} jogador${session.players.length !== 1 ? "es" : ""})\n\nUsa /comecar quando o grupo estiver pronto.`);
    }

    return res.status(200).send("OK");
  }

  const message = body.message;
  if (!message?.text) return res.status(200).send("OK");

  const chatId = message.chat.id;
  const userId = String(message.from.id);
  const userName = message.from.first_name || message.from.username || "Aventureiro";
  const text = message.text.split("@")[0].trim().replace(/^\//, ""); // strip @botname and leading /

  // ── /iniciar ──
  if (text === "/iniciar") {
    const existing = await redisGet(`rpg:session:${chatId}`);
    if (existing) {
      await sendMessage(chatId, "Já existe uma sessão ativa. Usa /abandonar para a terminar primeiro.");
      return res.status(200).send("OK");
    }
    await redisSet(`rpg:session:${chatId}`, {
      status: "waiting", players: [], turn: 0,
      history: [],
      current_situation: null, current_choices: null,
      choices_made: {}, turn_started_at: null,
    });
    await sendMessage(chatId, "— Uma nova aventura começa. Ou possivelmente um erro catastrófico de julgamento.\n\nUsem /entrar para se juntar e escolher a vossa classe.");
    return res.status(200).send("OK");
  }

  // ── /entrar ──
  if (text === "/entrar") {
    const session = await redisGet(`rpg:session:${chatId}`);
    if (!session || session.status !== "waiting") {
      await sendMessage(chatId, "Não há sessão à espera de jogadores. Usa /iniciar primeiro.");
      return res.status(200).send("OK");
    }
    if (session.players.includes(userId)) {
      await sendMessage(chatId, "Já estás na aventura.");
      return res.status(200).send("OK");
    }
    await sendMessage(chatId, `${userName}, escolhe a tua classe:`, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "⚔️ Guerreiro", callback_data: "class:guerreiro" }, { text: "🔮 Mago", callback_data: "class:mago" }],
          [{ text: "🗡️ Ladino",   callback_data: "class:ladino"    }, { text: "✨ Clérigo", callback_data: "class:clerigo" }],
          [{ text: "🎶 Bardo",    callback_data: "class:bardo"     }, { text: "🪓 Bárbaro", callback_data: "class:barbaro" }],
        ],
      },
    });
    return res.status(200).send("OK");
  }

  // ── /comecar ──
  if (text === "/comecar" || text === "/começar") {
    const session = await redisGet(`rpg:session:${chatId}`);
    if (!session || session.status !== "waiting") {
      await sendMessage(chatId, "Não há sessão pronta para começar.");
      return res.status(200).send("OK");
    }
    if (session.players.length === 0) {
      await sendMessage(chatId, "Precisas de pelo menos um jogador. Usa /entrar.");
      return res.status(200).send("OK");
    }

    await sendTyping(chatId);
    const players = (await Promise.all(session.players.map(uid => redisGet(`rpg:player:${chatId}:${uid}`)))).filter(Boolean);

    try {
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${GROQ_API_KEY}` },
        body: JSON.stringify({
          model: "llama-3.3-70b-versatile",
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: narratorSystem() },
            { role: "user", content: introPrompt(players) },
          ],
          max_tokens: 600,
        }),
      });

      const data = await response.json();
      const intro = JSON.parse(data.choices[0].message.content);

      await redisSet(`rpg:session:${chatId}`, {
        ...session,
        status: "active",
        turn: 1,
        current_situation: intro.primeira_situacao,
        current_choices: intro.opcoes,
        choices_made: {},
        turn_started_at: Date.now(),
      });

      await sendMessage(chatId, intro.introducao);
      await sendMessage(chatId, formatTurn(intro.primeira_situacao, intro.opcoes, players.map(p => p.name)));

    } catch (err) {
      console.error(err);
      await sendMessage(chatId, "Erro ao iniciar a aventura. Tenta novamente.");
    }
    return res.status(200).send("OK");
  }

  // ── /estado ──
  if (text === "/estado") {
    const player = await redisGet(`rpg:player:${chatId}:${userId}`);
    if (!player) { await sendMessage(chatId, "Não estás numa aventura ativa."); return res.status(200).send("OK"); }
    const cls = CLASSES[player.class];
    await sendMessage(chatId,
      `${cls.emoji} ${player.name} — ${cls.name}\n` +
      `PV: ${player.hp}/${player.maxHp} [${hpBar(player.hp, player.maxHp)}]\n` +
      `CA: ${player.ac}\n` +
      `For: ${player.stats.forca} | Des: ${player.stats.destreza} | Int: ${player.stats.inteligencia} | Sab: ${player.stats.sabedoria} | Car: ${player.stats.carisma}\n` +
      `Ouro: ${player.gold}g\n` +
      `Inventário: ${player.inventory.join(", ") || "Vazio"}`
    );
    return res.status(200).send("OK");
  }

  // ── /abandonar ──
  if (text === "/abandonar") {
    const session = await redisGet(`rpg:session:${chatId}`);
    if (session?.players?.length > 0) {
      await Promise.all(session.players.map(uid => redisDel(`rpg:player:${chatId}:${uid}`)));
    }
    await redisDel(`rpg:session:${chatId}`);
    await sendMessage(chatId, "— A aventura foi abandonada. Uma escolha sábia, ou covarde. Provavelmente covarde.");
    return res.status(200).send("OK");
  }

  // ── /ajuda /comandos ──
  if (text === "/ajuda" || text === "/comandos") {
    await sendMessage(chatId,
      `Comandos disponíveis:\n\n` +
      `🗺️ /iniciar — inicia uma nova sessão de jogo\n` +
      `⚔️ /entrar — junta-te à sessão e escolhe uma classe\n` +
      `▶️ /comecar — começa a aventura (quando o grupo estiver pronto)\n` +
      `📊 /estado — mostra o teu personagem (PV, stats, inventário)\n` +
      `🚪 /abandonar — termina a sessão atual\n` +
      `❓ /comandos — mostra esta lista\n\n` +
      `Durante o jogo, responde com 1, 2 ou 3 para fazer a tua escolha.\n\n` +
      `Classes disponíveis:\n` +
      `⚔️ Guerreiro — tanque, força bruta\n` +
      `🔮 Mago — frágil mas poderoso\n` +
      `🗡️ Ladino — furtivo e preciso\n` +
      `✨ Clérigo — suporte e cura\n` +
      `🎶 Bardo — versátil e carismático\n` +
      `🪓 Bárbaro — destruição pura`
    );
    return res.status(200).send("OK");
  }

  // ── Player choices: 1, 2, 3 ──
  if (["1", "2", "3"].includes(text)) {
    const session = await redisGet(`rpg:session:${chatId}`);
    if (!session || session.status !== "active") return res.status(200).send("OK");
    if (!session.players.includes(userId)) return res.status(200).send("OK");
    if (session.choices_made[userId] !== undefined) return res.status(200).send("OK");

    session.choices_made[userId] = parseInt(text);
    await redisSet(`rpg:session:${chatId}`, session);

    const player = await redisGet(`rpg:player:${chatId}:${userId}`);
    const choiceText = session.current_choices[parseInt(text) - 1];
    await sendMessage(chatId, `${player?.name || userName} escolheu ${text}. "${choiceText}"`);

    if (allPlayersChose(session) || timerExpired(session)) {
      await resolveTurn(chatId, session);
    } else {
      const waitingNames = await Promise.all(
        session.players
          .filter(uid => session.choices_made[uid] === undefined)
          .map(async uid => {
            const p = await redisGet(`rpg:player:${chatId}:${uid}`);
            return p?.name || uid;
          })
      );
      await sendMessage(chatId, `A aguardar: ${waitingNames.join(", ")}`);
    }
    return res.status(200).send("OK");
  }

  res.status(200).send("OK");
}
