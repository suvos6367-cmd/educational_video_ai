/* ------------------------------------------------------------------ *
 * Onboard NLU: normalisation, number parsing and a scored intent set.
 * No network, no model download — deterministic and debuggable.
 * ------------------------------------------------------------------ */

export type Slots = Record<string, string | number | boolean | null | undefined>;

export interface Match {
  intent: string;
  slots: Slots;
  confidence: number;
}

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

export function normalize(input: string) {
  return input
    .toLowerCase()
    .replace(/\b(?:minus|negative|less)\s+(?=\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)\b)/g, '-')
    .replace(/(?<=\d)[.,](?=\d)/g, '.')
    .replace(/[!?;:,]/g, ' ')
    .replace(/(?<![\w.])\.(?![\w])|(?<=[\w])\.(?![\d])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Turn "forty five", "2 and a half", "a quarter" into numbers. */
export function parseAmount(text: string): number | null {
  const t = normalize(text);
  const digit = t.match(/(-?\d+(?:\.\d+)?)/);
  if (digit) return parseFloat(digit[1]);
  const words = t.split(/\s+/);
  let total = 0;
  let hit = false;
  for (const w of words) {
    if (UNITS[w] !== undefined) {
      total += UNITS[w];
      hit = true;
    } else if (w === 'hundred') {
      total = (total || 1) * 100;
      hit = true;
    } else if (w === 'half') {
      total += 0.5;
      hit = true;
    } else if (w === 'quarter') {
      total += 0.25;
      hit = true;
    }
  }
  if (t === 'a' || t === 'the' || t === '') return null;
  return hit ? total : null;
}

const WORDS = Object.keys(UNITS).join('|');
const NUMRX = new RegExp(`(-)?\\s*(\\d+(?:\\.\\d+)?|(?:${WORDS})(?:\\s+(?:${WORDS}))?)`, 'i');

/** First number in a fragment, sign-aware, spoken-word tolerant. */
export function firstNumber(fragment: string): number | null {
  const m = NUMRX.exec(fragment);
  if (!m) return null;
  const v = parseAmount(m[2]);
  if (v === null) return null;
  return m[1] ? -v : v;
}

const AMOUNT = String.raw`(?:(-?\d+(?:\.\d+)?)|((?:${Object.keys(UNITS).join('|')})(?:\s+(?:${Object.keys(UNITS).join('|')}))*))`;

function amount(re: string) {
  return re.replace(/@A@/g, AMOUNT);
}

type Rule = {
  intent: string;
  patterns: string[];
  slots?: (text: string, raw: string) => Slots;
  /** Specific rules outrank generic ones; coverage only nudges within a rule. */
  weight?: number;
};

const RULES: Rule[] = [
  {
    intent: 'robot.joint.set', weight: 0.94,
    patterns: [
      amount(String.raw`(?:move|set|rotate|turn|bend|straighten|lower|raise)\s+(?:the\s+)?(base\s+pan|shoulder|elbow|wrist\s+roll|wrist|roll|pitch|gripper|jaw|fingers)[^0-9a-z]*@A@?\s*(degree[s]?|deg|°|millimeter[s]?|mm)?`),
      amount(String.raw`(base\s+pan|shoulder|elbow|wrist\s+roll|wrist|roll|pitch|gripper)\s+(?:to|at|=)\s*@A@`),
    ],
    slots: (t) => {
      const j = t.match(/(base\s+pan|shoulder|elbow|wrist\s+roll|wrist\s+pitch|wrist|roll|pitch|gripper|jaw|fingers)/i);
      const key = jointKey(j?.[1] ?? '');
      const tail = j ? t.slice((j.index ?? 0) + j[0].length) : t;
      return { joint: key, value: firstNumber(tail), raw: j?.[1] };
    },
  },
  {
    intent: 'robot.gripper', weight: 0.93,
    patterns: [String.raw`(open|close|release|grab|clamp)\s+(the\s+)?(gripper|jaw|hand|fingers|grip)`],
    slots: (t) => ({ close: /close|grab|clamp|release\s+onto/i.test(t) && !/open/i.test(t) }),
  },
  {
    intent: 'robot.pose', weight: 0.93,
    patterns: [String.raw`(assume|take|adopt|strike|go\s+to|move\s+to|hold)?\s*(the\s+)?(home|rest|wave|grasp|stow|inspect|handshake)\s+pose`],
    slots: (t) => {
      const m = t.match(/(home|rest|wave|grasp|stow|inspect|handshake)\s+pose/i);
      return { pose: m?.[1] === 'rest' ? 'home' : m?.[1] };
    },
  },
  {
    intent: 'robot.drive', weight: 0.9,
    patterns: [
      amount(String.raw`(drive|go|move|roll|travel|advance|step)\s+(forward|forwards|ahead|back|backwards|backward|reverse|left|right|straight)\s*@A@?\s*(meter[s]?|m|centimeter[s]?|cm|millimeter[s]?|mm|foot|feet|inch[es]?)?`),
      amount(String.raw`(turn|rotate|pivot|spin)\s+(left|right|90|@A@)`),
      amount(String.raw`(slow\s+down|speed\s+up|crawl|reverse)`),
    ],
    slots: (t) => {
      const dir = t.match(/(forward|forwards|ahead|back|backwards|backward|reverse|left|right|straight)/i)?.[1] ?? 'forward';
      const dm = t.match(/(forward|forwards|ahead|back|backwards|backward|reverse|left|right|straight)/i);
      const tail = dm ? t.slice((dm.index ?? 0) + dm[0].length) : t;
      const dist = firstNumber(tail);
      const unit = /(millimeters?|mm|centimeters?|cm|inches|inch|feet|foot|meters?|metres?|m)\b/i.exec(tail)?.[1];
      return { dir, dist, unit, turn: /(^|\s)(turn|rotate|pivot|spin)/i.test(t) };
    },
  },
  {
    intent: 'robot.navigate', weight: 0.93,
    patterns: [
      String.raw`(navigate|go|drive|travel|head|roll)\s+(?:to|over\s+to|toward|towards)\s+(?:the\s+)?(dock|charg\w+\s+dock|charging\s+station|charger|bay)\w*`,
      String.raw`(navigate|go|drive|head)\s+(?:to)\s+(?:waypoint\s+)?(-?\d+(?:\.\d+)?)\s*(?:[, ])\s*(-?\d+(?:\.\d+)?)`,
      String.raw`(go|approach|walk)\s+(?:to\s+)?(?:the\s+)?(crate|pillar|human|debris|object|dock)\s*-?\s?(\d|[a-d])?`,
      String.raw`(go\s+back|return)\s+to\s+(?:the\s+)?(start|origin|home|dock)`,
    ],
    slots: (t) => {
      if (/(dock|charg|bay)/i.test(t)) return { target: 'dock' };
      const xy = t.match(/(-?\d+(?:\.\d+)?)\s*(?:,|and)\s*(-?\d+(?:\.\d+)?)/);
      if (xy) return { target: 'xy', x: parseFloat(xy[1]), y: parseFloat(xy[2]) };
      if (/(start|origin|home)/i.test(t)) return { target: 'origin' };
      const o = t.match(/(crate|pillar|human|debris|object)\s*-?\s?([a-d]|\d)/i);
      if (o) return { target: 'object', id: `${o[1].toLowerCase()}-${(o[2] ?? 'a').toLowerCase()}` };
      return { target: 'object' };
    },
  },
  {
    intent: 'robot.manipulate', weight: 0.92,
    patterns: [String.raw`(pick\s+up|grab|lift|take|place|put|set\s+down|release)\s+(?:the\s+)?(?:red|blue|green|small|large|wooden|metal)?\s*(cube|block|crate|object|item|part|box|cup|bottle)`],
    slots: (t) => ({ action: /pick|grab|lift|take/i.test(t) ? 'pick' : 'place', object: (t.match(/(cube|block|crate|object|item|part|box|cup|bottle)/i) ?? [])[0] ?? 'object' }),
  },
  {
    intent: 'robot.scan', weight: 0.88,
    patterns: [String.raw`(scan|sweep|map|look\s+around|check\s+(?:the\s+)?(?:room|area|surroundings)|360)`],
    slots: (t) => ({ turns: /two|\b2\b/.test(t) ? 2 : 1 }),
  },
  {
    intent: 'robot.emergency', weight: 0.96,
    patterns: [String.raw`(stop|halt|freeze|emergency|e-?stop|kill|cut\s+(?:power|it)|drop\s+(?:it|everything)|abort|cancel)`],
    slots: (t) => ({ estop: /e-?stop|emergency|kill|abort|halt/.test(t) }),
  },
  {
    intent: 'robot.resume', weight: 0.9,
    patterns: [String.raw`(resume|continue|carry\s+on|start\s+again|unlatch|reset|release\s+(?:the\s+)?(?:stop|brakes)|you\s+can\s+move)`],
  },
  {
    intent: 'robot.mode', weight: 0.9,
    patterns: [String.raw`(switch|set|change|go)\s+(?:to\s+)?(?:the\s+)?(auto|automatic|teleop|manual|safe|cautious)\s*(?:mode)?`],
    slots: (t) => ({
      mode: /auto/i.test(t) ? 'auto' : /tele|manual/i.test(t) ? 'teleop' : /safe|cauti/i.test(t) ? 'safe' : undefined,
    }),
  },
  {
    intent: 'robot.status', weight: 0.89,
    patterns: [
      String.raw`(status|report|diagnostic[s]?|self[-\s]?test|health|check(?:ing)?\s+(?:in\s+)?(?:on\s+)?(?:yourself|the\s+robot|systems)|condition|how\s+are\s+you\s+feeling|vitals|telemetry|battery|charge|fuel|power\s+level)`,
      String.raw`(what(?:'s|\s+is)\s+the\s+(?:current\s+)?(?:position|pose|location|heading|speed))`,
    ],
    slots: (t) => ({
      focus: /battery|charge|fuel|power/i.test(t)
        ? 'battery'
        : /position|pose|location/i.test(t)
          ? 'pose'
          : /speed|velocity/i.test(t)
            ? 'speed'
            : /temp|thermal|heat/i.test(t)
              ? 'thermal'
              : /diagnostic|self[-\s]?test|health|systems|vitals/i.test(t)
                ? 'diagnostic'
                : 'general',
    }),
  },
  {
    intent: 'robot.link', weight: 0.9,
    patterns: [String.raw`(connect|link|attach|bridge|pair)\s+(?:to\s+)?(?:the\s+)?(?:robot|bridge|rosbridge|hardware|real\s+robot)|rosbridge|websocket|disconnect`],
  },
  {
    intent: 'memory.remember', weight: 0.95,
    patterns: [String.raw`(remember|note|save|store|keep\s+in\s+mind|don't\s+forget)\s+(?:that\s+)?(.{2,120})`],
    slots: (_t, raw) => ({
      fact: raw
        .replace(/^.*?(?:remember|note|save|store|keep\s+in\s+mind|don'?t\s+forget)\s+(?:that\s+)?/i, '')
        .replace(/[.\s]+$/, '')
        .trim(),
    }),
  },
  {
    intent: 'memory.recall', weight: 0.93,
    patterns: [String.raw`(what\s+do\s+you\s+(?:remember|know)|recall|list\s+(?:your\s+|the\s+)?(?:notes|memories|facts)|do\s+you\s+remember)`],
  },
  {
    intent: 'memory.forget', weight: 0.94,
    patterns: [String.raw`(forget)\s+(everything|all|it|that|(?:note|memory)\s*\d+|.+)`],
    slots: (t, raw) => ({ scope: /everything|all/i.test(t) ? 'all' : raw.replace(/^forget\s+/i, '').replace(/[.\s]+$/, '').trim() }),
  },
  {
    intent: 'assistant.settings', weight: 0.9,
    patterns: [String.raw`(settings|preferences|configure|config|api\s+key|model|endpoint|connect\s+llm|language\s+model|openai|voice|volume|wake\s*word|theme|accent)`],
  },
  {
    intent: 'assistant.help', weight: 0.9,
    patterns: [String.raw`(help|what\s+can\s+you\s+do|commands|capabilities|features|how\s+do\s+i\s+use|guide|tutorial|show\s+me\s+examples)`],
  },
  {
    intent: 'assistant.time', weight: 0.9,
    patterns: [String.raw`(what(?:'s|\s+is)?\s+the\s+time|current\s+time|time\s+is\s+it|what(?:'s|\s+is)?\s+(?:today'?s\s+)?date|what\s+day\s+is\s+it|how\s+long\s+have\s+you\s+been\s+up)`],
  },
  {
    intent: 'math.calc', weight: 0.95,
    patterns: [String.raw`^(?:calculate\s+|compute\s+|solve\s+|what(?:'s|\s+is)\s+|how\s+much\s+is\s+)?[-+(]?\s*\d[\d\s.+\-*/^%()]{1,40}$`],
  },
  {
    intent: 'knowledge.ask', weight: 0.55,
    patterns: [
      String.raw`(what|why|how|when|where|who|explain|define|describe|tell\s+me\s+about|difference\s+between|meaning\s+of)\b.{2,200}`,
    ],
  },
  {
    intent: 'assistant.identity', weight: 0.93,
    patterns: [String.raw`(who\s+are\s+you|what\s+are\s+you|your\s+name|are\s+you\s+(?:jarvis|real|alive|conscious|an?\s+ai)|introduce\s+yourself)`,
    ],
  },
  {
    intent: 'assistant.greeting', weight: 0.92,
    patterns: [String.raw`^(hi|hey|hello|yo|good\s+(morning|afternoon|evening|day)|greetings|jarvis|yes\s+jarvis|online\??)\b`],
  },
  {
    intent: 'assistant.thanks', weight: 0.92,
    patterns: [String.raw`(thank(?:s| you)|much\s+appreciated|good\s+(job|work)|well\s+done|nice\s+work|brilliant|awesome)`],
  },
  {
    intent: 'routine.morning', weight: 0.95,
    patterns: [String.raw`(morning\s+(?:routine|protocol|check)|run\s+(?:the\s+)?morning|start\s+(?:the\s+)?(?:day|sequence)|pre[-\s]?flight)`],
  },
  {
    intent: 'routine.patrol', weight: 0.95,
    patterns: [String.raw`(patrol|perimeter|sweep\s+the\s+(?:floor|lab|area)|security\s+(?:sweep|round)|routine\s+check)`],
  },
  {
    intent: 'assistant.joke', weight: 0.93,
    patterns: [String.raw`(joke|make\s+me\s+laugh|something\s+funny|witticism)`],
  },
];

function jointKey(raw: string): string {
  const r = normalize(raw);
  if (/base|pan|torso/.test(r)) return 'base_pan';
  if (/shoulder/.test(r)) return 'shoulder';
  if (/elbow/.test(r)) return 'elbow';
  if (/roll/.test(r)) return 'wrist_roll';
  if (/wrist|pitch/.test(r)) return 'wrist_pitch';
  if (/grip|jaw|hand|finger/.test(r)) return 'gripper';
  return 'shoulder';
}

export const allPatterns: string[] = RULES.flatMap((r) => r.patterns);

function score(pattern: string, text: string, weight: number): number | null {
  const re = new RegExp(pattern, 'i');
  const m = text.match(re);
  if (!m) return null;
  // Weight carries specificity; coverage only rewards an utterance that is
  // mostly the command itself ("drive forward one meter" > "and then drive").
  const coverage = (m[0]?.length ?? 0) / Math.max(8, text.length);
  return Math.min(0.99, weight + coverage * 0.06);
}

export function matchIntent(input: string): Match | null {
  const raw = stripWake(input).trim();
  const text = normalize(raw);
  if (!text) return null;
  let best: Match | null = null;
  for (const rule of RULES) {
    for (const p of rule.patterns) {
      const s = score(p, text, rule.weight ?? 0.8);
      if (s === null) continue;
      if (!best || s > best.confidence) {
        best = { intent: rule.intent, slots: rule.slots ? rule.slots(text, raw) : {}, confidence: s };
      }
    }
  }
  return best;
}

export function stripWake(input: string) {
  return input.replace(/^(?:ok|hey|hi|yo|yes)?[\s,.!?]*(?:jarvis|jervis|java\s+is|harvest|service)[\s,.!?]*/i, '');
}

export const INTENT_EXAMPLES: Array<{ intent: string; say: string }> = [
  { intent: 'robot.status', say: 'Status report, please.' },
  { intent: 'robot.joint.set', say: 'Move the shoulder to forty-five degrees.' },
  { intent: 'robot.pose', say: 'Assume the wave pose.' },
  { intent: 'robot.drive', say: 'Drive forward one meter, slowly.' },
  { intent: 'robot.navigate', say: 'Navigate to the charging dock.' },
  { intent: 'robot.scan', say: 'Scan the room, full sweep.' },
  { intent: 'robot.emergency', say: 'Stop! E-stop.' },
  { intent: 'memory.remember', say: "Remember that the crate labels face outward." },
  { intent: 'routine.patrol', say: 'Run the patrol routine.' },
  { intent: 'knowledge.ask', say: 'Explain inverse kinematics.' },
  { intent: 'assistant.time', say: "What's the time?" },
  { intent: 'math.calc', say: 'Compute 12 * 8 + 5 % 3.' },
];
