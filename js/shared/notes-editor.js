// The notes editor: its toolbar, the maths builder, smart paste and the live preview.
// Everything here only ever types the same marks a teacher could type by hand (see notes-format.js), so the notes
// stay plain text. The preview uses formatNotes, the same function as the study page, so it shows exactly what
// students will see. Needs notes-format.js and, for maths, js/vendor/katex.

const PREVIEW_DELAY_MS = 150;
// Whether the teacher hid the preview, remembered in this browser so it stays the way they left it.
const PREVIEW_HIDDEN_KEY = 'carivo.notesPreviewHidden';
// How long the note about a smart paste stays before it clears itself.
const PASTE_NOTE_MS = 10000;
// A compact box (a quiz question, option or explanation) only shows its preview when the text holds a mark,
// because plain words look the same in the preview as in the box, and six options would otherwise take a lot of room.
const COMPACT_PREVIEW_MARKS = /[$*\\]/;

// Characters a teacher often needs but can't find on a keyboard. They're inserted as plain text, not maths,
// so they work anywhere in the notes.
const NOTES_SYMBOLS = [
    { symbol: '×', name: 'times' },
    { symbol: '÷', name: 'divided by' },
    { symbol: '±', name: 'plus or minus' },
    { symbol: '≠', name: 'not equal to' },
    { symbol: '≈', name: 'approximately equal to' },
    { symbol: '≤', name: 'less than or equal to' },
    { symbol: '≥', name: 'greater than or equal to' },
    { symbol: '°', name: 'degrees' },
    { symbol: 'π', name: 'pi' },
    { symbol: '√', name: 'square root sign' },
    { symbol: '∞', name: 'infinity' },
    { symbol: 'θ', name: 'theta' },
    { symbol: 'α', name: 'alpha' },
    { symbol: 'β', name: 'beta' },
    { symbol: '²', name: 'squared' },
    { symbol: '³', name: 'cubed' }
];

// ---------- Changing the text in the box ----------

// Puts `text` in place of characters start to end, then selects part of it (from and to count from start), so a
// teacher can type straight over a placeholder.
// execCommand('insertText') keeps the browser's undo (Ctrl + Z) working. It's old, but it's still the only way to do
// that; where a browser refuses it, setRangeText does the change and an input event tells the form about it.
function replaceInTextarea(textarea, start, end, text, selectFrom = text.length, selectTo = selectFrom) {
    textarea.focus();
    textarea.setSelectionRange(start, end);

    const wasInserted = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);

    if (!wasInserted) {
        textarea.setRangeText(text, start, end, 'end');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }

    textarea.setSelectionRange(start + selectFrom, start + selectTo);
}

// Wraps the selection in a mark, like **bold**. With nothing selected, it inserts a placeholder and selects it.
function wrapSelection(textarea, mark, placeholder) {
    const { selectionStart: start, selectionEnd: end, value } = textarea;
    const selected = value.slice(start, end) || placeholder;

    replaceInTextarea(textarea, start, end, `${mark}${selected}${mark}`, mark.length, mark.length + selected.length);
}

// The lines the selection touches: where they start and end, and their text.
function getSelectedLines(textarea) {
    const { selectionStart, selectionEnd, value } = textarea;
    const start = value.lastIndexOf('\n', selectionStart - 1) + 1;
    const nextBreak = value.indexOf('\n', selectionEnd);
    const end = nextBreak === -1 ? value.length : nextBreak;

    return { start, end, lines: value.slice(start, end).split('\n') };
}

// Adds a mark to the start of every selected line, like "# " or "- ". If every line already has it, the button
// takes it off instead, so pressing it twice undoes it. makePrefix(index) lets a numbered list count 1., 2., 3.
function toggleLinePrefix(textarea, pattern, makePrefix) {
    const { start, end, lines } = getSelectedLines(textarea);
    const hasMark = lines.every((line) => pattern.test(line));

    const updated = lines.map((line, index) => (hasMark ? line.replace(pattern, '') : `${makePrefix(index)}${line}`));
    const text = updated.join('\n');

    // The changed lines stay selected, so pressing the button again acts on all of them.
    replaceInTextarea(textarea, start, end, text, 0, text.length);
}

// Writes a formula into the box in place of characters start to end. Maths on its own line gets blank lines around it,
// so it never joins the paragraph next to it.
function writeMaths(textarea, start, end, tex, isDisplay) {
    const { value } = textarea;

    if (!isDisplay) {
        replaceInTextarea(textarea, start, end, '$' + tex + '$');
        return;
    }

    // Only the line breaks that are missing are added, so editing a formula again doesn't pile up blank lines.
    const before = start > 0 && value[start - 1] !== '\n' ? '\n\n' : '';
    let after = '\n\n';

    if (end >= value.length) {
        after = '\n';
    }
    else if (value[end] === '\n') {
        after = '';
    }

    replaceInTextarea(textarea, start, end, `${before}$$\n${tex}\n$$${after}`);
}

// ---------- The maths builder ----------

// Each kind of maths the builder can make: the boxes it asks for, how they become maths, and how to read a formula
// back into the boxes when one is clicked in the preview (read returns null if the formula isn't that kind).
// "custom" takes the maths code itself, for anything the others don't cover.
const MATHS_KINDS = {
    fraction: {
        title: 'Fraction',
        fields: [
            { key: 'top', label: 'Top', placeholder: '3' },
            { key: 'bottom', label: 'Bottom', placeholder: '4' }
        ],
        build: (values) => `\\frac{${values.top}}{${values.bottom}}`,
        read: (tex) => {
            const match = tex.match(/^\\frac\{([^{}]*)\}\{([^{}]*)\}$/);
            return match ? { top: match[1], bottom: match[2] } : null;
        }
    },
    power: {
        title: 'Power',
        fields: [
            { key: 'base', label: 'Number or letter', placeholder: 'x' },
            { key: 'power', label: 'Power', placeholder: '2' }
        ],
        build: (values) => `${values.base}^{${values.power}}`,
        read: (tex) => {
            const match = tex.match(/^([^{}^\\]+)\^\{([^{}]*)\}$/);
            return match ? { base: match[1], power: match[2] } : null;
        }
    },
    root: {
        title: 'Root',
        fields: [
            { key: 'inside', label: 'Inside the root', placeholder: '16' },
            { key: 'index', label: 'Which root (leave empty for a square root)', placeholder: '3', isOptional: true }
        ],
        build: (values) => (values.index ? `\\sqrt[${values.index}]{${values.inside}}` : `\\sqrt{${values.inside}}`),
        read: (tex) => {
            const match = tex.match(/^\\sqrt(?:\[([^\]]*)\])?\{([^{}]*)\}$/);
            return match ? { inside: match[2], index: match[1] ?? '' } : null;
        }
    },
    custom: {
        title: 'Maths',
        fields: [
            { key: 'tex', label: 'Maths', placeholder: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', isCode: true }
        ],
        hint: 'For anything the other buttons don\'t cover. For example: \\frac{a}{b} a fraction, x^{2} a power, '
            + '\\sqrt{x} a root, \\times, \\div, \\pi, \\leq, \\geq.',
        build: (values) => values.tex,
        read: (tex) => ({ tex })
    }
};

// Works out which builder fits a formula that was clicked in the preview. Anything else opens as custom maths.
function recogniseMaths(tex) {
    for (const kind of ['fraction', 'power', 'root']) {
        const values = MATHS_KINDS[kind].read(tex);

        if (values) {
            return { kind, values };
        }
    }

    return { kind: 'custom', values: { tex } };
}

// The builder is one <dialog> for the whole page, made the first time it is needed, like the delete confirmation.
// A <dialog> opened with showModal keeps keyboard focus inside it, and Escape closes it.
let mathsDialog = null;

function getMathsDialog() {
    if (mathsDialog) {
        return mathsDialog;
    }

    const dialog = document.createElement('dialog');
    dialog.className = 'admin-dialog maths-dialog';
    dialog.setAttribute('aria-labelledby', 'maths-dialog-title');

    const form = document.createElement('form');
    form.noValidate = true;

    const heading = document.createElement('h2');
    heading.id = 'maths-dialog-title';

    const fields = document.createElement('div');
    fields.className = 'maths-fields';

    const hint = document.createElement('p');
    hint.className = 'maths-hint';

    const displayLabel = document.createElement('label');
    displayLabel.className = 'admin-checkbox';

    const displayInput = document.createElement('input');
    displayInput.type = 'checkbox';

    const displayText = document.createElement('span');
    displayText.textContent = 'Show it on its own line, centred';

    displayLabel.append(displayInput, displayText);

    const previewLabel = document.createElement('p');
    previewLabel.className = 'notes-preview-label';
    previewLabel.textContent = 'How it will look';

    const preview = document.createElement('div');
    preview.className = 'maths-preview';

    // role="alert" makes a screen reader read a problem out as soon as it appears.
    const message = document.createElement('p');
    message.className = 'form-message';
    message.setAttribute('role', 'alert');

    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.className = 'button button-secondary';
    cancelButton.textContent = 'Cancel';

    const insertButton = document.createElement('button');
    insertButton.type = 'submit';
    insertButton.className = 'button';

    const actions = document.createElement('div');
    actions.className = 'admin-dialog-actions';
    actions.append(cancelButton, insertButton);

    form.append(heading, fields, hint, displayLabel, previewLabel, preview, message, actions);
    dialog.append(form);
    document.body.append(dialog);

    // Escape closes a dialog by itself. It mustn't also close the phone drawer behind it.
    dialog.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
        }
    });

    cancelButton.addEventListener('click', () => dialog.close());

    mathsDialog = { dialog, form, heading, fields, hint, displayInput, preview, message, insertButton, session: null };
    return mathsDialog;
}

// Opens the builder. `values` fills the boxes, `isDisplay` ticks "own line", `isEditing` says Update instead of Insert,
// onDone(tex, isDisplay) is called with the finished maths, and focus goes back to `returnFocus` when it closes.
function openMathsBuilder({ kind, values = {}, isDisplay = false, isEditing = false, onDone, returnFocus }) {
    const builder = getMathsDialog();
    const spec = MATHS_KINDS[kind];
    const inputs = {};

    builder.heading.textContent = isEditing ? `Edit ${spec.title.toLowerCase()}` : spec.title;
    builder.insertButton.textContent = isEditing ? 'Update' : 'Insert';
    builder.hint.textContent = spec.hint ?? '';
    builder.hint.hidden = !spec.hint;
    builder.displayInput.checked = isDisplay;
    builder.message.textContent = '';

    // The boxes for this kind. Ids are fixed, because there is only one builder on the page at a time.
    builder.fields.replaceChildren(...spec.fields.map((field) => {
        const wrapper = document.createElement('div');
        wrapper.className = 'form-field';

        const label = document.createElement('label');
        label.htmlFor = `maths-field-${field.key}`;
        label.textContent = field.label;

        const input = document.createElement(field.isCode ? 'textarea' : 'input');
        input.id = `maths-field-${field.key}`;
        input.placeholder = field.placeholder;
        input.value = values[field.key] ?? '';
        input.autocomplete = 'off';
        input.spellcheck = false;

        if (field.isCode) {
            input.rows = 3;
            input.className = 'maths-code';
        }
        else {
            input.type = 'text';
        }

        inputs[field.key] = input;
        wrapper.append(label, input);
        return wrapper;
    }));

    function readValues() {
        return Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value.trim()]));
    }

    // The picture follows the boxes as they're typed in. An empty box shows as a small square, so a half-built
    // fraction still looks like a fraction.
    function drawPreview() {
        const current = readValues();
        const isEmpty = Object.values(current).every((value) => value === '');

        if (isEmpty) {
            const empty = document.createElement('p');
            empty.className = 'notes-preview-empty';
            empty.textContent = 'Your maths will appear here as you type.';
            builder.preview.replaceChildren(empty);
            return;
        }

        const shown = Object.fromEntries(spec.fields.map((field) => {
            const value = current[field.key];
            return [field.key, value === '' && !field.isOptional ? '\\square' : value];
        }));

        builder.preview.replaceChildren(createMaths(spec.build(shown), builder.displayInput.checked));
    }

    builder.session = {
        submit() {
            const current = readValues();
            const missing = spec.fields.find((field) => !field.isOptional && current[field.key] === '');

            if (missing) {
                builder.message.textContent = `Fill in "${missing.label}" first.`;
                inputs[missing.key].setAttribute('aria-invalid', 'true');
                inputs[missing.key].focus();
                return;
            }

            const tex = spec.build(current);

            if (!isReadableMaths(tex)) {
                builder.message.textContent = 'This maths has a mistake, shown in red. Fix it, then try again.';
                return;
            }

            builder.dialog.close();
            onDone(tex, builder.displayInput.checked);
        },
        redraw: drawPreview,
        clearProblem(target) {
            target?.removeAttribute('aria-invalid');
            builder.message.textContent = '';
        }
    };

    // The listeners are set up once. Each opening replaces the session they call into.
    if (!builder.isWired) {
        builder.isWired = true;

        builder.form.addEventListener('submit', (event) => {
            event.preventDefault();
            builder.session?.submit();
        });

        builder.form.addEventListener('input', (event) => {
            builder.session?.clearProblem(event.target);
            builder.session?.redraw();
        });
    }

    builder.dialog.onclose = () => {
        builder.session = null;

        if (returnFocus?.isConnected) {
            returnFocus.focus({ preventScroll: true });
        }
    };

    drawPreview();
    builder.dialog.showModal();
    inputs[spec.fields[0].key].focus();
}

// A maths button in the toolbar: opens the builder for new maths, with any selected text in the first box,
// and puts the result where the selection was.
function startNewMaths(textarea, kind, isDisplay = false) {
    const { selectionStart: start, selectionEnd: end, value } = textarea;
    const selected = value.slice(start, end);
    const firstKey = MATHS_KINDS[kind].fields[0].key;

    // Only a short piece of a single line makes sense as the top of a fraction or the inside of a root.
    const values = selected !== '' && selected.length <= 80 && !selected.includes('\n') ? { [firstKey]: selected } : {};

    openMathsBuilder({
        kind,
        values,
        isDisplay,
        returnFocus: textarea,
        onDone: (tex, asDisplay) => writeMaths(textarea, start, end, tex, asDisplay)
    });
}

// ---------- Smart paste ----------

// Elements whose content is never part of the pasted text.
const PASTE_SKIPPED = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'META', 'LINK', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'SVG']);
const PASTE_BLOCKS = 'p, div, h1, h2, h3, h4, h5, h6, ul, ol, li, table, tr, blockquote, pre, section, article';
// A Word list item starts with its bullet or number as text, like "· Apples" or "2. Pears".
const WORD_BULLET = /^[·•o§▪■◦\-–]\s+/;
const WORD_NUMBER = /^(\d{1,4})[.)]\s+/;
// Formatting worth keeping. Without any of it, the browser's own plain paste is used.
const PASTE_HAS_FORMATTING = /<(b|strong|i|em|h[1-6]|li)\b|font-weight|font-style|mso-list|MsoList/i;

// A pasted word that happens to be $ or * must stay a word, not become a mark.
function escapeMarks(text) {
    return text.replace(/\\(?=[$*\\])/g, '\\\\').replace(/([$*])/g, '\\$1');
}

// Whether an element makes its text bold or italic. An inline style wins over the tag, because Google Docs wraps
// a whole paste in <b style="font-weight: normal">, which isn't bold at all.
function readEmphasis(element) {
    const tag = element.tagName;
    const weight = element.style?.fontWeight ?? '';
    const fontStyle = element.style?.fontStyle ?? '';

    let isBold = tag === 'B' || tag === 'STRONG';
    let isItalic = tag === 'I' || tag === 'EM';

    if (weight !== '') {
        isBold = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600;
    }

    if (fontStyle !== '') {
        isItalic = fontStyle === 'italic' || fontStyle === 'oblique';
    }

    return { isBold, isItalic };
}

// Turns what was copied from Word, Google Docs or a web page into notes with our marks: headings, lists, bold and
// italic are kept, everything else becomes plain text. The pasted HTML is only read, never put on the page:
// DOMParser makes an inert copy, where scripts don't run and pictures don't load.
// Returns { text, pictures }, where pictures counts the pictures (and Word equations) that couldn't come across.
function convertPastedHtml(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const blocks = [];
    let current = null;
    let pictures = 0;

    function finishBlock() {
        if (!current) {
            return;
        }

        let text = current.text.replace(/[ \t]*\n[ \t]*/g, '\n').trim();
        let prefix = current.prefix;

        // Word writes a list item's bullet or number as ordinary text at its start.
        if (current.kind === 'word-list') {
            const number = text.match(WORD_NUMBER);

            if (number) {
                prefix = `${number[1]}. `;
                text = text.slice(number[0].length);
            }
            else if (WORD_BULLET.test(text)) {
                prefix = '- ';
                text = text.replace(WORD_BULLET, '');
            }
        }

        if (text !== '') {
            blocks.push({ isItem: prefix === '- ' || /^\d/.test(prefix), text: `${prefix}${text}` });
        }

        current = null;
    }

    function startBlock(prefix = '', kind = 'text') {
        finishBlock();
        current = { prefix, kind, text: '' };
    }

    function addText(text) {
        if (!current) {
            startBlock();
        }

        current.text += text;
    }

    // Wraps text in a mark that hugs the words, so " big " becomes " **big** ", which our format reads as bold.
    function wrapIn(mark, text) {
        const core = text.trim();

        if (core === '') {
            return text;
        }

        const lead = text.slice(0, text.indexOf(core));
        const trail = text.slice(lead.length + core.length);
        return `${lead}${mark}${core}${mark}${trail}`;
    }

    function walk(node, state) {
        if (node.nodeType === Node.TEXT_NODE) {
            // Like a browser does: runs of spaces and line breaks in the HTML become one space.
            addText(escapeMarks(node.textContent.replace(/\s+/g, ' ')));
            return;
        }

        if (node.nodeType !== Node.ELEMENT_NODE) {
            return;
        }

        const tag = node.tagName.toUpperCase();

        if (PASTE_SKIPPED.has(tag)) {
            return;
        }

        const walkChildren = (childState = state) => node.childNodes.forEach((child) => walk(child, childState));

        if (tag === 'IMG') {
            pictures += 1;
            addText(' [picture not copied] ');
            return;
        }

        if (tag === 'BR') {
            addText('\n');
            return;
        }

        if (/^H[1-6]$/.test(tag)) {
            startBlock(tag === 'H1' || tag === 'H2' ? '# ' : '## ');
            // A heading is already bold, so bold inside it isn't marked again.
            walkChildren({ ...state, isBold: true, isHeading: true });
            finishBlock();
            return;
        }

        if (tag === 'UL' || tag === 'OL') {
            finishBlock();
            walkChildren({ ...state, isInItem: false, list: { isNumbered: tag === 'OL', count: 0 } });
            finishBlock();
            return;
        }

        if (tag === 'LI') {
            const list = state.list ?? { isNumbered: false, count: 0 };
            list.count += 1;
            startBlock(list.isNumbered ? `${list.count}. ` : '- ');
            walkChildren({ ...state, isInItem: true });
            finishBlock();
            return;
        }

        if (tag === 'TD' || tag === 'TH') {
            // Table cells on one line, split by a bar. Our notes have no tables, so this keeps the words in order.
            if (current && current.text.trim() !== '') {
                addText(' | ');
            }

            walkChildren();
            return;
        }

        // Google Docs puts a paragraph inside each list item. Inside an item, a paragraph is just more of the item.
        if (state.isInItem && node.matches(PASTE_BLOCKS)) {
            walkChildren();
            return;
        }

        if (node.matches(PASTE_BLOCKS)) {
            const isWordList = /MsoList/i.test(node.className) || /mso-list/i.test(node.getAttribute('style') ?? '');
            startBlock('', isWordList ? 'word-list' : 'text');
            walkChildren();
            finishBlock();
            return;
        }

        // An inline element: bold or italic only counts when it's new here, and when it has no paragraphs inside it.
        const emphasis = readEmphasis(node);
        const addsBold = emphasis.isBold && !state.isBold;
        const addsItalic = emphasis.isItalic && !state.isItalic;
        const childState = { ...state, isBold: state.isBold || emphasis.isBold, isItalic: state.isItalic || emphasis.isItalic };

        if ((!addsBold && !addsItalic) || node.querySelector(PASTE_BLOCKS)) {
            walkChildren(childState);
            return;
        }

        // The element's words are collected on their own, then wrapped in the marks and added back.
        if (!current) {
            startBlock();
        }

        const before = current.text;
        current.text = '';
        walkChildren(childState);

        let inner = current.text;

        if (addsItalic) {
            inner = wrapIn('*', inner);
        }

        if (addsBold) {
            inner = wrapIn('**', inner);
        }

        // A list item or paragraph might have ended inside (a <br> doesn't end it), so the block is still `current`.
        if (current) {
            current.text = before + inner;
        }
    }

    walk(doc.body, { isBold: false, isItalic: false, isHeading: false, isInItem: false, list: null });
    finishBlock();

    // List items sit on consecutive lines; everything else is separated by a blank line.
    const text = blocks.reduce((result, block, index) => {
        if (index === 0) {
            return block.text;
        }

        const joiner = block.isItem && blocks[index - 1].isItem ? '\n' : '\n\n';
        return `${result}${joiner}${block.text}`;
    }, '');

    return { text, pictures };
}

// ---------- The toolbar ----------

// Each button's name, its look, and what it does. Adding a button later is one more entry.
// isBlock marks the buttons that shape whole lines (headings and lists). A compact box leaves them out,
// because a heading or a list inside a quiz option makes no sense.
const NOTES_ACTIONS = [
    { label: 'Bold', text: 'B', shortcut: 'b', run: (area) => wrapSelection(area, '**', 'bold text') },
    { label: 'Italic', text: 'I', shortcut: 'i', run: (area) => wrapSelection(area, '*', 'italic text') },
    { label: 'Heading', text: 'H', isBlock: true, run: (area) => toggleLinePrefix(area, /^#{1,2}\s+/, () => '# ') },
    { label: 'Bullet list', text: '• List', isBlock: true, run: (area) => toggleLinePrefix(area, /^-\s+/, () => '- ') },
    { label: 'Numbered list', text: '1. List', isBlock: true, run: (area) => toggleLinePrefix(area, /^\d{1,4}[.)]\s+/, (index) => `${index + 1}. `) },
    { label: 'Fraction', text: 'a/b', isMaths: true, run: (area) => startNewMaths(area, 'fraction') },
    { label: 'Power', text: 'xⁿ', isMaths: true, run: (area) => startNewMaths(area, 'power') },
    { label: 'Root', text: '√x', isMaths: true, run: (area) => startNewMaths(area, 'root') },
    { label: 'Equation or other maths', text: '= Equation', isMaths: true, run: (area) => startNewMaths(area, 'custom', true) }
];

function createToolbarButton(text, label) {
    const button = document.createElement('button');
    // type="button", because a button inside a form would otherwise submit (save) it.
    button.type = 'button';
    button.className = 'notes-tool';
    button.textContent = text;
    button.title = label;
    button.setAttribute('aria-label', label);
    return button;
}

// The Symbols button and its small panel of characters. The panel closes after a symbol is chosen, on Escape,
// and when focus leaves it.
function createSymbolsMenu(textarea) {
    const wrapper = document.createElement('div');
    wrapper.className = 'notes-symbols';

    const toggle = createToolbarButton('Symbols ▾', 'Insert a symbol');
    toggle.setAttribute('aria-expanded', 'false');

    const panel = document.createElement('div');
    panel.className = 'notes-symbols-panel';
    panel.hidden = true;

    function setOpen(isOpen) {
        panel.hidden = !isOpen;
        toggle.setAttribute('aria-expanded', String(isOpen));
    }

    NOTES_SYMBOLS.forEach(({ symbol, name }) => {
        const button = createToolbarButton(symbol, `Insert ${name} (${symbol})`);

        button.addEventListener('click', () => {
            if (textarea.readOnly) {
                return;
            }

            setOpen(false);
            const { selectionStart: start, selectionEnd: end } = textarea;
            replaceInTextarea(textarea, start, end, symbol);
        });

        panel.append(button);
    });

    toggle.addEventListener('click', () => setOpen(panel.hidden));

    wrapper.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !panel.hidden) {
            event.stopPropagation();
            setOpen(false);
            toggle.focus();
        }
    });

    // relatedTarget is where focus went. Outside the menu (or nowhere) means the teacher has moved on.
    wrapper.addEventListener('focusout', (event) => {
        if (!wrapper.contains(event.relatedTarget)) {
            setOpen(false);
        }
    });

    wrapper.append(toggle, panel);
    return wrapper;
}

// ---------- Which compact box is being worked in ----------

// A compact box shows its toolbar only while the teacher is working in it, so a question with six options stays tidy.
// "Working in it" can't be read from focus alone: the maths builder is a dialog outside the box, and Safari doesn't
// move focus to a button that is clicked, so the toolbar would hide before the click landed.
// Instead, the box last pressed or tabbed into is the active one, and only its toolbar shows (styles.css reads is-active).
//
// A press changes the active box only when it ends, and only after its click has been handled. Hiding a toolbar
// moves everything under it up. If that happened on pointerdown, the button being pressed (Save question, say) would
// slide away before pointerup, the press would end over something else, and the browser would send no click at all.
let activeCompactArea = null;
let isTrackingCompactAreas = false;

// While a press is in progress: true, and the box it started in (null outside every box).
let isPressing = false;
let pressedCompactArea = null;

function setActiveCompactArea(area) {
    if (area === activeCompactArea) {
        return;
    }

    activeCompactArea?.classList.remove('is-active');
    activeCompactArea = area;
    area?.classList.add('is-active');
}

// Which compact box an event happened in, or null for anywhere else (blank page, another field).
function findCompactArea(target) {
    return target.closest?.('.notes-compact') ?? null;
}

// The maths builder belongs to the box that opened it, so presses and focus inside it change nothing.
// When it closes, focus goes back to that box's text, which keeps the box active.
function isInMathsBuilder(target) {
    return Boolean(mathsDialog?.dialog.contains(target));
}

// One set of listeners for the whole page, set up the first time a compact box is made.
// Capture (the true) means they hear every press and focus first, even where another listener stops the event.
function trackCompactAreas() {
    if (isTrackingCompactAreas) {
        return;
    }

    isTrackingCompactAreas = true;

    // Only remembers where the press started. Nothing on the page changes yet.
    document.addEventListener('pointerdown', (event) => {
        if (isInMathsBuilder(event.target)) {
            return;
        }

        isPressing = true;
        pressedCompactArea = findCompactArea(event.target);
    }, true);

    // The press has ended. The click comes straight after pointerup, in the same turn of the browser's work,
    // so setTimeout(…, 0) runs after it: the button gets its click before the toolbars change.
    // pointercancel is a press the browser took over (a touch that became a scroll), which also ends it.
    function endPress() {
        if (!isPressing) {
            return;
        }

        isPressing = false;
        const area = pressedCompactArea;
        pressedCompactArea = null;
        setTimeout(() => setActiveCompactArea(area), 0);
    }

    document.addEventListener('pointerup', endPress, true);
    document.addEventListener('pointercancel', endPress, true);

    // Tabbing moves the active box at once, because nothing is being pressed.
    // During a press, the pressed button takes focus on pointerdown, so focus is left to the press's own rule.
    document.addEventListener('focusin', (event) => {
        if (isPressing || isInMathsBuilder(event.target)) {
            return;
        }

        setActiveCompactArea(findCompactArea(event.target));
    }, true);
}

function readPreviewHidden() {
    try {
        return localStorage.getItem(PREVIEW_HIDDEN_KEY) === 'true';
    }
    catch {
        return false;
    }
}

function savePreviewHidden(isHidden) {
    try {
        localStorage.setItem(PREVIEW_HIDDEN_KEY, String(isHidden));
    }
    catch {
        // Storage is blocked (some private windows): the choice works now, it just isn't remembered next time.
    }
}

// ---------- The editor ----------

// Builds the toolbar, the paste note and the preview for one notes box. The caller places them on the page.
// Returns { toolbar, pasteNote, preview, refreshPreview }: refreshPreview is for when the box's text is changed by code
// (for example, after a save), which doesn't fire an input event.
// The box must have an id, because the toolbar and the preview point at it.
//
// isCompact is for the small boxes of a quiz (the question, each option, the explanation): no heading or list
// buttons, no Hide preview button, and a slim preview that only shows when the text holds maths, bold or italic.
// A compact editor also returns `area`: the box with its toolbar under it, its paste note and its preview, ready to
// place. The toolbar goes under the box so that Tab from the box reaches it. It shows only while the area is active.
// name says which box this is ("the question", "option B"), so a screen reader can tell several toolbars apart.
function createNotesEditor(textarea, { isCompact = false, name = 'the notes' } = {}) {
    const toolbar = document.createElement('div');
    toolbar.className = 'notes-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', `Formatting for ${name}`);
    toolbar.setAttribute('aria-controls', textarea.id);

    const textGroup = document.createElement('div');
    textGroup.className = 'notes-tool-group';

    const mathsGroup = document.createElement('div');
    mathsGroup.className = 'notes-tool-group';

    NOTES_ACTIONS.forEach((action) => {
        if (isCompact && action.isBlock) {
            return;
        }

        const label = action.shortcut ? `${action.label} (Ctrl + ${action.shortcut.toUpperCase()})` : action.label;
        const button = createToolbarButton(action.text, label);

        // While a save is in progress the box is read-only, so the buttons don't change it either.
        button.addEventListener('click', () => {
            if (!textarea.readOnly) {
                action.run(textarea);
            }
        });

        (action.isMaths ? mathsGroup : textGroup).append(button);
    });

    mathsGroup.append(createSymbolsMenu(textarea));

    toolbar.append(textGroup, mathsGroup);

    // Shows or hides the preview. aria-expanded tells a screen reader whether the preview is showing.
    // A compact box has none: its preview shows and hides itself (see refreshPreview).
    const previewToggle = isCompact ? null : createToolbarButton('Hide preview', 'Hide preview');

    if (previewToggle) {
        previewToggle.classList.add('notes-preview-toggle');
        toolbar.append(previewToggle);
    }

    // Ctrl + B and Ctrl + I, like in a word processor (Cmd on a Mac).
    textarea.addEventListener('keydown', (event) => {
        if (!(event.ctrlKey || event.metaKey) || event.altKey || textarea.readOnly) {
            return;
        }

        const action = NOTES_ACTIONS.find((item) => item.shortcut === event.key.toLowerCase());

        if (action) {
            event.preventDefault();
            action.run(textarea);
        }
    });

    // ----- Smart paste -----

    // Says what a smart paste did. role="status" makes a screen reader read it out.
    const pasteNote = document.createElement('p');
    pasteNote.className = 'notes-paste-note';
    pasteNote.setAttribute('role', 'status');

    let pasteNoteTimer = null;

    function showPasteNote(text) {
        clearTimeout(pasteNoteTimer);
        pasteNote.textContent = text;
        pasteNoteTimer = setTimeout(() => {
            pasteNote.textContent = '';
        }, PASTE_NOTE_MS);
    }

    // Formatted copies (Word, Google Docs, web pages) keep their headings, lists, bold and italic.
    // Anything else, or Ctrl + Shift + V, is pasted as plain text by the browser, as before.
    textarea.addEventListener('paste', (event) => {
        const html = event.clipboardData?.getData('text/html') ?? '';

        if (textarea.readOnly || html === '' || !PASTE_HAS_FORMATTING.test(html)) {
            return;
        }

        const { text, pictures } = convertPastedHtml(html);

        if (text === '') {
            return;
        }

        event.preventDefault();

        // Headings, lists and paragraphs only work at the start of a line, so a paste of several blocks in the
        // middle of a line gets the line breaks it needs around it. A few words pasted into a sentence stay inline.
        const { selectionStart: start, selectionEnd: end, value } = textarea;
        const isBlocks = text.includes('\n') || /^(#{1,2}\s|-\s|\d{1,4}[.)]\s)/.test(text);
        const before = isBlocks && start > 0 && value[start - 1] !== '\n' ? '\n\n' : '';
        const after = isBlocks && end < value.length && value[end] !== '\n' ? '\n\n' : '';

        replaceInTextarea(textarea, start, end, `${before}${text}${after}`);

        showPasteNote(pictures > 0
            ? `Pasted with its formatting. ${pictures === 1 ? 'A picture or equation' : `${pictures} pictures or equations`} couldn't be copied, marked "[picture not copied]". Rebuild maths with the maths buttons.`
            : 'Pasted with its formatting. To paste plain text instead, use Ctrl + Shift + V.');
    });

    // ----- The preview -----

    const preview = document.createElement('section');
    preview.className = isCompact ? 'notes-preview is-compact' : 'notes-preview';
    preview.id = `${textarea.id}-preview`;
    preview.setAttribute('aria-label', `Preview of ${name}`);
    previewToggle?.setAttribute('aria-controls', preview.id);

    const previewLabel = document.createElement('p');
    previewLabel.className = 'notes-preview-label';
    previewLabel.textContent = isCompact
        ? 'Preview. Click maths to edit it.'
        : 'Preview: what students will see. Click any maths to edit it.';

    const previewBody = document.createElement('div');
    previewBody.className = 'notes-preview-body';

    preview.append(previewLabel, previewBody);

    function refreshPreview() {
        // A compact preview is only worth its room when the text holds a mark. Plain words are hidden, empty included.
        if (isCompact) {
            preview.hidden = !COMPACT_PREVIEW_MARKS.test(textarea.value);

            if (preview.hidden) {
                return;
            }
        }

        if (textarea.value.trim() === '') {
            const empty = document.createElement('p');
            empty.className = 'notes-preview-empty';
            empty.textContent = 'Nothing to preview yet. Start typing in the notes.';
            previewBody.replaceChildren(empty);
            return;
        }

        // The same class as the study page, so the preview is styled exactly like the real notes.
        const formatted = formatNotes(textarea.value);
        formatted.classList.add('lesson-notes-text');

        // Each formula becomes a button that opens it in the builder. Its maths is still read out as maths.
        formatted.querySelectorAll('.notes-maths[data-source-start]').forEach((maths) => {
            maths.classList.add('is-editable');
            maths.tabIndex = 0;
            maths.setAttribute('role', 'button');
            maths.title = 'Edit this maths';
        });

        previewBody.replaceChildren(formatted);
    }

    // Opens a formula from the preview in the builder, and puts the edited maths back in the same place.
    function editMaths(maths) {
        if (textarea.readOnly) {
            return;
        }

        const start = Number(maths.dataset.sourceStart);
        const end = Number(maths.dataset.sourceEnd);
        const source = textarea.value.slice(start, end);
        const isDisplay = source.startsWith('$$');

        // The preview waits a moment after typing, so it can be a few letters behind. If it is, it catches up,
        // and the teacher clicks again on the fresh one.
        if (!source.startsWith('$') || !source.endsWith('$')) {
            refreshPreview();
            return;
        }

        const tex = (isDisplay ? source.slice(2, -2) : source.slice(1, -1)).trim();
        const { kind, values } = recogniseMaths(tex);

        openMathsBuilder({
            kind,
            values,
            isDisplay,
            isEditing: true,
            returnFocus: textarea,
            onDone: (newTex, asDisplay) => writeMaths(textarea, start, end, newTex, asDisplay)
        });
    }

    previewBody.addEventListener('click', (event) => {
        const maths = event.target.closest('.notes-maths.is-editable');

        if (maths) {
            editMaths(maths);
        }
    });

    previewBody.addEventListener('keydown', (event) => {
        const maths = event.target.closest('.notes-maths.is-editable');

        if (maths && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            editMaths(maths);
        }
    });

    // The preview waits until typing pauses, so a long lesson isn't redrawn on every key press.
    // A preview the teacher hid isn't redrawn at all. It's brought up to date when it's shown again.
    // A compact preview is always checked, because typing a $ is what makes it appear.
    let previewTimer = null;

    textarea.addEventListener('input', () => {
        clearTimeout(previewTimer);

        if (isCompact || !preview.hidden) {
            previewTimer = setTimeout(refreshPreview, PREVIEW_DELAY_MS);
        }
    });

    if (isCompact) {
        const area = document.createElement('div');
        area.className = 'notes-compact';
        area.append(textarea, toolbar, pasteNote, preview);

        trackCompactAreas();
        refreshPreview();
        return { area, toolbar, pasteNote, preview, refreshPreview };
    }

    function setPreviewHidden(isHidden) {
        preview.hidden = isHidden;

        const label = isHidden ? 'Show preview' : 'Hide preview';
        previewToggle.textContent = label;
        previewToggle.title = label;
        previewToggle.setAttribute('aria-label', label);
        previewToggle.setAttribute('aria-expanded', String(!isHidden));

        if (!isHidden) {
            refreshPreview();
        }
    }

    previewToggle.addEventListener('click', () => {
        const isHidden = !preview.hidden;
        setPreviewHidden(isHidden);
        savePreviewHidden(isHidden);
    });

    setPreviewHidden(readPreviewHidden());

    return { toolbar, pasteNote, preview, refreshPreview };
}