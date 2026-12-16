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
function appendInline(parent, text) {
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
                parent.append(createMaths(text.slice(index + 1, end), false));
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
                appendInline(element, text.slice(index + mark.length, end));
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

// A paragraph made of one or more lines, with the line breaks kept.
function createParagraph(lines) {
    const paragraph = document.createElement('p');

    lines.forEach((line, index) => {
        if (index > 0) {
            paragraph.append(document.createElement('br'));
        }

        appendInline(paragraph, line);
    });

    return paragraph;
}

function createList(type, items, firstNumber) {
    const list = document.createElement(type);

    if (type === 'ol' && firstNumber !== 1) {
        list.start = firstNumber;
    }

    items.forEach((itemText) => {
        const item = document.createElement('li');
        appendInline(item, itemText);
        list.append(item);
    });

    return list;
}

// Reads a $$ block starting at line `start`. Returns { tex, nextLine } or null when it never closes,
// in which case the lines are treated as ordinary text.
function readDisplayMaths(lines, start) {
    const first = lines[start].trim();

    // $$ x^2 $$ on one line.
    if (first.length > 4 && first.endsWith('$$')) {
        return { tex: first.slice(2, -2).trim(), nextLine: start + 1 };
    }

    const parts = [first.slice(2)];

    for (let index = start + 1; index < lines.length; index += 1) {
        const line = lines[index].trim();

        if (line.endsWith('$$')) {
            parts.push(line.slice(0, -2));
            return { tex: parts.join('\n').trim(), nextLine: index + 1 };
        }

        parts.push(line);
    }

    return null;
}

// Collects the lines of one list (bullet or numbered) from `start`, stopping at the first line that isn't an item.
function readListItems(lines, start, pattern, textGroup) {
    const items = [];
    let index = start;

    while (index < lines.length) {
        const match = lines[index].match(pattern);

        if (!match) {
            break;
        }

        items.push(match[textGroup]);
        index += 1;
    }

    return { items, nextLine: index };
}

// The whole of a lesson's notes as one element, ready to put on the page.
// Headings are h3 and h4, because the page already has the lesson (h1) and the section (h2).
function formatNotes(noteText) {
    const container = document.createElement('div');
    container.className = 'notes-formatted';

    const lines = String(noteText ?? '').replace(/\r\n?/g, '\n').split('\n');
    const trimmedLines = lines.map((line) => line.trim());
    let paragraphLines = [];

    function closeParagraph() {
        if (paragraphLines.length > 0) {
            container.append(createParagraph(paragraphLines));
            paragraphLines = [];
        }
    }

    let index = 0;

    while (index < lines.length) {
        const line = lines[index];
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
            appendInline(element, heading[2]);
            container.append(element);
            index += 1;
            continue;
        }

        if (trimmed.startsWith('$$')) {
            const block = readDisplayMaths(lines, index);

            if (block && block.tex !== '') {
                closeParagraph();
                container.append(createMaths(block.tex, true));
                index = block.nextLine;
                continue;
            }
        }

        if (BULLET_PATTERN.test(trimmed)) {
            closeParagraph();
            const list = readListItems(trimmedLines, index, BULLET_PATTERN, 1);
            container.append(createList('ul', list.items, 1));
            index = list.nextLine;
            continue;
        }

        const numbered = trimmed.match(NUMBERED_PATTERN);

        if (numbered) {
            closeParagraph();
            const list = readListItems(trimmedLines, index, NUMBERED_PATTERN, 2);
            container.append(createList('ol', list.items, Number(numbered[1])));
            index = list.nextLine;
            continue;
        }

        paragraphLines.push(line);
        index += 1;
    }

    closeParagraph();
    return container;
}