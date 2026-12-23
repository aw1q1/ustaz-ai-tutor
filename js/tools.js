// Function declarations the tutor can call, and their dispatch to the whiteboard.

const S = (description) => ({ type: 'STRING', description });
const NB = 'NON_BLOCKING';

export const BOARD_TOOLS = [
  {
    name: 'board_title',
    description: 'Write a big heading on the whiteboard when starting a new topic or sub-topic.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: { text: S('Heading, usually the English topic name'), subtitle: S('Optional short subtitle') },
      required: ['text'],
    },
  },
  {
    name: 'write_text',
    description:
      'Write short notes / key points on the board. Supports Markdown (bullets, **bold**, `code`, $math$). Keep it short: key points, not paragraphs.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: {
        text: S('Markdown text. Technical terms in English.'),
        style: { type: 'STRING', enum: ['normal', 'key', 'note', 'warning', 'example'], description: 'key = important idea box' },
        color: { type: 'STRING', enum: ['blue', 'red', 'green', 'purple', 'orange', 'black'] },
      },
      required: ['text'],
    },
  },
  {
    name: 'add_term',
    description: 'Write a technical term card on the board (English term + short Arabic meaning). Call for every new term you introduce.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: {
        term_en: S('The term exactly as in the course material, in English'),
        meaning_ar: S('Very short meaning in Egyptian Arabic'),
        example: S('Optional tiny example'),
      },
      required: ['term_en', 'meaning_ar'],
    },
  },
  {
    name: 'show_steps',
    description: 'Show an ordered list of steps (algorithm, process, procedure). Steps appear one by one.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: { title: S('Optional title'), steps: { type: 'ARRAY', items: { type: 'STRING' } } },
      required: ['steps'],
    },
  },
  {
    name: 'show_table',
    description: 'Show a comparison or data table on the board.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: {
        title: S('Optional title'),
        headers: { type: 'ARRAY', items: { type: 'STRING' } },
        rows: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'STRING' } } },
      },
      required: ['headers', 'rows'],
    },
  },
  {
    name: 'draw_diagram',
    description:
      'Draw a diagram with Mermaid syntax: flowchart (graph TD), classDiagram, sequenceDiagram, erDiagram, stateDiagram-v2, mindmap, timeline. Use for relationships, hierarchies, flows, architectures. Keep labels short; put labels with spaces or symbols in double quotes.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: { mermaid_code: S('Valid Mermaid code, no ``` fences'), title: S('Optional title') },
      required: ['mermaid_code'],
    },
  },
  {
    name: 'show_code',
    description: 'Show a code snippet on the board with syntax highlighting.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: { language: S('e.g. java, python, sql, cpp, javascript'), code: S('The code'), caption: S('Optional caption') },
      required: ['code'],
    },
  },
  {
    name: 'show_equation',
    description: 'Show a math formula (LaTeX) on the board.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: { latex: S('LaTeX, without $ delimiters'), caption: S('Optional caption') },
      required: ['latex'],
    },
  },
  {
    name: 'draw_sketch',
    description:
      'Free drawing as a complete inline SVG (shapes, arrows, labels) when Mermaid cannot express it, e.g. memory boxes, geometry, arrays, stacks, pointers, overlapping sets. The board is DARK GREEN and you draw with chalk: use only light strokes (#F4F1E6 white, #F7D560 yellow, #FF9B85 coral, #9BD6F5 blue, #A9E5B4 green), fill="none" or a very low fill-opacity, light text, and never a background rectangle. Use a viewBox about 700 wide, stroke-width 3, font-size >= 18, and keep labels from overlapping.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: { svg: S('Complete <svg ...>...</svg> markup'), caption: S('Optional caption') },
      required: ['svg'],
    },
  },
  {
    name: 'show_source_page',
    description:
      'Show an original page/slide from the uploaded material on the board (and you will see its image). Use when you refer to a specific slide or a figure in the material.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: { file_name: S('Exact file name from the material list'), page: { type: 'INTEGER', description: 'Page or slide number' } },
      required: ['file_name', 'page'],
    },
  },
  {
    name: 'highlight',
    description: 'Highlight an existing board item (ids like b3 are returned by every board call) and optionally add a small note to it.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: { item_id: S('Board item id, e.g. b3'), note: S('Optional short note') },
      required: ['item_id'],
    },
  },
  {
    name: 'quiz_question',
    description:
      'Put a multiple-choice question on the board for the student to click. After calling it, ask the question aloud and wait; you will receive the student\'s choice.',
    behavior: NB,
    parameters: {
      type: 'OBJECT',
      properties: {
        question: S('The question'),
        options: { type: 'ARRAY', items: { type: 'STRING' } },
        correct_index: { type: 'INTEGER', description: '0-based index of the correct option' },
        explanation: S('Short explanation shown after answering'),
      },
      required: ['question', 'options', 'correct_index'],
    },
  },
  {
    name: 'clear_board',
    description: 'Start a fresh board page when moving to a new big topic (the old page is kept in history).',
    behavior: NB,
    parameters: { type: 'OBJECT', properties: {} },
  },
];

export const SEARCH_TOOL = {
  name: 'search_material',
  description:
    'Search the uploaded course material and get the most relevant passages with file and page numbers. Use it before answering any detailed question if the needed part is not already in your instructions. Query with the key English terms from the material.',
  behavior: 'BLOCKING',
  parameters: {
    type: 'OBJECT',
    properties: { query: S('Search keywords (English technical terms work best)') },
    required: ['query'],
  },
};

/**
 * With a thinking level set, gemini-live-1 accepts only NON_BLOCKING functions
 * and rejects response scheduling, so the search tool cannot pause the voice.
 */
export function toolDeclarations({ thinking = '' } = {}) {
  const search = thinking ? { ...SEARCH_TOOL, behavior: NB } : SEARCH_TOOL;
  return [{ functionDeclarations: [...BOARD_TOOLS, search] }];
}

/**
 * Runs one function call. Returns { response, scheduling, image? }.
 * ctx: { board, search(query) }
 */
export async function runTool(fc, ctx) {
  const a = fc.args || {};
  const b = ctx.board;
  try {
    switch (fc.name) {
      case 'board_title':
        return ok(b.title(a));
      case 'write_text':
        return ok(await b.text(a));
      case 'add_term':
        return ok(b.term(a));
      case 'show_steps':
        return ok(await b.steps(a));
      case 'show_table':
        return ok(await b.table(a));
      case 'draw_diagram': {
        const r = await b.diagram(a);
        return { response: r, scheduling: r.ok ? 'SILENT' : 'WHEN_IDLE' };
      }
      case 'show_code':
        return ok(await b.code(a));
      case 'show_equation':
        return ok(await b.equation(a));
      case 'draw_sketch': {
        const r = await b.sketch(a);
        return { response: r, scheduling: r.ok ? 'SILENT' : 'WHEN_IDLE' };
      }
      case 'show_source_page': {
        const r = await b.sourcePage(a);
        const image = r.image;
        delete r.image;
        return { response: r, scheduling: r.ok ? 'SILENT' : 'WHEN_IDLE', image };
      }
      case 'highlight':
        return ok(b.highlight(a));
      case 'quiz_question':
        return ok(b.quiz(a));
      case 'clear_board':
        return ok(b.clear());
      case 'search_material': {
        const results = ctx.search(String(a.query || ''));
        return {
          response: results.length
            ? { results }
            : { results: [], note: 'Nothing found in the material for this query. Tell the student it is not in the material.' },
        };
      }
      default:
        return { response: { ok: false, error: `Unknown function ${fc.name}` }, scheduling: 'SILENT' };
    }
  } catch (e) {
    console.error('tool error', fc, e);
    return { response: { ok: false, error: String(e?.message || e) }, scheduling: 'WHEN_IDLE' };
  }
}

function ok(r) {
  return { response: r, scheduling: 'SILENT' };
}

/** Human-friendly label for the activity log. */
export function toolLabel(fc) {
  const a = fc.args || {};
  const map = {
    board_title: `بيكتب العنوان: ${a.text || ''}`,
    write_text: 'بيكتب ملاحظة',
    add_term: `مصطلح جديد: ${a.term_en || ''}`,
    show_steps: 'بيكتب الخطوات',
    show_table: 'بيرسم جدول',
    draw_diagram: 'بيرسم diagram',
    show_code: 'بيكتب كود',
    show_equation: 'بيكتب معادلة',
    draw_sketch: 'بيرسم',
    show_source_page: `بيفتح ${a.file_name || ''} ص ${a.page || ''}`,
    highlight: 'بيشاور على حاجة على السبورة',
    quiz_question: 'بيسألك سؤال',
    clear_board: 'بيمسح السبورة',
    search_material: `بيدوّر في ملفاتك: ${a.query || ''}`,
  };
  return map[fc.name] || fc.name;
}
