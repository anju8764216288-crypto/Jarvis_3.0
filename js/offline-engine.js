/**
 * J.A.R.V.I.S. 3.0 — Local Offline Tool Engine (Tier 4).
 * Zero dead-ends: safe math evaluation (no eval!), unit conversions, timers,
 * date/time & countdowns, natural-language notes/tasks/memories, and
 * 6-module offline Course Studio generator.
 */

// ---- Safe Recursive-Descent Math Evaluator (zero eval / Function) -------
const MATH_FUNCS = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  sin: (x) => Math.sin((x * Math.PI) / 180),
  cos: (x) => Math.cos((x * Math.PI) / 180),
  tan: (x) => Math.tan((x * Math.PI) / 180),
  log: Math.log10,
  ln: Math.log,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
};

function tokenizeMath(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) num += expr[i++];
      if ((num.match(/\./g) || []).length > 1) return null;
      tokens.push({ type: 'num', value: parseFloat(num) });
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let id = '';
      while (i < expr.length && /[a-zA-Z]/.test(expr[i])) id += expr[i++];
      tokens.push({ type: 'id', value: id.toLowerCase() });
      continue;
    }
    if ('+-*/^%()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    return null;
  }
  return tokens;
}

export function safeEvaluateMath(rawExpr) {
  let expr = String(rawExpr || '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/,/g, '')
    .trim();

  // Percentage phrase: "15% of 240"
  const pctMatch = expr.match(/^(-?\d+(?:\.\d+)?)\s*%\s*of\s*(-?\d+(?:\.\d+)?)$/i);
  if (pctMatch) {
    const pct = parseFloat(pctMatch[1]);
    const base = parseFloat(pctMatch[2]);
    return (pct / 100) * base;
  }

  const tokens = tokenizeMath(expr);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parsePrimary() {
    const t = peek();
    if (!t) throw new Error('Unexpected end');
    if (t.type === 'num') {
      consume();
      return t.value;
    }
    if (t.type === 'id') {
      consume();
      if (t.value === 'pi') return Math.PI;
      if (t.value === 'e') return Math.E;
      if (MATH_FUNCS[t.value] && peek()?.value === '(') {
        consume();
        const arg = parseExpr();
        if (consume()?.value !== ')') throw new Error('Missing )');
        return MATH_FUNCS[t.value](arg);
      }
      throw new Error('Unknown identifier');
    }
    if (t.type === 'op' && t.value === '(') {
      consume();
      const val = parseExpr();
      if (consume()?.value !== ')') throw new Error('Missing )');
      return val;
    }
    if (t.type === 'op' && t.value === '-') {
      consume();
      return -parsePrimary();
    }
    if (t.type === 'op' && t.value === '+') {
      consume();
      return parsePrimary();
    }
    throw new Error('Unexpected token');
  }

  function parsePower() {
    let base = parsePrimary();
    if (peek()?.type === 'op' && peek().value === '^') {
      consume();
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseTerm() {
    let val = parsePower();
    while (peek()?.type === 'op' && '*/%'.includes(peek().value)) {
      const op = consume().value;
      const right = parsePower();
      if (op === '*') val *= right;
      else if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        val /= right;
      } else val %= right;
    }
    return val;
  }

  function parseExpr() {
    let val = parseTerm();
    while (peek()?.type === 'op' && '+-'.includes(peek().value)) {
      const op = consume().value;
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  }

  try {
    const result = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(result)) return null;
    return Math.abs(result - Math.round(result)) < 1e-10
      ? Math.round(result)
      : Number(result.toFixed(6));
  } catch {
    return null;
  }
}

// ---- Unit Conversion -----------------------------------------------------
const UNIT_GROUPS = {
  length: {
    base: 'm',
    units: {
      m: 1, meter: 1, meters: 1, metre: 1, metres: 1,
      km: 1000, kilometer: 1000, kilometers: 1000, kilometre: 1000,
      cm: 0.01, centimeter: 0.01, centimeters: 0.01,
      mm: 0.001, millimeter: 0.001, millimeters: 0.001,
      mi: 1609.344, mile: 1609.344, miles: 1609.344,
      ft: 0.3048, foot: 0.3048, feet: 0.3048,
      in: 0.0254, inch: 0.0254, inches: 0.0254,
      yd: 0.9144, yard: 0.9144, yards: 0.9144,
    },
  },
  mass: {
    base: 'kg',
    units: {
      kg: 1, kilogram: 1, kilograms: 1, kilo: 1, kilos: 1,
      g: 0.001, gram: 0.001, grams: 0.001,
      mg: 0.000001, milligram: 0.000001,
      lb: 0.45359237, lbs: 0.45359237, pound: 0.45359237, pounds: 0.45359237,
      oz: 0.028349523, ounce: 0.028349523, ounces: 0.028349523,
    },
  },
  volume: {
    base: 'l',
    units: {
      l: 1, liter: 1, liters: 1, litre: 1, litres: 1,
      ml: 0.001, milliliter: 0.001, milliliters: 0.001,
      gal: 3.785411784, gallon: 3.785411784, gallons: 3.785411784,
      cup: 0.2365882365, cups: 0.2365882365,
    },
  },
  data: {
    base: 'mb',
    units: {
      b: 1 / (1024 * 1024), byte: 1 / (1024 * 1024), bytes: 1 / (1024 * 1024),
      kb: 1 / 1024, mb: 1, gb: 1024, tb: 1024 * 1024,
    },
  },
  speed: {
    base: 'kmh',
    units: {
      kmh: 1, kph: 1,
      mph: 1.609344,
      ms: 3.6,
      knots: 1.852, knot: 1.852,
    },
  },
  time: {
    base: 's',
    units: {
      s: 1, sec: 1, secs: 1, second: 1, seconds: 1,
      min: 60, mins: 60, minute: 60, minutes: 60,
      h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600,
      day: 86400, days: 86400,
    },
  },
};

function convertUnits(text) {
  const m = text.match(
    /(?:convert\s+)?(-?\d+(?:\.\d+)?)\s*(°?[a-z/]+)\s+(?:to|in|into)\s+(°?[a-z/]+)/i
  );
  if (!m) return null;
  const val = parseFloat(m[1]);
  const fromRaw = m[2].toLowerCase().replace(/\//g, '').replace('°', '');
  const toRaw = m[3].toLowerCase().replace(/\//g, '').replace('°', '');

  // Temperature special cases
  const tempAliases = {
    c: 'c', celsius: 'c', centigrade: 'c',
    f: 'f', fahrenheit: 'f',
    k: 'k', kelvin: 'k',
  };
  if (tempAliases[fromRaw] && tempAliases[toRaw]) {
    const f = tempAliases[fromRaw];
    const t = tempAliases[toRaw];
    let celsius = val;
    if (f === 'f') celsius = ((val - 32) * 5) / 9;
    else if (f === 'k') celsius = val - 273.15;
    let out = celsius;
    if (t === 'f') out = (celsius * 9) / 5 + 32;
    else if (t === 'k') out = celsius + 273.15;
    const rounded = Number(out.toFixed(2));
    return `**${val} ${fromRaw.toUpperCase()}** = **${rounded} ${toRaw.toUpperCase()}**`;
  }

  for (const group of Object.values(UNIT_GROUPS)) {
    if (fromRaw in group.units && toRaw in group.units) {
      const baseVal = val * group.units[fromRaw];
      const out = baseVal / group.units[toRaw];
      const rounded = Math.abs(out) < 0.01 ? out.toPrecision(4) : Number(out.toFixed(4));
      return `**${val} ${m[2]}** = **${rounded} ${m[3]}**`;
    }
  }
  return null;
}

// ---- Course Studio Generator (upgraded from repo's course_gen.py) --------
export function generateOfflineCourse(topicInput) {
  const stop =
    /\b(create|make|generate|give me|build|a|an|the|me|course|roadmap|tutorial|curriculum|syllabus|on|for|about|to learn|learn)\b/gi;
  const cleaned = String(topicInput || '')
    .replace(stop, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const topic = (cleaned || 'Personal Productivity')
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

  return {
    title: `${topic} — 6-Module Mastery Roadmap`,
    topic,
    level: 'Beginner → Applied',
    estimatedHours: 18,
    modules: [
      {
        title: `Module 1 · Foundations of ${topic}`,
        hours: 2,
        summary: `Core vocabulary, why ${topic} matters, mental models, and environment setup.`,
        exercise: `Write a one-page cheat sheet defining the 5 most important concepts in ${topic}.`,
      },
      {
        title: `Module 2 · Core Mechanics & Principles`,
        hours: 3,
        summary: `Deep dive into how the fundamental building blocks of ${topic} fit together.`,
        exercise: `Solve 5 focused starter drills covering each core principle of ${topic}.`,
      },
      {
        title: `Module 3 · Guided Hands-On Practice`,
        hours: 3,
        summary: `Move from theory to execution with repeatable workflows and small exercises.`,
        exercise: `Complete a mini-lab applying ${topic} to a realistic everyday problem.`,
      },
      {
        title: `Module 4 · Intermediate Patterns & Best Practices`,
        hours: 3,
        summary: `Common pitfalls, optimization strategies, debugging habits, and proven patterns.`,
        exercise: `Review an earlier attempt and refactor it using 3 best practices.`,
      },
      {
        title: `Module 5 · Real-World Capstone Project`,
        hours: 4,
        summary: `Plan, build, test, and document a complete portfolio-ready ${topic} project.`,
        exercise: `Ship your capstone and summarize the key design trade-offs in Markdown.`,
      },
      {
        title: `Module 6 · Advanced Topics & Next Steps`,
        hours: 3,
        summary: `Scaling mastery, staying sharp, reviewing weak areas, and planning the next milestone.`,
        exercise: `Teach one core concept of ${topic} in your own words inside Notes & Tasks.`,
      },
    ],
  };
}

export function formatCourseMarkdown(course) {
  const lines = [
    `### ${course.title}`,
    `*${course.level} · ~${course.estimatedHours} hrs · Generated offline*`,
    '',
  ];
  course.modules.forEach((m, idx) => {
    lines.push(`${idx + 1}. **${m.title}** (${m.hours}h) — ${m.summary}`);
    lines.push(`   - *Practice:* ${m.exercise}`);
  });
  return lines.join('\n');
}

// ---- Timer parsing -------------------------------------------------------
function parseTimer(text) {
  const m = text.match(
    /(?:set\s+(?:a\s+)?)?timer\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(sec(?:ond)?s?|min(?:ute)?s?|h(?:our|r)?s?)(?:\s+(?:(?:called|named|for)\s+)?(.+))?$/i
  );
  if (!m) return null;
  const amount = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  let seconds = amount;
  if (unit.startsWith('min')) seconds = amount * 60;
  else if (unit.startsWith('h')) seconds = amount * 3600;
  seconds = Math.round(seconds);
  if (seconds <= 0 || seconds > 86400 * 7) return null;
  return { seconds, label: (m[3] || `${amount} ${m[2]}`).trim() };
}

// ---- Main Offline Tool Dispatcher ---------------------------------------
/**
 * Returns { handled: true, reply, action? } when a deterministic local tool
 * should answer immediately, or null to let Ollama / Cloud / RAG handle it.
 */
export function tryLocalTool(rawText, store) {
  const text = String(rawText || '').trim();
  const lower = text.toLowerCase();

  // 1. Small talk & help
  if (/^(help|commands|what can you do)\??$/.test(lower)) {
    return {
      handled: true,
      tierLabel: 'Offline Engine',
      reply: [
        'Here is what works **100% offline** anytime:',
        '- **Local AI (Ollama):** Configure your URL in **Parameters** for unlimited local chat + RAG.',
        '- **PDF & Notes Chat:** Upload PDFs in **Knowledge Vault**, then toggle **Vault** on in the composer.',
        '- **Math:** `24 * (15 + 3)`, `15% of 240`, `sqrt(144)`',
        '- **Units:** `convert 10 km to miles`, `72 f to c`, `2.5 gb to mb`',
        '- **Timers:** `set a timer for 5 minutes tea`',
        '- **Date / Time:** `what time is it`, `days until Dec 31`',
        '- **Notes / Tasks / Memory:** `take a note buy milk`, `read my notes`, `remember that my dog is Max`',
        '- **Courses:** `create a course on Python`',
      ].join('\n'),
    };
  }

  // 2. Unit conversion
  const conv = convertUnits(text);
  if (conv) {
    return { handled: true, tierLabel: 'Offline Unit Tool', reply: conv };
  }

  // 3. Explicit math expression
  const mathCandidate = text
    .replace(/^(?:what is|calculate|compute|solve|eval)\s+/i, '')
    .replace(/\?$/, '')
    .trim();
  if (
    /^[\d\s+\-*/^%().×÷−,]+$/.test(mathCandidate) ||
    /^\d+(?:\.\d+)?\s*%\s*of\s*\d+(?:\.\d+)?$/i.test(mathCandidate) ||
    /^(sqrt|abs|sin|cos|tan|log|ln|round|floor|ceil)\s*\(/i.test(mathCandidate)
  ) {
    if (/[+\-*/^%()×÷−]|of\b|^(sqrt|abs|sin|cos|tan|log|ln|round|floor|ceil)/i.test(mathCandidate)) {
      const val = safeEvaluateMath(mathCandidate);
      if (val !== null) {
        return {
          handled: true,
          tierLabel: 'Offline Math Tool',
          reply: `\`${mathCandidate}\` = **${val}**`,
        };
      }
    }
  }

  // 4. Timers
  const timer = parseTimer(text);
  if (timer) {
    store.addTimer(timer.label, timer.seconds);
    const mins = Math.floor(timer.seconds / 60);
    const secs = timer.seconds % 60;
    const pretty = mins > 0 ? `${mins}m ${secs > 0 ? `${secs}s` : ''}`.trim() : `${secs}s`;
    return {
      handled: true,
      tierLabel: 'Offline Timer',
      reply: `Timer **${timer.label}** started for **${pretty}**. You will see the live countdown above the composer.`,
    };
  }

  // 5. Clock, date, countdown
  if (/\b(what time is it|current time|time now)\b/.test(lower)) {
    const now = new Date();
    return {
      handled: true,
      tierLabel: 'Offline Clock',
      reply: `It is **${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}**.`,
    };
  }
  if (/\b(what is today'?s date|today'?s date|what day is it|current date)\b/.test(lower)) {
    const now = new Date();
    return {
      handled: true,
      tierLabel: 'Offline Clock',
      reply: `Today is **${now.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}**.`,
    };
  }
  const cdMatch = text.match(/\bdays (?:until|left until|to)\s+(.+?)\??$/i);
  if (cdMatch) {
    const targetRaw = cdMatch[1].trim();
    const now = new Date();
    let target = new Date(targetRaw);
    if (Number.isNaN(target.getTime())) {
      target = new Date(`${targetRaw} ${now.getFullYear()}`);
    }
    if (!Number.isNaN(target.getTime())) {
      if (target < now && !/\b\d{4}\b/.test(targetRaw)) {
        target.setFullYear(now.getFullYear() + 1);
      }
      const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const startTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate());
      const days = Math.round((startTarget - startToday) / 86400000);
      return {
        handled: true,
        tierLabel: 'Offline Date Tool',
        reply:
          days >= 0
            ? `**${days} day${days === 1 ? '' : 's'}** until **${startTarget.toDateString()}**.`
            : `**${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'}** since **${startTarget.toDateString()}**.`,
      };
    }
  }

  // 6. Notes & Reminders
  if (/\b(read|show|list)\s+(?:my\s+)?notes\b/.test(lower)) {
    if (store.notes.length === 0) {
      return { handled: true, tierLabel: 'Offline Notes', reply: 'You have no saved notes yet.' };
    }
    const items = store.notes.slice(0, 8).map((n) => `- **${n.title}:** ${n.content}`);
    return {
      handled: true,
      tierLabel: 'Offline Notes',
      reply: `Your latest notes (${store.notes.length} total):\n${items.join('\n')}`,
    };
  }
  const noteMatch = text.match(/^(?:take a note|add note|save note|note down|note:)\s+(.+)$/i);
  if (noteMatch) {
    const content = noteMatch[1].trim();
    const note = store.addNote(content);
    return {
      handled: true,
      tierLabel: 'Offline Notes',
      reply: `Saved note **${note.title}** and synced it to your Knowledge Vault.`,
    };
  }
  const remindMatch = text.match(/^(?:remind me to|add task|todo:|task:)\s+(.+)$/i);
  if (remindMatch) {
    const task = store.addTask(remindMatch[1].trim());
    return {
      handled: true,
      tierLabel: 'Offline Tasks',
      reply: `Added task: **${task.text}**. Check **Notes & Tasks** to track completion.`,
    };
  }

  // 7. Memory Bank quick save
  const memMatch = text.match(/^remember (?:that\s+)?(.+?)(?:\s+(?:is|=)\s+(.+))?$/i);
  if (memMatch && memMatch[1]) {
    const key = memMatch[2] ? memMatch[1].trim() : `Fact ${store.memories.length + 1}`;
    const value = memMatch[2] ? memMatch[2].trim() : memMatch[1].trim();
    store.addMemory(key, value, 'Personal');
    return {
      handled: true,
      tierLabel: 'Memory Bank',
      reply: `Stored in Memory Bank & Knowledge Vault: **${key}** → ${value}`,
    };
  }

  // 8. Course Studio offline generator
  if (/\b(create|make|build|generate)\s+(?:a\s+)?(?:course|roadmap|curriculum|syllabus)\b/i.test(lower)) {
    const course = generateOfflineCourse(text);
    store.addCourse(course);
    return {
      handled: true,
      tierLabel: 'Course Studio (Offline)',
      reply: `${formatCourseMarkdown(course)}\n\n*Saved to **Course Studio** for progress tracking and Markdown export.*`,
    };
  }

  return null;
}

export function offlineFallbackReply(query, selectedEngine = 'ollama') {
  const engineHint =
    selectedEngine === 'webgpu'
      ? '- Switch to **Browser AI** and click **Load Model** (one-time ~90 MB download, runs 100% inside this tab forever).'
      : '- Start **Local Ollama** (`http://localhost:11434`) on your PC, **or** switch the engine toggle above to **Browser AI** to run SmolLM2 right in this tab with zero server.';
  return [
    `No AI engine is ready right now to answer: *"${query}"*.`,
    '',
    '**Zero-API Offline Options:**',
    engineHint,
    '- Upload PDFs in **Knowledge Vault** for cited offline excerpts even with no AI model loaded.',
    '- Type `help` for built-in math, unit conversions, timers, notes, tasks, and courses.',
  ].join('\n');
}
