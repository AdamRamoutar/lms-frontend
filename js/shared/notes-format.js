// Turns a lesson's notes into formatted elements. Notes are stored as plain text with a few simple marks, and every
// element here is built with createElement and textContent, so nothing a teacher types can ever run as HTML.
// The one exception is maths: the text between $ marks goes to KaTeX (our own copy in js/vendor/katex), a trusted
// library that draws it, with settings that refuse links, scripts and anything else that could reach outside the page.
//
// The marks (the editor's buttons type these):
//   # Heading            ## Smaller heading
//   - item               a bullet list (one item per line)
//   1. item              a numbered list
//   **bold**             *italic*
//   $x^2$                maths inside a line
//   $$ ... $$            maths on its own line (on one line, or with $$ on the lines before and after)
//   \$  \*  \\           a plain $, *, or \ that isn't a mark
// Anything else is a normal paragraph. A blank line starts a new paragraph, and single line breaks are kept,
// so notes written before formatting existed look the same as before.

// Limits handed to KaTeX, so one huge or looping formula can't freeze a student's page.
const KATEX_OPTIONS = {
    throwOnError: false,   // a mistake shows the formula in red instead of breaking the notes
    trust: false,          // no \href, \url, \includegraphics or anything else that reaches outside
    strict: 'ignore',
    maxSize: 10,
    maxExpand: 1000,
    output: 'htmlAndMathml' // the MathML half is what screen readers read out
};

const HEADING_PATTERN = /^(#{1,2})\s+(.+)$/;
const BULLET_PATTERN = /^-\s+(.*)$/;
const NUMBERED_PATTERN = /^(\d{1,4})[.)]\s+(.*)$/;

function canDrawMaths() {
    return typeof katex !== 'undefined';
}

// Draws one formula. If KaTeX didn't load, the formula is shown as plain text instead, so nothing is lost.
function createMaths(tex, isDisplay) {
    const element = document.createElement(isDisplay ? 'div' : 'span');
    element.className = isDisplay ? 'notes-maths notes-maths-display' : 'notes-maths';

    if (!canDrawMaths()) {
        element.textContent = tex;
        element.classList.add('is-plain');
        return element;
    }

    katex.render(tex, element, { ...KATEX_OPTIONS, displayMode: isDisplay });
    return element;
}

// Whether KaTeX can read a formula. Used by the editor's maths builder before it inserts anything.
// Without KaTeX there is nothing to check against, so the formula is accepted and the server stores it as typed.
function isReadableMaths(tex) {
    if (!canDrawMaths()) {
        return true;
    }

    try {
        katex.renderToString(tex, { ...KATEX_OPTIONS, throwOnError: true });
        return true;
    }
    catch {
        return false;
    }
}

function isLetterOrDigit(character) {
    return character !== undefined && /[\p{L}\p{N}]/u.test(character);
}

function isSpace(character) {
    return character === undefined || /\s/.test(character);
}

// Where an inline formula that opens at `start` closes, or -1. Pandoc's rule, so money isn't mistaken for maths:
// the opening $ must be followed by a non-space, and the closing $ must follow a non-space and not be followed by a
// digit. "It costs $5 and $10" stays as text; "$x^2$" is maths.
function findMathsEnd(text, start) {
    if (isSpace(text[start + 1]) || text[start + 1] === '$') {
        return -1;
    }

    for (let index = start + 1; index < text.length; index += 1) {
        if (text[index] === '\\') {
            index += 1;
            continue;
        }

        if (text[index] === '$') {
            const isValidEnd = !isSpace(text[index - 1]) && !/\d/.test(text[index + 1] ?? '');
            return isValidEnd ? index : -1;
        }
    }

    return -1;
}

// Where bold (**) or italic (*) that opens at `start` closes, or -1. The mark has to sit against the words it wraps,
// and not inside a word, so 3*4 and 5*6 stays as multiplication instead of turning "4 and 5" italic.
function findEmphasisEnd(text, start, mark) {
    const contentStart = start + mark.length;

    if (isLetterOrDigit(text[start - 1]) || isSpace(text[contentStart])) {
        return -1;
    }

    for (let index = contentStart; index < text.length; index += 1) {
        if (text[index] === '\\') {
            index += 1;
            continue;
        }

        if (text.startsWith(mark, index) && index > contentStart) {
            // For italic, a ** isn't a closing *.
            if (mark === '*' && text[index + 1] === '*') {
                index += 1;
                continue;
            }

            // In ***word*** (bold and italic), the bold closes on the last two stars, after the italic's own star.
            if (mark === '**' && text[index + 2] === '*') {
                continue;
            }

            const isValidEnd = !isSpace(text[index - 1]) && !isLetterOrDigit(text[index + mark.length]);

            if (isValidEnd) {
                return index;
            }
        }
    }

    return -1;
}

// Adds one line's words to `parent`, turning **bold**, *italic* and $maths$ into elements.
// Plain runs of text are collected and added as text nodes, which can never become HTML.
// `offset` is where this text starts in the whole notes, so each formula can record where it came from
// (the editor uses that to reopen a formula when it's clicked in the preview).
function appendInline(parent, text, offset = 0) {
    let plain = '';

    function flushPlain() {
        if (plain !== '') {
            parent.append(document.createTextNode(plain));
            plain = '';
        }
    }

    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];

        // \$ \* \\ are the characters themselves, not marks.
        if (character === '\\' && ['$', '*', '\\'].includes(text[index + 1])) {
            plain += text[index + 1];
            index += 1;
            continue;
        }

        if (character === '$') {
            const end = findMathsEnd(text, index);

            if (end !== -1) {
                flushPlain();
                const maths = createMaths(text.slice(index + 1, end), false);
                markSource(maths, offset + index, offset + end + 1);
                parent.append(maths);
                index = end;
                continue;
            }
        }

        if (character === '*') {
            const mark = text.startsWith('**', index) ? '**' : '*';
            const end = findEmphasisEnd(text, index, mark);

            if (end !== -1) {
                flushPlain();
                const element = document.createElement(mark === '**' ? 'strong' : 'em');
                appendInline(element, text.slice(index + mark.length, end), offset + index + mark.length);
                parent.append(element);
                index = end + mark.length - 1;
                continue;
            }

            // A ** that doesn't open bold is two plain stars, so both are skipped together.
            if (mark === '**') {
                plain += '**';
                index += 1;
                continue;
            }
        }

        plain += character;
    }

    flushPlain();
}

// Records which characters of the notes a formula was made from, as "from start, up to but not including end".
function markSource(element, start, end) {
    element.dataset.sourceStart = String(start);
    element.dataset.sourceEnd = String(end);
}

// A paragraph made of one or more lines, with the line breaks kept. Each line is { text, offset }.
function createParagraph(lines) {
    const paragraph = document.createElement('p');

    lines.forEach((line, index) => {
        if (index > 0) {
            paragraph.append(document.createElement('br'));
        }

        appendInline(paragraph, line.text, line.offset);
    });

    return paragraph;
}

// Each item is { text, offset }.
function createList(type, items, firstNumber) {
    const list = document.createElement(type);

    if (type === 'ol' && firstNumber !== 1) {
        list.start = firstNumber;
    }

    items.forEach((itemText) => {
        const item = document.createElement('li');
        appendInline(item, itemText.text, itemText.offset);
        list.append(item);
    });

    return list;
}

// Reads a $$ block starting at line `start`. Returns { tex, nextLine, lastLine } or null when it never closes,
// in which case the lines are treated as ordinary text.
function readDisplayMaths(trimmedLines, start) {
    const first = trimmedLines[start];

    // $$ x^2 $$ on one line.
    if (first.length > 4 && first.endsWith('$$')) {
        return { tex: first.slice(2, -2).trim(), nextLine: start + 1, lastLine: start };
    }

    const parts = [first.slice(2)];

    for (let index = start + 1; index < trimmedLines.length; index += 1) {
        const line = trimmedLines[index];

        if (line.endsWith('$$')) {
            parts.push(line.slice(0, -2));
            return { tex: parts.join('\n').trim(), nextLine: index + 1, lastLine: index };
        }

        parts.push(line);
    }

    return null;
}

// Collects the items of one list (bullet or numbered) from `start`, stopping at the first line that isn't an item.
// Each item's text is the end of its trimmed line, so where it starts in the notes is worked out from the line's end.
function readListItems(trimmedLines, start, pattern, textGroup, getTrimmedStart) {
    const items = [];
    let index = start;

    while (index < trimmedLines.length) {
        const match = trimmedLines[index].match(pattern);

        if (!match) {
            break;
        }

        const text = match[textGroup];
        items.push({ text, offset: getTrimmedStart(index) + trimmedLines[index].length - text.length });
        index += 1;
    }

    return { items, nextLine: index };
}

// The whole of a lesson's notes as one element, ready to put on the page.
// Headings are h3 and h4, because the page already has the lesson (h1) and the section (h2).
// Every formula records where it came from in the notes (data-source-start and data-source-end).
function formatNotes(noteText) {
    const container = document.createElement('div');
    container.className = 'notes-formatted';

    const text = String(noteText ?? '').replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const trimmedLines = lines.map((line) => line.trim());

    // Where each line starts in the notes, and where its trimmed text starts.
    const lineStarts = [];
    let position = 0;

    lines.forEach((line) => {
        lineStarts.push(position);
        position += line.length + 1;
    });

    const getTrimmedStart = (index) => lineStarts[index] + (lines[index].length - lines[index].trimStart().length);

    let paragraphLines = [];

    function closeParagraph() {
        if (paragraphLines.length > 0) {
            container.append(createParagraph(paragraphLines));
            paragraphLines = [];
        }
    }

    let index = 0;

    while (index < lines.length) {
        const trimmed = trimmedLines[index];

        if (trimmed === '') {
            closeParagraph();
            index += 1;
            continue;
        }

        const heading = trimmed.match(HEADING_PATTERN);

        if (heading) {
            closeParagraph();
            const element = document.createElement(heading[1].length === 1 ? 'h3' : 'h4');
            appendInline(element, heading[2], getTrimmedStart(index) + trimmed.length - heading[2].length);
            container.append(element);
            index += 1;
            continue;
        }

        if (trimmed.startsWith('$$')) {
            const block = readDisplayMaths(trimmedLines, index);

            if (block && block.tex !== '') {
                closeParagraph();
                const maths = createMaths(block.tex, true);
                markSource(maths, getTrimmedStart(index), getTrimmedStart(block.lastLine) + trimmedLines[block.lastLine].length);
                container.append(maths);
                index = block.nextLine;
                continue;
            }
        }

        if (BULLET_PATTERN.test(trimmed)) {
            closeParagraph();
            const list = readListItems(trimmedLines, index, BULLET_PATTERN, 1, getTrimmedStart);
            container.append(createList('ul', list.items, 1));
            index = list.nextLine;
            continue;
        }

        const numbered = trimmed.match(NUMBERED_PATTERN);

        if (numbered) {
            closeParagraph();
            const list = readListItems(trimmedLines, index, NUMBERED_PATTERN, 2, getTrimmedStart);
            container.append(createList('ol', list.items, Number(numbered[1])));
            index = list.nextLine;
            continue;
        }

        paragraphLines.push({ text: lines[index], offset: lineStarts[index] });
        index += 1;
    }

    closeParagraph();
    return container;
}

// A short piece of text (a quiz option) as one inline element, for places that only allow inline content, such as
// a <label>. formatNotes gives a div of paragraphs, which a label can't hold. Here bold, italic and $maths$ work as
// in the notes, line breaks are kept, and a line that is only $$ ... $$ is drawn as maths in the line. Headings and
// lists stay as the text that was typed, which is fine for options.
function formatInlineNotes(text) {
    const container = document.createElement('span');
    container.className = 'notes-formatted is-inline';

    const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');

    lines.forEach((line, index) => {
        if (index > 0) {
            container.append(document.createElement('br'));
        }

        const trimmed = line.trim();

        if (trimmed.length > 4 && trimmed.startsWith('$$') && trimmed.endsWith('$$')) {
            container.append(createMaths(trimmed.slice(2, -2).trim(), false));
            return;
        }

        appendInline(container, line);
    });

    return container;
}