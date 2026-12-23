// ---------- Page elements, and what the page remembers ----------

const panel = document.querySelector('.course-panel');
const panelContent = document.querySelector('.course-panel-content');
const mainArea = document.querySelector('.course-main');

// The page puts its own content back after Back and Forward, so the browser must not move the scroll position by itself.
// Otherwise cancelling "leave without saving" would still jump the page to where the earlier entry was scrolled.
history.scrollRestoration = 'manual';

const TITLE_MAX_LENGTH = 255;
const VIDEO_LINK_MAX_LENGTH = 2048;

// The part of the address for each kind of item in the tree, as in /admin/modules/3 or /admin/lessons/12.
const ROUTE_SEGMENTS = { module: 'modules', topic: 'topics', lesson: 'lessons' };

// The content panel can be dragged wider for long titles. Widths are in pixels.
// 288px is 18rem, the panel's normal width, and the editor never gets narrower than EDITOR_MIN_WIDTH.
const PANEL_WIDTH_KEY = `${SITE_NAME}_admin_panel_width`;
const PANEL_MIN_WIDTH = 288;
const PANEL_MAX_WIDTH = 640;
const EDITOR_MIN_WIDTH = 420;
const PANEL_KEY_STEP = 16;

// Whether the admin hid the content panel, remembered like its width.
const PANEL_HIDDEN_KEY = `${SITE_NAME}_admin_panel_hidden`;

// The subject's whole structure, as the server last sent it. The tree on the page is always drawn from this.
let currentTree = null;

// The lesson in the editor, as the server last saved it, and whether a save is in progress.
let savedLesson = null;
let isSavingLesson = false;

// Asks the open editor whether it has changes that aren't saved yet. Replaced each time an editor opens.
let editorHasChanges = () => false;

// The address the page is showing, so Back and Forward can be undone if the admin decides not to leave.
let shownAddress = window.location.href;

// Counts lesson loads, so a slow answer for an earlier lesson can't draw over a later one.
let latestLessonRequest = 0;

// Redraws the open lesson's breadcrumb. Replaced each time an editor opens, and called after every tree redraw,
// so a renamed topic or a moved section shows in the breadcrumb straight away.
let refreshEditorPlace = () => {};

// Whether the tree shows its editing controls. Off by default, so browsing the tree stays uncluttered.
let isEditingStructure = false;

// Brings the panel back if the admin hid it, so "Show in structure" always has something to show.
// setUpPanelHiding replaces it; until then there is nothing to bring back.
let showHiddenPanel = () => {};

// Closes whichever inline form (Add or Rename) is open, so only one is open at a time.
let closeOpenForm = null;

// The ⋯ menu that is open, if any: its wrapper (to tell inside clicks from outside ones) and how to close it.
let openMenu = null;

// True while a move or a delete is on its way, so a second click can't start another one.
let isTreeBusy = false;

// Holds the tree, under the subject picker and the switch. Only this part is redrawn, so they are never rebuilt.
const treeContainer = document.createElement('div');
treeContainer.className = 'admin-tree';

// The Edit structure switch. Kept so focus has somewhere to go when the item it was on is deleted.
let structureToggle = null;

// The delete confirmation, created the first time it is needed, and the button that opened it.
let deleteDialog = null;
let deleteReturnFocus = null;

// ---------- Small helpers ----------

// A whole number of at least 1 from the address, or null when it is missing or malformed.
function readPositiveParam(name) {
    const value = new URLSearchParams(window.location.search).get(name);
    const parsed = Number(value);

    return value !== null && Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

function createBadge(text, className) {
    const badge = document.createElement('span');
    badge.className = `badge ${className}`;
    badge.textContent = text;
    return badge;
}

function formatDate(value) {
    return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function capitalize(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

// The word for each kind of item, as an admin reads it. Sections are called modules in CAPE, so that word comes from the level.
function getItemWord(kind) {
    if (kind === 'module') {
        return getLevelDetails(currentTree.level_name).moduleLabel.toLowerCase();
    }

    return kind === 'topic' ? 'topic' : 'lesson';
}

function findLesson(tree, lessonId) {
    for (const moduleRow of tree.modules) {
        for (const topic of moduleRow.topics) {
            const lesson = topic.lessons.find((item) => item.id === lessonId);

            if (lesson) {
                return { lesson, topic, moduleRow };
            }
        }
    }

    return null;
}

// Turns a refused admin request into a sentence for the page. The server's own message is used where it is meant for people.
function describeAdminFailure(status, data) {
    if (status === 403) {
        return 'You no longer have access to this.';
    }

    if (status === 404 && data.error) {
        return `${data.error} Reload the page to see the current list.`;
    }

    if ((status === 400 || status === 409) && data.error) {
        return data.error;
    }

    return 'Sorry, we could not save that. Please try again.';
}

function createTextInput(label, placeholder, maxLength) {
    const input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.placeholder = placeholder;
    input.maxLength = maxLength;
    input.setAttribute('aria-label', label);
    return input;
}

function createButton(text, className, type = 'button') {
    const button = document.createElement('button');
    button.type = type;
    button.className = className;
    button.textContent = text;
    return button;
}

function createEmptyNote(text) {
    const note = document.createElement('p');
    note.className = 'admin-empty';
    note.textContent = text;
    return note;
}

// The login page's address, with this exact page (subject and lesson included) as the place to come back to.
// The login page only follows a "next" that is a plain page of this site, and this one is.
function getLoginAddress() {
    return `login.html?${new URLSearchParams({ next: getCurrentPageAddress() })}`;
}

// The link that goes with every "session expired" message. It opens in a new tab, so nothing typed on this page is lost.
const LOGIN_LINK_TEXT = 'Log in in a new tab';

function createLoginLink() {
    const link = document.createElement('a');
    link.href = getLoginAddress();
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = LOGIN_LINK_TEXT;
    return link;
}

// Says the login has run out, under the button that was pressed and in a floating message, both with a login link.
function describeExpiredSession(target, buttonName) {
    clearToken();
    target.textContent = 'Your session has expired. ';
    target.append(createLoginLink(), `, then press ${buttonName} again. Your changes are still here.`);
    showToast(`Your session has expired. Log in, then press ${buttonName} again.`, 'error', { text: LOGIN_LINK_TEXT, href: getLoginAddress() });
}

// A tree button has no message line of its own, so an expired login is reported in a floating message only.
function reportExpiredInTree() {
    clearToken();
    showToast('Your session has expired. Log in, then try again.', 'error', { text: LOGIN_LINK_TEXT, href: getLoginAddress() });
}

// ---------- The panel: subject picker ----------

// A subject picker, grouped by level.
function createSubjectPicker(subjects, selectedId) {
    const field = document.createElement('div');
    field.className = 'form-field';

    const label = document.createElement('label');
    label.htmlFor = 'admin-subject';
    label.textContent = 'Subject';

    const select = document.createElement('select');
    select.id = 'admin-subject';

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose a subject';
    select.append(placeholder);

    const levels = new Map();

    subjects.forEach((subject) => {
        if (!levels.has(subject.level_name)) {
            levels.set(subject.level_name, []);
        }

        levels.get(subject.level_name).push(subject);
    });

    levels.forEach((levelSubjects, levelName) => {
        const group = document.createElement('optgroup');
        group.label = levelName;

        levelSubjects.forEach((subject) => {
            const option = document.createElement('option');
            option.value = subject.id;
            option.textContent = subject.name;
            option.selected = subject.id === selectedId;
            group.append(option);
        });

        select.append(group);
    });

    select.addEventListener('change', () => {
        if (select.value) {
            window.location.assign(`admin-content.html?subject=${select.value}`);
        }
    });

    field.append(label, select);
    return field;
}

// ---------- The panel: building the tree ----------

// Everything the tree's buttons need to know about one item: its kind, id and title, the object itself,
// the array in currentTree that holds it (so it can be moved or removed in place), and its parent's key.
function makeTreeItem(kind, ref, list, parentKey) {
    return { kind, id: ref.id, title: ref.title, ref, list, key: `${kind}-${ref.id}`, parentKey };
}

// A small bin icon. It is drawn as an SVG so it takes the text colour, and it is built with createElementNS,
// because SVG elements belong to their own namespace and createElement would make elements the browser can't draw.
function createTrashIcon() {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');

    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '1em');
    svg.setAttribute('height', '1em');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');

    ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12', 'M9 7V4h6v3'].forEach((shape) => {
        const path = document.createElementNS(namespace, 'path');
        path.setAttribute('d', shape);
        svg.append(path);
    });

    return svg;
}

// A small icon button. The icon is hidden from screen readers, and the spoken name says what it does and to which item.
function createIconButton(icon, label, action) {
    const button = createButton('', 'admin-icon-button');
    button.setAttribute('aria-label', label);
    button.dataset.action = action;

    if (typeof icon === 'string') {
        const symbol = document.createElement('span');
        symbol.setAttribute('aria-hidden', 'true');
        symbol.textContent = icon;
        button.append(symbol);
    }
    else {
        button.append(icon);
    }

    return button;
}

// The up, down and delete icons at the end of a lesson's row while editing is on.
// They fade in on hover, on keyboard focus and on the chosen lesson, so the list stays calm the rest of the time.
// Lessons have no Rename here, because a lesson's title is changed in the editor, next to its notes.
function createLessonActions(item, index, count) {
    const row = document.createElement('div');
    row.className = 'admin-lesson-actions';
    row.dataset.for = item.key;

    const upButton = createIconButton('↑', `Move ${item.title} up`, 'up');
    const downButton = createIconButton('↓', `Move ${item.title} down`, 'down');
    const deleteButton = createIconButton(createTrashIcon(), `Delete ${item.title}`, 'delete');
    deleteButton.classList.add('is-danger');

    // The ends of the list have nowhere further to go.
    upButton.disabled = index === 0;
    downButton.disabled = index === count - 1;

    upButton.addEventListener('click', () => moveItem(item, 'up'));
    downButton.addEventListener('click', () => moveItem(item, 'down'));
    deleteButton.addEventListener('click', () => openDeleteDialog(item, deleteButton));

    row.append(upButton, downButton, deleteButton);
    return row;
}

// The ⋯ button on a section or topic, with its menu: Rename, Move up, Move down, Delete.
// It works like the account menu in the header: a button that shows and hides a short list of buttons.
// It sits beside the <details>, not inside it: a button inside the summary would also open and close the section,
// and anything else inside a closed <details> is hidden.
function createItemMenu(item, index, count) {
    const wrapper = document.createElement('div');
    wrapper.className = 'admin-item-menu';
    wrapper.dataset.for = item.key;

    const menu = document.createElement('div');
    menu.className = 'admin-menu';
    menu.id = `menu-${item.key}`;
    menu.hidden = true;

    const trigger = createIconButton('⋯', `Options for ${item.title}`, 'menu');
    trigger.classList.add('admin-menu-trigger');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', menu.id);

    function setOpen(open) {
        if (open && openMenu && openMenu.wrapper !== wrapper) {
            openMenu.close();
        }

        menu.hidden = !open;
        trigger.setAttribute('aria-expanded', String(open));

        // Every ⋯ button is in its own layer at the same height, and a later one would be drawn over this menu.
        // The class lifts the open one above the rest.
        wrapper.classList.toggle('is-open', open);

        if (open) {
            openMenu = { wrapper, close: () => setOpen(false) };
        }
        else if (openMenu?.wrapper === wrapper) {
            openMenu = null;
        }
    }

    const choices = [
        { text: 'Rename', run: () => startRename(item, wrapper, trigger) },
        { text: 'Move up', run: () => moveItem(item, 'up'), disabled: index === 0 },
        { text: 'Move down', run: () => moveItem(item, 'down'), disabled: index === count - 1 },
        { text: 'Delete', run: () => openDeleteDialog(item, trigger), danger: true }
    ];

    choices.forEach((choice) => {
        const button = createButton(choice.text, choice.danger ? 'menu-item is-danger' : 'menu-item');
        button.disabled = Boolean(choice.disabled);

        button.addEventListener('click', () => {
            setOpen(false);
            choice.run();
        });

        menu.append(button);
    });

    trigger.addEventListener('click', () => setOpen(menu.hidden));

    // Escape closes the menu and goes back to its button. stopPropagation keeps the phone drawer open.
    wrapper.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !menu.hidden) {
            event.stopPropagation();
            setOpen(false);
            trigger.focus();
        }
    });

    // Tabbing out of the menu closes it. A null relatedTarget means focus left the window, which isn't a reason to close.
    wrapper.addEventListener('focusout', (event) => {
        if (event.relatedTarget !== null && !wrapper.contains(event.relatedTarget)) {
            setOpen(false);
        }
    });

    wrapper.append(trigger, menu);
    return wrapper;
}

// One lesson in the tree, on two lines: its title, then its status and what it holds, such as "Draft · 2 videos".
// The title gets the full width, so nothing squeezes it. While editing, the icons sit at the end of the second line.
function createLessonItem(tree, topic, lesson, index) {
    const item = document.createElement('li');
    item.className = 'admin-lesson-row';

    const link = document.createElement('a');
    link.className = 'admin-lesson-link';
    link.href = `admin-content.html?subject=${tree.id}&lesson=${lesson.id}`;
    link.dataset.lessonId = lesson.id;
    link.dataset.key = `lesson-${lesson.id}`;

    // A long title is cut to two lines. The title attribute shows it in full on hover, and screen readers read it all anyway.
    const title = document.createElement('span');
    title.className = 'admin-lesson-title';
    title.textContent = lesson.title;
    title.title = lesson.title;

    const meta = document.createElement('span');
    meta.className = 'admin-lesson-meta';

    const status = document.createElement('span');
    status.className = lesson.is_published ? 'admin-lesson-status is-live' : 'admin-lesson-status is-draft';
    status.textContent = lesson.is_published ? 'Live' : 'Draft';

    meta.append(status, ` · ${describeLessonContent(lesson)}`);
    link.append(title, meta);
    item.append(link);

    if (isEditingStructure) {
        const treeItem = makeTreeItem('lesson', lesson, topic.lessons, `topic-${topic.id}`);
        item.append(createLessonActions(treeItem, index, topic.lessons.length));
    }

    return item;
}

// A section or topic is a <details> inside a small wrapper. While editing, the ⋯ menu goes in the wrapper, beside the <details>
// and not inside it: a closed <details> hides everything but its title, and the menu must show whether it is open or closed.
function createTreeNode(details, className, treeItem, index, count) {
    const node = document.createElement('div');
    node.className = `admin-node ${className}`;
    node.append(details);

    if (treeItem) {
        node.classList.add('has-menu');
        node.append(createItemMenu(treeItem, index, count));
    }

    return node;
}

function createTopic(tree, moduleRow, topic, index) {
    const details = document.createElement('details');
    details.className = 'admin-topic';
    details.dataset.key = `topic-${topic.id}`;

    const summary = document.createElement('summary');
    summary.textContent = `${index + 1}. ${topic.title}`;
    details.append(summary);

    if (topic.lessons.length === 0) {
        details.append(createEmptyNote('No lessons yet.'));
    }
    else {
        const list = document.createElement('ul');
        list.className = 'admin-lessons';
        list.append(...topic.lessons.map((lesson, lessonIndex) => createLessonItem(tree, topic, lesson, lessonIndex)));
        details.append(list);
    }

    if (isEditingStructure) {
        details.append(createAddForm({
            buttonText: 'Add lesson',
            inputLabel: `New lesson title in ${topic.title}`,
            placeholder: 'Lesson title',
            url: `${API_URL}/admin/topics/${topic.id}/lessons`,
            onAdded: (created) => handleLessonAdded(topic, created)
        }));
    }

    const treeItem = isEditingStructure ? makeTreeItem('topic', topic, moduleRow.topics, `module-${moduleRow.id}`) : null;
    return createTreeNode(details, 'admin-node-topic', treeItem, index, moduleRow.topics.length);
}

function createSection(tree, moduleRow, index, moduleLabel) {
    const details = document.createElement('details');
    details.className = 'admin-section';
    details.dataset.key = `module-${moduleRow.id}`;

    const summary = document.createElement('summary');
    summary.textContent = `${moduleLabel} ${index + 1}: ${moduleRow.title}`;
    details.append(summary);

    if (moduleRow.topics.length === 0) {
        details.append(createEmptyNote('No topics yet.'));
    }

    moduleRow.topics.forEach((topic, topicIndex) => {
        details.append(createTopic(tree, moduleRow, topic, topicIndex));
    });

    if (isEditingStructure) {
        details.append(createAddForm({
            buttonText: 'Add topic',
            inputLabel: `New topic title in ${moduleRow.title}`,
            placeholder: 'Topic title',
            url: `${API_URL}/admin/modules/${moduleRow.id}/topics`,
            onAdded: (created) => handleTopicAdded(moduleRow, created)
        }));
    }

    const treeItem = isEditingStructure ? makeTreeItem('module', moduleRow, tree.modules, null) : null;
    return createTreeNode(details, 'admin-node-section', treeItem, index, tree.modules.length);
}

function createTree(tree) {
    const { moduleLabel } = getLevelDetails(tree.level_name);
    const word = moduleLabel.toLowerCase();

    const parts = tree.modules.length === 0
        ? [createEmptyNote(`This subject has no ${word}s yet.`)]
        : tree.modules.map((moduleRow, index) => createSection(tree, moduleRow, index, moduleLabel));

    if (isEditingStructure) {
        parts.push(createAddForm({
            buttonText: `Add ${word}`,
            inputLabel: `New ${word} title`,
            placeholder: `${moduleLabel} title`,
            url: `${API_URL}/admin/subjects/${tree.id}/modules`,
            onAdded: handleSectionAdded
        }));
    }

    return parts;
}

// ---------- The panel: drawing the tree ----------

// Draws the tree from currentTree. Every change to the structure updates currentTree first, then calls this,
// so the panel always matches the data. Open sections and topics, and the highlighted lesson, survive the redraw.
function renderTree() {
    // The redraw replaces every inline form and menu, so any reference to an old one is dropped.
    closeOpenForm = null;
    openMenu = null;

    const openKeys = new Set(
        [...treeContainer.querySelectorAll('details[open]')].map((details) => details.dataset.key)
    );

    const parts = createTree(currentTree);

    if (isEditingStructure) {
        const note = document.createElement('p');
        note.className = 'admin-notice';
        note.textContent = 'Editing structure. Each change is saved as soon as you press its button.';
        parts.unshift(note);
    }

    treeContainer.replaceChildren(...parts);

    // Lets the CSS keep room on a lesson's second line for its icons, only while they exist.
    treeContainer.classList.toggle('is-editing', isEditingStructure);

    treeContainer.querySelectorAll('details').forEach((details) => {
        details.open = openKeys.has(details.dataset.key);
    });

    // The editor isn't reloaded, so only the highlight is put back.
    const lessonId = readPositiveParam('lesson');
    const currentLink = lessonId === null ? null : treeContainer.querySelector(`[data-lesson-id="${lessonId}"]`);

    if (currentLink) {
        currentLink.setAttribute('aria-current', 'page');
    }

    // With no lesson open, the right-hand side shows the subject's counts, and those change with the tree.
    // With a lesson open, its breadcrumb follows renames and moves.
    if (lessonId === null) {
        showSubjectSummary(currentTree);
    }
    else {
        refreshEditorPlace();
    }

    rememberCurrentPlace();
}

// The element that stands for an item in the tree: a section's or topic's title row, or a lesson's link.
function findTreeElement(key) {
    const element = treeContainer.querySelector(`[data-key="${key}"]`);

    return element?.tagName === 'DETAILS' ? element.querySelector('summary') : element;
}

// Makes one element in the tree flash briefly and brings it into view, so a change is easy to spot.
function flashInTree(element) {
    if (!element) {
        return;
    }

    element.classList.add('is-flash');
    element.scrollIntoView({ block: 'nearest' });
    setTimeout(() => element.classList.remove('is-flash'), 1500);
}

// After a redraw, opens whatever an item sits in, flashes it, and puts focus on it, because the button or form that had focus is gone.
// The item itself stays as it was, open or closed, unless openItself asks for it: a new section or topic opens,
// so its Add box is ready, but a renamed one stays closed if it was closed.
function revealInTree(key, { openItself = false } = {}) {
    const element = findTreeElement(key);

    if (!element) {
        return;
    }

    // A section's or topic's element is its summary, whose parent is its own <details>. A lesson's is its link.
    const ownDetails = element.tagName === 'SUMMARY' ? element.parentElement : null;

    if (ownDetails && openItself) {
        ownDetails.open = true;
    }

    let details = (ownDetails ?? element).parentElement.closest('details');

    while (details) {
        details.open = true;
        details = details.parentElement.closest('details');
    }

    flashInTree(element);
    element.focus({ preventScroll: true });
}

// Where a lesson sits, named as the tree names it: ["Section 1: Quadratics", "1. Geometry"].
// Null if the lesson isn't in the tree. The numbers come from each item's place in its list, like the tree's own numbers.
function describeLessonPlace(lessonId) {
    const found = findLesson(currentTree, lessonId);

    if (!found) {
        return null;
    }

    const { moduleLabel } = getLevelDetails(currentTree.level_name);
    const sectionNumber = currentTree.modules.indexOf(found.moduleRow) + 1;
    const topicNumber = found.moduleRow.topics.indexOf(found.topic) + 1;

    return [`${moduleLabel} ${sectionNumber}: ${found.moduleRow.title}`, `${topicNumber}. ${found.topic.title}`];
}

// Makes sure the tree can be seen. A panel the admin hid comes back. On a phone the tree is inside the drawer,
// so the drawer is opened by pressing its own button, which lets drawer.js handle the backdrop, focus and Escape.
function openDrawerIfUsed() {
    showHiddenPanel();

    const drawerToggle = document.querySelector('.drawer-toggle');
    const drawerIsUsed = drawerToggle && getComputedStyle(drawerToggle).display !== 'none';

    if (drawerIsUsed && drawerToggle.getAttribute('aria-expanded') === 'false') {
        drawerToggle.click();
    }
}

// Shows an item in the tree: whatever it sits in opens, the panel scrolls to it, it flashes, and focus moves to it.
// Used by the breadcrumb's "Show in structure" and by the needs attention list.
function showInTree(key) {
    openDrawerIfUsed();
    revealInTree(key);
}

// For a subject with nothing in it yet: turns editing on and puts focus on "+ Add section", with a flash to find it by.
function startAddingSections() {
    if (!isEditingStructure) {
        structureToggle.click();
    }

    openDrawerIfUsed();

    const addSectionButton = treeContainer.querySelector(':scope > .admin-add > .admin-add-button');

    if (addSectionButton) {
        flashInTree(addSectionButton);
        addSectionButton.focus({ preventScroll: true });
    }
}

// Saves this exact address for the admin home's Continue button, named by subject and lesson, such as "MATH › Factorising".
// Called after every lesson change and every tree redraw, so a renamed lesson or a deleted one is named correctly.
function rememberCurrentPlace() {
    const lessonId = readPositiveParam('lesson');
    const found = lessonId === null ? null : findLesson(currentTree, lessonId);
    const label = found ? `${currentTree.name} › ${found.lesson.title}` : currentTree.name;

    rememberAdminPlace(getCurrentPageAddress(), label);
}

// The button that turns the tree's editing controls on and off.
// aria-pressed tells a screen reader it is a switch, and whether it is on.
function createStructureToggle() {
    const button = createButton('Edit structure', 'button button-secondary button-small admin-structure-toggle');
    button.setAttribute('aria-pressed', 'false');

    button.addEventListener('click', () => {
        isEditingStructure = !isEditingStructure;
        button.setAttribute('aria-pressed', String(isEditingStructure));
        button.textContent = isEditingStructure ? 'Done editing' : 'Edit structure';
        renderTree();
    });

    structureToggle = button;
    return button;
}

// ---------- The tree: inline title forms (Add and Rename) ----------

// A small form for typing a title, used by Add and Rename. Only one is open at a time.
// send(title) makes the request. onSaved gets the server's answer. onClose puts back whatever the form replaced.
function createTitleForm({ inputLabel, placeholder, initialValue = '', send, onSaved, onClose }) {
    if (closeOpenForm) {
        closeOpenForm();
    }

    const form = document.createElement('form');
    form.className = 'admin-title-form';
    form.noValidate = true;

    const input = createTextInput(inputLabel, placeholder, TITLE_MAX_LENGTH);
    input.value = initialValue;

    const saveButton = createButton('Save', 'button button-small', 'submit');
    const cancelButton = createButton('Cancel', 'button button-secondary button-small');

    const actions = document.createElement('div');
    actions.className = 'admin-title-actions';
    actions.append(saveButton, cancelButton);

    const message = document.createElement('p');
    message.className = 'form-message';
    message.setAttribute('role', 'status');

    form.append(input, actions, message);

    let isSaving = false;

    function close() {
        clearItemNotice(form, message);

        if (closeOpenForm === close) {
            closeOpenForm = null;
        }

        form.remove();
        onClose();
    }

    closeOpenForm = close;

    // Nothing can be typed or pressed twice while the request is on its way.
    function setBusy(busy) {
        isSaving = busy;
        input.readOnly = busy;
        saveButton.disabled = busy;
        cancelButton.disabled = busy;
        saveButton.textContent = busy ? 'Saving...' : 'Save';
    }

    function fail(text) {
        showItemNotice(form, message, text, 'error');
        showToast(`Not saved. ${text}`, 'error');
        input.focus();
    }

    cancelButton.addEventListener('click', close);

    // Escape cancels. stopPropagation keeps the same key press from also closing the phone drawer.
    form.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !isSaving) {
            event.stopPropagation();
            close();
        }
    });

    // What was said about the last attempt stops being true as soon as something is typed.
    form.addEventListener('input', () => clearItemNotice(form, message));

    form.addEventListener('submit', async (event) => {
        event.preventDefault();

        if (isSaving) {
            return;
        }

        clearItemNotice(form, message);
        const title = input.value.trim();

        // The page checks first, so an obvious mistake doesn't cost a request. The server checks again.
        if (title === '') {
            input.setAttribute('aria-invalid', 'true');
            fail('Add a title.');
            return;
        }

        // A rename that changes nothing has nothing to send.
        if (initialValue !== '' && title === initialValue) {
            close();
            return;
        }

        setBusy(true);

        try {
            const { ok, status, data } = await send(title);

            if (status === 401) {
                describeExpiredSession(message, 'Save');
                return;
            }

            if (!ok) {
                fail(describeAdminFailure(status, data));
                return;
            }

            onSaved(data);
        }
        catch (err) {
            console.error(err);
            fail('Sorry, we could not reach the server. Please try again.');
        }
        finally {
            // After a success the tree is redrawn and this form is gone, so there is nothing to reset.
            if (saveButton.isConnected) {
                setBusy(false);
            }
        }
    });

    return {
        element: form,
        focus() {
            input.focus();
            input.select();
        }
    };
}

// The "Add …" button at the end of a list in the tree. Pressing it opens a title form in its place.
function createAddForm({ buttonText, inputLabel, placeholder, url, onAdded }) {
    const wrapper = document.createElement('div');
    wrapper.className = 'admin-add';

    const openButton = createButton(`+ ${buttonText}`, 'admin-add-button');

    openButton.addEventListener('click', () => {
        const titleForm = createTitleForm({
            inputLabel,
            placeholder,
            send: (title) => sendAdminJson(url, 'POST', { title }),
            onSaved: onAdded,
            onClose: () => {
                openButton.hidden = false;
                openButton.focus();
            }
        });

        openButton.hidden = true;
        wrapper.append(titleForm.element);
        titleForm.focus();
    });

    wrapper.append(openButton);
    return wrapper;
}

// ---------- The tree: adding ----------

// The create routes send back less than the tree route, so the parts a new item can't have yet are filled in here.
function handleSectionAdded(created) {
    currentTree.modules.push({ ...created, topics: [] });
    renderTree();
    revealInTree(`module-${created.id}`, { openItself: true });
    showToast(`${capitalize(getItemWord('module'))} "${created.title}" added.`);
}

// moduleRow is the same object that sits inside currentTree, so adding to its list changes currentTree.
function handleTopicAdded(moduleRow, created) {
    moduleRow.topics.push({ ...created, module_id: moduleRow.id, lessons: [] });
    renderTree();
    revealInTree(`topic-${created.id}`, { openItself: true });
    showToast(`Topic "${created.title}" added.`);
}

// A new lesson opens in the editor, so it can be filled in straight away.
// If the open lesson has unsaved changes, the admin decides first. Staying keeps them, and the new lesson flashes in the tree.
function handleLessonAdded(topic, created) {
    topic.lessons.push({ ...created, topic_id: topic.id, has_notes: false, video_count: 0 });
    renderTree();

    const wantsToLeave = !editorHasChanges() || window.confirm(
        'Lesson added. The lesson you are editing has unsaved changes. Leave it without saving and open the new lesson?'
    );

    if (!wantsToLeave) {
        revealInTree(`lesson-${created.id}`);
        showToast(`Lesson "${created.title}" added as a draft. Your unsaved changes are still here.`);
        return;
    }

    showToast(`Lesson "${created.title}" added as a draft.`);
    window.history.pushState(null, '', `admin-content.html?subject=${currentTree.id}&lesson=${created.id}`);
    selectLesson(created.id);
}

// ---------- The tree: renaming (sections and topics) ----------

// Opens a title form under the section's or topic's title, with its current title in it.
// The ⋯ menu is hidden while the form is open, and focus goes back to it when the form closes.
function startRename(item, menuWrapper, trigger) {
    // The menu sits beside the <details>, in the same wrapper.
    const details = menuWrapper.parentElement.querySelector(':scope > details');
    const summary = details.querySelector(':scope > summary');

    const titleForm = createTitleForm({
        inputLabel: `New title for ${item.title}`,
        placeholder: `${capitalize(getItemWord(item.kind))} title`,
        initialValue: item.title,
        send: (title) => sendAdminJson(`${API_URL}/admin/${ROUTE_SEGMENTS[item.kind]}/${item.id}`, 'PATCH', { title }),
        onSaved: (updated) => handleRenamed(item, updated),
        onClose: () => {
            menuWrapper.hidden = false;
            trigger.focus();
        }
    });

    // The form goes right under the title, and nothing opens by itself. A closed <details> shows only its title and hides
    // anything inside it, so there the form goes just after the <details>. An open one shows its contents, so there the form
    // goes inside, straight after the title, and not below the whole list.
    menuWrapper.hidden = true;

    if (details.open) {
        summary.after(titleForm.element);
    }
    else {
        details.after(titleForm.element);
    }

    titleForm.focus();
}

// renderTree also redraws the open lesson's breadcrumb, so a renamed section or topic shows there too.
function handleRenamed(item, updated) {
    item.ref.title = updated.title;
    renderTree();
    revealInTree(item.key);
    showToast(`Renamed to "${updated.title}".`);
}

// ---------- The tree: moving ----------

// Puts the items of one list into the order the server sent, keeping the same objects, so sections keep their topics
// and topics keep their lessons. Returns false if the server's list doesn't match this one, which means the list
// was changed somewhere else in the meantime.
function applyNewOrder(list, rows) {
    const byId = new Map(list.map((entry) => [entry.id, entry]));

    if (rows.length !== list.length || rows.some((row) => !byId.has(row.id))) {
        return false;
    }

    const reordered = rows.map((row) => Object.assign(byId.get(row.id), row));
    list.splice(0, list.length, ...reordered);
    return true;
}

// The element that slides when an item moves: a section's or topic's wrapper (so its ⋯ button moves with it),
// or a lesson's whole row. closest() finds the nearest of the two above the keyed element.
function getSlideTarget(key) {
    const element = treeContainer.querySelector(`[data-key="${key}"]`);

    return element?.closest('li, .admin-node') ?? element;
}

// Where each item of a list sits on the screen right now, by key, so a move can slide from the old places to the new ones.
function measureList(item) {
    return new Map(item.list.map((entry) => {
        const key = `${item.kind}-${entry.id}`;
        return [key, getSlideTarget(key)?.getBoundingClientRect().top];
    }));
}

// The same idea as the video list: after the redraw, each item starts where it was and slides to where it is now.
// "before" holds the old places, measured before the tree was redrawn. Reduced motion means no slide.
function showTreeMove(before) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
    }

    before.forEach((oldTop, key) => {
        const target = getSlideTarget(key);

        if (!target || oldTop === undefined) {
            return;
        }

        const distance = oldTop - target.getBoundingClientRect().top;

        if (distance !== 0) {
            target.animate(
                [{ transform: `translateY(${distance}px)` }, { transform: 'none' }],
                { duration: 300, easing: 'ease' }
            );
        }
    });
}

// After a move, focus goes back to where the admin was: a lesson's arrow (or the nearest one that still works),
// or a section's or topic's ⋯ button, since its menu closed when the choice was made.
function focusAfterMove(item, direction) {
    const controls = treeContainer.querySelector(`[data-for="${item.key}"]`);

    if (!controls) {
        return;
    }

    const order = item.kind === 'lesson'
        ? (direction === 'up' ? ['up', 'down', 'delete'] : ['down', 'up', 'delete'])
        : ['menu'];

    const button = order
        .map((action) => controls.querySelector(`[data-action="${action}"]`))
        .find((candidate) => candidate && !candidate.disabled);

    button?.focus({ preventScroll: true });
    flashInTree(findTreeElement(item.key));
}

async function moveItem(item, direction) {
    if (isTreeBusy) {
        return;
    }

    isTreeBusy = true;

    try {
        const { ok, status, data } = await sendAdminJson(
            `${API_URL}/admin/${ROUTE_SEGMENTS[item.kind]}/${item.id}/move`,
            'POST',
            { direction }
        );

        if (status === 401) {
            reportExpiredInTree();
            return;
        }

        if (!ok) {
            showToast(`Not moved. ${describeAdminFailure(status, data)}`, 'error');
            return;
        }

        // Measured before anything changes on the screen, so the slide starts from where the items really were.
        const before = measureList(item);

        if (!applyNewOrder(item.list, data)) {
            showToast('This list was changed somewhere else. Reload the page to see the current order.', 'error');
            return;
        }

        renderTree();
        showTreeMove(before);
        focusAfterMove(item, direction);

        const position = item.list.indexOf(item.ref) + 1;
        showToast(`Moved to position ${position} of ${item.list.length}.`);
    }
    catch (err) {
        console.error(err);
        showToast('Not moved. Sorry, we could not reach the server. Please try again.', 'error');
    }
    finally {
        isTreeBusy = false;
    }
}

// ---------- The tree: deleting ----------

// The delete confirmation is a native <dialog>, which keeps keyboard focus inside it while it is open.
function getDeleteDialog() {
    if (deleteDialog) {
        return deleteDialog;
    }

    deleteDialog = document.createElement('dialog');
    deleteDialog.className = 'admin-dialog';
    deleteDialog.setAttribute('aria-labelledby', 'delete-dialog-title');

    // Escape closes a dialog by itself. While a delete is on its way it stays open, so the answer has somewhere to go.
    deleteDialog.addEventListener('cancel', (event) => {
        if (isTreeBusy) {
            event.preventDefault();
        }
    });

    // The same Escape press must not also close the phone drawer behind the dialog.
    deleteDialog.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
        }
    });

    // Focus goes back to the button that opened the dialog, if that button is still on the page.
    deleteDialog.addEventListener('close', () => {
        if (deleteReturnFocus?.isConnected) {
            deleteReturnFocus.focus({ preventScroll: true });
        }

        deleteReturnFocus = null;
    });

    document.body.append(deleteDialog);
    return deleteDialog;
}

// Whether an item is, or contains, a given lesson.
function containsLesson(item, lessonId) {
    if (item.kind === 'lesson') {
        return item.id === lessonId;
    }

    if (item.kind === 'topic') {
        return item.ref.lessons.some((lesson) => lesson.id === lessonId);
    }

    return item.ref.topics.some((topic) => topic.lessons.some((lesson) => lesson.id === lessonId));
}

// What deleting an item would take with it, as lines for the confirmation. The counts come from the impact routes.
function describeLosses(kind, impact) {
    if (kind === 'lesson') {
        return [
            countText(impact.video_count, 'video'),
            `Completed marks from ${countText(impact.students_completed, 'student')}`
        ];
    }

    const lines = [];

    if (kind === 'module') {
        lines.push(countText(impact.topic_count, 'topic'));
    }

    lines.push(
        countText(impact.lesson_count, 'lesson'),
        countText(impact.video_count, 'video'),
        `Progress for ${countText(impact.students_affected, 'student')}`
    );

    return lines;
}

// Asks the server what would be lost, shows it, and deletes only after the admin confirms.
// The page can refuse early when it already knows the answer, but the server checks again and its answer is the one that counts.
async function openDeleteDialog(item, opener) {
    if (isTreeBusy) {
        return;
    }

    const dialog = getDeleteDialog();
    const word = getItemWord(item.kind);
    const url = `${API_URL}/admin/${ROUTE_SEGMENTS[item.kind]}/${item.id}`;

    const heading = document.createElement('h2');
    heading.id = 'delete-dialog-title';
    heading.textContent = `Delete ${word} "${item.title}"?`;

    const status = document.createElement('p');
    status.textContent = 'Checking what would be deleted...';

    const cancelButton = createButton('Cancel', 'button button-secondary');
    cancelButton.addEventListener('click', () => dialog.close());

    const actions = document.createElement('div');
    actions.className = 'admin-dialog-actions';
    actions.append(cancelButton);

    dialog.dataset.for = item.key;
    dialog.replaceChildren(heading, status, actions);
    deleteReturnFocus = opener;
    dialog.showModal();
    cancelButton.focus();

    let impact;

    try {
        impact = await fetchAdminJson(`${url}/impact`);
    }
    catch (err) {
        console.error(err);

        if (!dialog.open || dialog.dataset.for !== item.key) {
            return;
        }

        if (err.status === 401) {
            describeExpiredSession(status, 'Delete');
        }
        else if (err.status === 404) {
            status.textContent = `This ${word} no longer exists. Reload the page to see the current list.`;
        }
        else {
            status.textContent = 'Sorry, we could not check what would be deleted. Please try again.';
        }

        cancelButton.textContent = 'Close';
        return;
    }

    // The admin closed the dialog, or opened another one, while the counts were loading.
    if (!dialog.open || dialog.dataset.for !== item.key) {
        return;
    }

    const liveCount = item.kind === 'lesson' ? (impact.is_published ? 1 : 0) : impact.live_lesson_count;

    if (liveCount > 0) {
        status.textContent = item.kind === 'lesson'
            ? 'This lesson is live. Unpublish it first, then delete it.'
            : `This ${word} has ${countText(liveCount, 'live lesson')}. Unpublish ${liveCount === 1 ? 'it' : 'them'} first, then delete the ${word}.`;
        cancelButton.textContent = 'Close';
        return;
    }

    const students = item.kind === 'lesson' ? impact.students_completed : impact.students_affected;
    const openLessonId = readPositiveParam('lesson');
    const closesEditor = openLessonId !== null && containsLesson(item, openLessonId);

    const intro = document.createElement('p');
    intro.textContent = 'This permanently deletes:';

    const losses = document.createElement('ul');
    losses.className = 'admin-dialog-list';
    losses.append(...describeLosses(item.kind, impact).map((line) => {
        const entry = document.createElement('li');
        entry.textContent = line;
        return entry;
    }));

    const warning = document.createElement('p');
    warning.textContent = 'This can\'t be undone.';

    if (closesEditor) {
        warning.textContent += editorHasChanges()
            ? ' The lesson open in the editor is part of this and will close. Its unsaved changes will be lost.'
            : ' The lesson open in the editor is part of this and will close.';
    }

    const form = document.createElement('form');
    form.noValidate = true;

    // Losing students' progress is the costliest mistake, so it takes typing the title, and not just one click.
    let confirmInput = null;

    if (students > 0) {
        const label = document.createElement('label');
        label.htmlFor = 'delete-confirm';
        label.textContent = `Type "${item.title}" to confirm`;

        confirmInput = document.createElement('input');
        confirmInput.type = 'text';
        confirmInput.id = 'delete-confirm';
        confirmInput.autocomplete = 'off';

        form.append(label, confirmInput);
    }

    const message = document.createElement('p');
    message.className = 'form-message';
    message.setAttribute('role', 'alert');

    const deleteButton = createButton(`Delete ${word}`, 'button button-delete', 'submit');
    actions.append(deleteButton);
    form.append(message, actions);

    dialog.replaceChildren(heading, intro, losses, warning, form);

    // The safe choice gets focus: the confirmation box if there is one, otherwise Cancel, never Delete.
    (confirmInput ?? cancelButton).focus();

    confirmInput?.addEventListener('input', () => {
        confirmInput.removeAttribute('aria-invalid');
        message.textContent = '';
    });

    function setBusy(busy) {
        isTreeBusy = busy;
        deleteButton.disabled = busy;
        cancelButton.disabled = busy;
        deleteButton.textContent = busy ? 'Deleting...' : `Delete ${word}`;
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();

        if (isTreeBusy) {
            return;
        }

        if (confirmInput && confirmInput.value.trim() !== item.title) {
            confirmInput.setAttribute('aria-invalid', 'true');
            message.textContent = 'Type the title exactly as shown to confirm.';
            confirmInput.focus();
            return;
        }

        setBusy(true);

        try {
            const { ok, status: responseStatus, data } = await sendAdminJson(url, 'DELETE');

            if (responseStatus === 401) {
                describeExpiredSession(message, 'Delete');
                return;
            }

            if (!ok) {
                message.textContent = describeAdminFailure(responseStatus, data);
                return;
            }

            // The button that opened the dialog is about to disappear, so handleDeleted decides where focus goes.
            deleteReturnFocus = null;
            setBusy(false);
            dialog.close();
            handleDeleted(item, closesEditor);
        }
        catch (err) {
            console.error(err);
            message.textContent = 'Sorry, we could not reach the server. Please try again.';
        }
        finally {
            if (dialog.open) {
                setBusy(false);
            }
        }
    });
}

function handleDeleted(item, closesEditor) {
    const index = item.list.indexOf(item.ref);

    if (index !== -1) {
        item.list.splice(index, 1);
    }

    // The deleted lesson, or the one inside what was deleted, can't stay in the editor.
    if (closesEditor) {
        window.history.pushState(null, '', `admin-content.html?subject=${currentTree.id}`);
        selectLesson(null);
    }

    renderTree();

    // Focus goes to the parent's title row, or to the switch when a whole section was deleted.
    const parent = item.parentKey ? findTreeElement(item.parentKey) : null;
    (parent ?? structureToggle).focus({ preventScroll: true });

    showToast(`${capitalize(getItemWord(item.kind))} "${item.title}" deleted.`);
}

// ---------- The right-hand side: the subject ----------

function showSubjectSummary(tree) {
    const { moduleLabel } = getLevelDetails(tree.level_name);
    const topics = tree.modules.flatMap((moduleRow) => moduleRow.topics);
    const lessons = topics.flatMap((topic) => topic.lessons);
    const live = lessons.filter((lesson) => lesson.is_published).length;
    const drafts = lessons.length - live;

    const heading = document.createElement('h1');
    heading.textContent = tree.name;

    const level = document.createElement('p');
    level.className = 'topic-progress-summary';
    level.textContent = tree.level_name;

    const stats = document.createElement('ul');
    stats.className = 'course-stats';

    [
        countText(tree.modules.length, moduleLabel.toLowerCase()),
        countText(topics.length, 'topic'),
        `${live} live`,
        countText(drafts, 'draft')
    ].forEach((text) => {
        const item = document.createElement('li');
        item.textContent = text;
        stats.append(item);
    });

    const hint = document.createElement('p');
    hint.textContent = 'Choose a lesson in the list to see it here.';

    // This subject's list. On this page, a lesson opens in the editor and a section or topic is shown in the tree,
    // without leaving the page. No lesson is open while the summary shows, so there are no unsaved changes to lose.
    const attention = document.createElement('section');
    attention.className = 'admin-attention';

    mainArea.replaceChildren(heading, level, stats, hint, attention);

    showAttentionList(attention, {
        subjectId: tree.id,
        actions: {
            openLesson: (lessonId) => {
                window.history.pushState(null, '', `admin-content.html?subject=${tree.id}&lesson=${lessonId}`);
                selectLesson(lessonId);
            },
            reveal: showInTree,
            startEditing: startAddingSections
        }
    });
}

// ---------- Video helpers ----------

// A rough check before sending: a Bunny video ID, or an https address on Bunny's player.
// The server does the exact check, including that the video belongs to this library, which the page doesn't know.
const BUNNY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUNNY_VIDEO_MESSAGE = 'Paste a Bunny Stream embed address, or just the video ID.';

function looksLikeBunnyVideo(value) {
    if (BUNNY_ID_PATTERN.test(value)) {
        return true;
    }

    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname.endsWith('.mediadelivery.net');
    }
    catch {
        return false;
    }
}

// The list of a lesson's videos, with adding, renaming, moving and removing. Each change is saved to the server at once.
// Every video is a Bunny Stream video: an admin pastes its embed address or video ID.
// onChange is told the new list after every change, so the rest of the editor can follow.
function createVideoManager(lessonId, initialVideos, onChange) {
    let videos = initialVideos.map((video) => ({ ...video }));
    let isBusy = false;
    let rows = [];

    // ----- The pieces that stay on the page -----

    const section = document.createElement('section');
    section.className = 'admin-videos';

    const heading = document.createElement('h2');
    heading.textContent = 'Videos';
    // Focus can be sent here when a row is removed, because that row's own buttons are gone.
    heading.tabIndex = -1;

    const hint = document.createElement('p');
    hint.className = 'admin-empty';
    hint.textContent = 'Upload videos in Bunny Stream first, then paste each one\'s embed address here. Each change is saved as soon as you press its button.';

    const list = document.createElement('ul');
    list.className = 'admin-video-list';
    list.setAttribute('role', 'list');

    const emptyNote = createEmptyNote('No videos yet.');

    const listMessage = document.createElement('p');
    listMessage.className = 'form-message';
    listMessage.setAttribute('role', 'status');

    const addForm = document.createElement('form');
    addForm.className = 'admin-video admin-video-add';
    addForm.noValidate = true;

    const addHeading = document.createElement('h3');
    addHeading.textContent = 'Add a video';

    const addTitle = createTextInput('New video title', 'Title (optional)', TITLE_MAX_LENGTH);
    const addSource = createTextInput('New video: Bunny embed address or video ID', 'Bunny embed address or video ID', VIDEO_LINK_MAX_LENGTH);
    const addButton = createButton('Add video', 'button button-small', 'submit');

    const addMessage = document.createElement('p');
    addMessage.className = 'form-message';
    addMessage.setAttribute('role', 'status');

    addForm.append(addHeading, addTitle, addSource, addButton, addMessage);
    section.append(heading, hint, list, emptyNote, listMessage, addForm);

    // ----- Messages: under the item they are about, and floating over the page -----

    // The item a message belongs to: a video row, the add box, or the list's own message line.
    function ownerOf(target) {
        return target.closest('.admin-video') ?? target;
    }

    function showIn(target, text, kind = 'info') {
        showItemNotice(ownerOf(target), target, text, kind);
    }

    function clearOwner(owner, target) {
        clearItemNotice(owner, target);
    }

    function succeed(target, text) {
        showIn(target, text, 'success');
        showToast(text);
    }

    // Says what went wrong under the item that caused it, outlines that item, brings it into view,
    // and floats a short message that names it.
    function fail(owner, target, label, text) {
        showIn(target, text, 'error');
        scrollToElement(owner);
        showToast(`${label}: ${text}`, 'error');
    }

    // Runs one change, and only one at a time. Returns what the server sent back, or false if nothing was saved.
    async function run({ label, owner, target, buttonName, work }) {
        if (isBusy) {
            return false;
        }

        isBusy = true;
        showIn(listMessage, '');
        showIn(target, 'Saving...', 'busy');

        try {
            const { ok, status, data } = await work();

            if (status === 401) {
                describeExpiredSession(target, buttonName);
                owner.classList.add('has-error');
                scrollToElement(owner);
                return false;
            }

            if (!ok) {
                fail(owner, target, label, describeAdminFailure(status, data));
                return false;
            }

            return data;
        }
        catch (err) {
            console.error(err);
            fail(owner, target, label, 'Sorry, we could not save that. Please try again.');
            return false;
        }
        finally {
            isBusy = false;
        }
    }

    // ----- Unsaved typing -----

    // Redrawing the list would throw away what is typed in a row, so changes to the list wait until it is saved.
    // The row being changed is left out when its own typing doesn't matter.
    function refuseWhileEditing(exceptRow) {
        const dirty = rows.find((row) => row !== exceptRow && row.isDirty());

        if (!dirty) {
            return false;
        }

        showIn(dirty.message, 'This video has unsaved changes. Save it, or undo the changes, first.', 'error');
        scrollToElement(dirty.element);
        showToast(`${dirty.label} has unsaved changes. Save it first.`, 'error');
        return true;
    }

    function hasChanges() {
        return rows.some((row) => row.isDirty()) || addTitle.value.trim() !== '' || addSource.value.trim() !== '';
    }

    // ----- Showing what changed -----

    function flashRow(videoId) {
        const item = list.querySelector(`[data-video-id="${videoId}"]`);

        if (!item) {
            return;
        }

        item.classList.add('is-flash');
        item.scrollIntoView({ block: 'nearest' });
        setTimeout(() => item.classList.remove('is-flash'), 1500);
    }

    // Makes a move easy to see: the rows slide from where they were to where they are now, and the moved video flashes.
    // "before" holds each row's place on the screen from before the list was redrawn.
    function showMove(before, movedId) {
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        [...list.children].forEach((item) => {
            const distance = before.get(item.dataset.videoId) - item.getBoundingClientRect().top;

            if (!reduced && distance !== 0) {
                item.animate(
                    [{ transform: `translateY(${distance}px)` }, { transform: 'none' }],
                    { duration: 300, easing: 'ease' }
                );
            }
        });

        flashRow(movedId);
    }

    // After the list is redrawn, focus goes back to the button that was used, or to the nearest one that still works.
    function focusRow(videoId, preferred) {
        const item = list.querySelector(`[data-video-id="${videoId}"]`);

        if (!item) {
            return;
        }

        const order = preferred === 'up' ? ['up', 'down'] : ['down', 'up'];

        for (const action of order) {
            const button = item.querySelector(`[data-action="${action}"]`);

            if (button && !button.disabled) {
                button.focus({ preventScroll: true });
                return;
            }
        }

        item.querySelector('input').focus({ preventScroll: true });
    }

    // ----- Changing the list -----

    async function moveVideo(video, row, direction) {
        clearOwner(row.element, row.message);

        if (refuseWhileEditing()) {
            return;
        }

        const before = new Map([...list.children].map((item) => [item.dataset.videoId, item.getBoundingClientRect().top]));

        const result = await run({
            label: row.label,
            owner: row.element,
            target: row.message,
            buttonName: direction === 'up' ? 'Move up' : 'Move down',
            work: () => sendAdminJson(`${API_URL}/admin/videos/${video.id}/move`, 'POST', { direction })
        });

        if (result === false) {
            return;
        }

        videos = result;
        renderRows();
        showMove(before, video.id);
        focusRow(video.id, direction);

        const newRow = rows.find((item) => item.videoId === video.id);
        const position = videos.findIndex((item) => item.id === video.id) + 1;

        succeed(newRow.message, `Moved to position ${position} of ${videos.length}.`);
        onChange(videos);
    }

    async function removeVideo(video, row) {
        clearOwner(row.element, row.message);

        if (refuseWhileEditing(row)) {
            return;
        }

        if (!window.confirm('Remove this video from the lesson?')) {
            return;
        }

        const result = await run({
            label: row.label,
            owner: row.element,
            target: row.message,
            buttonName: 'Remove',
            work: () => sendAdminJson(`${API_URL}/admin/videos/${video.id}`, 'DELETE')
        });

        if (result === false) {
            return;
        }

        videos = result;
        renderRows();

        // The removed row's buttons are gone, so focus goes to the heading, without putting a cursor in a box.
        heading.focus({ preventScroll: true });
        succeed(listMessage, `${row.label} removed.`);
        onChange(videos);
    }

    // ----- Drawing the list -----

    function createRow(video, index) {
        const label = `Video ${index + 1}`;

        const item = document.createElement('li');
        item.className = 'admin-video';
        item.dataset.videoId = video.id;

        const form = document.createElement('form');
        form.noValidate = true;

        const name = document.createElement('p');
        name.className = 'admin-video-name';
        name.textContent = label;

        const titleInput = createTextInput(`${label} title`, 'Title (optional)', TITLE_MAX_LENGTH);
        titleInput.value = video.title ?? '';

        const sourceInput = createTextInput(`${label}: Bunny embed address or video ID`, 'Bunny embed address or video ID', VIDEO_LINK_MAX_LENGTH);
        sourceInput.value = video.bunny_video_id ?? '';

        const actions = document.createElement('div');
        actions.className = 'admin-video-actions';

        const saveButton = createButton('Save', 'button button-small', 'submit');
        const upButton = createButton('Move up', 'button button-secondary button-small');
        const downButton = createButton('Move down', 'button button-secondary button-small');
        const removeButton = createButton('Remove', 'button button-secondary button-danger button-small');

        // Opens Bunny's player in a new tab, to check it's the right video. Only a Bunny video has a player address.
        const previewLink = document.createElement('a');
        previewLink.className = 'button button-secondary button-small';
        previewLink.href = video.embed_url ?? '#';
        previewLink.target = '_blank';
        previewLink.rel = 'noopener noreferrer';
        previewLink.textContent = 'Preview';
        previewLink.hidden = !video.embed_url;

        upButton.dataset.action = 'up';
        downButton.dataset.action = 'down';
        removeButton.dataset.action = 'remove';

        // The ends of the list have nowhere further to go.
        upButton.disabled = index === 0;
        downButton.disabled = index === videos.length - 1;

        // This row's own message, under it, so an error is shown next to the video that caused it.
        const rowMessage = document.createElement('p');
        rowMessage.className = 'form-message';
        rowMessage.setAttribute('role', 'status');

        actions.append(saveButton, previewLink, upButton, downButton, removeButton);
        form.append(name, titleInput, sourceInput, actions, rowMessage);
        item.append(form);

        const row = {
            videoId: video.id,
            label,
            element: item,
            message: rowMessage,
            isDirty: () => titleInput.value.trim() !== (video.title ?? '') || sourceInput.value.trim() !== (video.bunny_video_id ?? '')
        };

        rows.push(row);

        // What was said about the last action stops being true as soon as something is typed.
        form.addEventListener('input', (event) => {
            event.target.removeAttribute('aria-invalid');
            clearOwner(item, rowMessage);
        });

        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            clearOwner(item, rowMessage);

            const title = titleInput.value.trim();
            const source = sourceInput.value.trim();
            const sourceChanged = source !== (video.bunny_video_id ?? '');

            if (sourceChanged && !looksLikeBunnyVideo(source)) {
                sourceInput.setAttribute('aria-invalid', 'true');
                sourceInput.focus({ preventScroll: true });
                fail(item, rowMessage, label, BUNNY_VIDEO_MESSAGE);
                return;
            }

            // A new source redraws the list (the Preview link changes), which would throw away
            // what is typed in other rows, so it waits until they are saved, like moving does.
            if (sourceChanged && refuseWhileEditing(row)) {
                return;
            }

            // Only what changed is sent. A blank title is sent as null, which means "no title".
            const changes = {};

            if (title !== (video.title ?? '')) {
                changes.title = title === '' ? null : title;
            }

            if (sourceChanged) {
                changes.bunny_video = source;
            }

            if (Object.keys(changes).length === 0) {
                showIn(rowMessage, 'No changes to save.');
                return;
            }

            const result = await run({
                label,
                owner: item,
                target: rowMessage,
                buttonName: 'Save',
                work: () => sendAdminJson(`${API_URL}/admin/videos/${video.id}`, 'PATCH', changes)
            });

            if (result === false) {
                return;
            }

            // The server's answer is the truth: the stored ID (always lower case) and its player address.
            Object.assign(video, result);

            if (sourceChanged) {
                renderRows();
                flashRow(video.id);

                const newRow = rows.find((entry) => entry.videoId === video.id);
                succeed(newRow.message, `${label} saved.`);
            }
            else {
                titleInput.value = video.title ?? '';
                succeed(rowMessage, `${label} saved.`);
            }

            onChange(videos);
        });

        upButton.addEventListener('click', () => moveVideo(video, row, 'up'));
        downButton.addEventListener('click', () => moveVideo(video, row, 'down'));
        removeButton.addEventListener('click', () => removeVideo(video, row));

        return item;
    }

    function renderRows() {
        rows = [];
        list.replaceChildren(...videos.map((video, index) => createRow(video, index)));
        emptyNote.hidden = videos.length > 0;
    }

    // ----- Adding a video -----

    addForm.addEventListener('input', (event) => {
        event.target.removeAttribute('aria-invalid');
        clearOwner(addForm, addMessage);
    });

    addForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        clearOwner(addForm, addMessage);

        if (refuseWhileEditing()) {
            return;
        }

        const title = addTitle.value.trim();
        const source = addSource.value.trim();

        // The page catches obvious mistakes, so they don't cost a request. The server checks the video belongs to this library.
        if (!looksLikeBunnyVideo(source)) {
            addSource.setAttribute('aria-invalid', 'true');
            addSource.focus({ preventScroll: true });
            fail(addForm, addMessage, 'New video', BUNNY_VIDEO_MESSAGE);
            return;
        }

        const body = title === '' ? { bunny_video: source } : { title, bunny_video: source };

        const result = await run({
            label: 'New video',
            owner: addForm,
            target: addMessage,
            buttonName: 'Add video',
            work: () => sendAdminJson(`${API_URL}/admin/lessons/${lessonId}/videos`, 'POST', body)
        });

        if (result === false) {
            return;
        }

        videos.push(result);
        renderRows();

        addTitle.value = '';
        addSource.value = '';

        // Focus stays where it was, so several videos can be added one after another.
        flashRow(result.id);
        succeed(addMessage, `Video ${videos.length} added.`);
        onChange(videos);
    });

    renderRows();

    return { element: section, hasChanges };
}

// ---------- The lesson editor ----------

// What a lesson needs before students can see it. This mirrors the server's rules, and the server's answer is the one that counts.
function getPublishChecklist({ title, notes, videoCount }) {
    return [
        { label: 'A title', met: title.trim() !== '' },
        { label: 'Notes or at least one video', met: notes.trim() !== '' || videoCount > 0 }
    ];
}

// The editor for one lesson. Everything it needs lives inside this function, so each lesson gets a fresh one.
function showLessonEditor(lesson) {
    savedLesson = {
        id: lesson.id,
        title: lesson.title,
        notes: lesson.note_content ?? '',
        isFree: lesson.is_free
    };

    // Whether the lesson is live, how many videos it has, and whether a status change is in progress.
    let isLive = lesson.is_published;
    let videoCount = lesson.videos.length;
    let isChangingStatus = false;

    // ----- Where the lesson sits -----

    // A breadcrumb is a <nav> with a list, so a screen reader announces it as a set of places, in order.
    const place = document.createElement('nav');
    place.className = 'admin-breadcrumb';
    place.setAttribute('aria-label', 'Where this lesson sits');

    const placeList = document.createElement('ol');

    const showInTreeButton = createButton('Show in structure', 'admin-link-button');
    showInTreeButton.addEventListener('click', () => showInTree(`lesson-${lesson.id}`));

    place.append(placeList, showInTreeButton);

    // Drawn from currentTree, so a renamed topic or a moved section shows here straight away.
    // If the lesson can't be found in the tree, the topic name the server sent is shown instead.
    function renderPlace() {
        const parts = describeLessonPlace(lesson.id) ?? [lesson.topic_title];

        placeList.replaceChildren(...parts.map((text) => {
            const item = document.createElement('li');
            item.textContent = text;
            return item;
        }));
    }

    // ----- The heading, the status and the live notice -----

    const heading = document.createElement('h1');
    heading.textContent = 'Edit lesson';

    // The badge is filled in by renderStatus, because it changes when the lesson is published or unpublished.
    const statusBadge = document.createElement('span');
    const unsavedBadge = createBadge('Unsaved changes', 'badge-unsaved');
    unsavedBadge.hidden = true;

    const titleRow = document.createElement('div');
    titleRow.className = 'lesson-title-row';
    titleRow.append(heading, statusBadge, unsavedBadge);

    // Always created, and shown only while the lesson is live.
    const notice = document.createElement('p');
    notice.className = 'admin-notice';
    notice.textContent = 'This lesson is live. Students see changes as soon as you save.';

    // ----- The form -----

    const form = document.createElement('form');
    form.className = 'admin-form';
    form.noValidate = true;

    const titleField = document.createElement('div');
    titleField.className = 'form-field';

    const titleLabel = document.createElement('label');
    titleLabel.htmlFor = 'lesson-title';
    titleLabel.textContent = 'Title';

    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.id = 'lesson-title';
    titleInput.maxLength = TITLE_MAX_LENGTH;
    titleInput.autocomplete = 'off';
    titleInput.value = savedLesson.title;
    titleInput.setAttribute('aria-describedby', 'lesson-title-error');

    const titleCount = document.createElement('small');

    const titleError = document.createElement('p');
    titleError.className = 'form-message';
    titleError.id = 'lesson-title-error';

    titleField.append(titleLabel, titleInput, titleCount, titleError);

    const notesField = document.createElement('div');
    notesField.className = 'form-field';

    const notesLabel = document.createElement('label');
    notesLabel.htmlFor = 'lesson-notes';
    notesLabel.textContent = 'Notes';

    const notesInput = document.createElement('textarea');
    notesInput.id = 'lesson-notes';
    notesInput.rows = 14;
    notesInput.value = savedLesson.notes;
    notesInput.setAttribute('aria-describedby', 'lesson-notes-error');

    const notesHint = document.createElement('small');
    notesHint.textContent = 'Use the buttons, or type the marks yourself: **bold**, *italic*, # heading, - list, 1. list, $maths$. '
        + 'Type \\$ for a dollar sign. Pasting from Word or Google Docs keeps headings, lists, bold and italic.';

    const notesError = document.createElement('p');
    notesError.className = 'form-message';
    notesError.id = 'lesson-notes-error';

    // The toolbar types marks into the box, the maths buttons open the maths builder, a formatted paste keeps its
    // formatting (and says so in the paste note), and the preview shows the notes as students will see them.
    const notesTools = createNotesEditor(notesInput);

    const notesWriting = document.createElement('div');
    notesWriting.className = 'notes-editor-writing';
    notesWriting.append(notesTools.toolbar, notesInput, notesTools.pasteNote, notesHint, notesError);

    const notesLayout = document.createElement('div');
    notesLayout.className = 'notes-editor';
    notesLayout.append(notesWriting, notesTools.preview);

    notesField.append(notesLabel, notesLayout);

    const freeLabel = document.createElement('label');
    freeLabel.className = 'admin-checkbox';

    const freeInput = document.createElement('input');
    freeInput.type = 'checkbox';
    freeInput.checked = savedLesson.isFree;

    const freeText = document.createElement('span');
    freeText.textContent = 'Free preview: anyone can open this lesson without logging in';

    freeLabel.append(freeInput, freeText);

    const saveButton = document.createElement('button');
    saveButton.type = 'submit';
    saveButton.textContent = 'Save';

    const saveMessage = document.createElement('p');
    saveMessage.className = 'form-message';
    saveMessage.setAttribute('role', 'status');

    form.append(titleField, notesField, freeLabel, saveButton, saveMessage);

    // ----- The publishing box -----

    const statusSection = document.createElement('section');
    statusSection.className = 'admin-status';

    const statusHeading = document.createElement('h2');
    statusHeading.textContent = 'Publishing';

    const statusText = document.createElement('p');

    const checklist = document.createElement('ul');
    checklist.className = 'admin-checklist';
    checklist.setAttribute('role', 'list');

    const statusButton = document.createElement('button');
    statusButton.type = 'button';

    const statusMessage = document.createElement('p');
    statusMessage.className = 'form-message';
    statusMessage.setAttribute('role', 'status');

    statusSection.append(statusHeading, statusText, checklist, statusButton, statusMessage);

    // ----- What is known about the lesson -----

    const lastEditedValue = document.createElement('dd');
    lastEditedValue.textContent = formatDate(lesson.updated_at);

    const videosValue = document.createElement('dd');
    videosValue.textContent = String(videoCount);

    // The topic isn't listed here any more: the breadcrumb at the top shows it, with its section.
    const facts = document.createElement('dl');
    facts.className = 'admin-facts';

    [['Videos', videosValue], ['Last edited', lastEditedValue]].forEach(([name, valueElement]) => {
        const term = document.createElement('dt');
        term.textContent = name;
        facts.append(term, valueElement);
    });

    // ----- Deleting -----

    const deleteSection = document.createElement('section');
    deleteSection.className = 'admin-danger-zone';

    const deleteHeading = document.createElement('h2');
    deleteHeading.textContent = 'Delete lesson';

    const deleteText = document.createElement('p');
    deleteText.textContent = 'Removes this lesson, its videos and every student\'s completed mark for it. A live lesson must be unpublished first.';

    const deleteButton = createButton('Delete lesson', 'button button-secondary button-danger');

    // The same confirmation as the tree's Delete button, so the rules and the warning are written once.
    deleteButton.addEventListener('click', () => {
        const found = findLesson(currentTree, lesson.id);

        if (found) {
            openDeleteDialog(makeTreeItem('lesson', found.lesson, found.topic.lessons, `topic-${found.topic.id}`), deleteButton);
        }
    });

    deleteSection.append(deleteHeading, deleteText, deleteButton);

    // ----- Changes, and what the page says about them -----

    function hasChanges() {
        return titleInput.value.trim() !== savedLesson.title
            || notesInput.value !== savedLesson.notes
            || freeInput.checked !== savedLesson.isFree;
    }

    // Everything that depends on the lesson's status and its saved content, drawn in one place.
    function renderStatus() {
        const items = getPublishChecklist({ title: savedLesson.title, notes: savedLesson.notes, videoCount });

        // Typed changes aren't part of the saved lesson, so the list says so, in the same place as every other to-do.
        if (!isLive && hasChanges()) {
            items.push({ label: 'Save your changes', met: false });
        }

        statusBadge.className = isLive ? 'badge badge-live' : 'badge badge-draft';
        statusBadge.textContent = isLive ? 'Live' : 'Draft';
        notice.hidden = !isLive;

        statusText.textContent = isLive
            ? 'Live: students can see this lesson.'
            : 'Draft: only you can see this lesson.';

        checklist.hidden = isLive;
        checklist.replaceChildren(...items.map((item) => {
            const entry = document.createElement('li');
            entry.className = item.met ? 'is-met' : 'is-missing';
            entry.textContent = `${item.met ? 'Done' : 'To do'}: ${item.label}`;
            return entry;
        }));

        statusButton.className = isLive ? 'button button-secondary' : 'button';
        statusButton.textContent = isChangingStatus ? 'Working...' : (isLive ? 'Unpublish' : 'Publish');
        statusButton.disabled = isChangingStatus;
    }

    function refreshState() {
        titleCount.textContent = `${titleInput.value.length} / ${TITLE_MAX_LENGTH}`;
        unsavedBadge.hidden = !hasChanges();
        renderStatus();
    }

    function clearMessages() {
        clearItemNotice(titleField, titleError);
        clearItemNotice(notesField, notesError);
        clearItemNotice(saveMessage, saveMessage);
    }

    function clearStatusMessage() {
        clearItemNotice(statusMessage, statusMessage);
        checklist.classList.remove('is-attempted');
    }

    // Nothing can be typed while a save is in progress, so the save can't overwrite what is typed during it.
    function setBusy(isBusy) {
        titleInput.readOnly = isBusy;
        notesInput.readOnly = isBusy;
        freeInput.disabled = isBusy;
        saveButton.disabled = isBusy;
        saveButton.textContent = isBusy ? 'Saving...' : 'Save';
    }

    // Says what went wrong where it happened: under the field at fault, with a floating message as well.
    function explainFailure(status, body) {
        if (status === 409 && body.code === 'LESSON_WOULD_BE_EMPTY') {
            showItemNotice(notesField, notesError, body.error, 'error');
            notesInput.setAttribute('aria-invalid', 'true');
            scrollToElement(notesField);
            notesInput.focus({ preventScroll: true });
            showToast(`Not saved. ${body.error}`, 'error');
            return;
        }

        let text = 'Sorry, we could not save your changes. Please try again.';

        if (status === 404) {
            text = 'This lesson no longer exists. Reload the page to see the current list.';
        }
        else if (status === 403) {
            text = 'You no longer have access to this.';
        }
        else if (status === 400 && body.error) {
            text = body.error;
        }

        showItemNotice(saveMessage, saveMessage, text, 'error');
        showToast(`Not saved. ${text}`, 'error');
    }

    // Brings the form and the tree in line with what the server kept.
    function applySaved(updated) {
        clearStatusMessage();

        savedLesson.title = updated.title;
        savedLesson.notes = updated.note_content ?? '';
        savedLesson.isFree = updated.is_free;

        // Written back only if different, so a title with extra spaces, or notes of only spaces, show as they were stored.
        if (titleInput.value !== savedLesson.title) {
            titleInput.value = savedLesson.title;
        }

        if (notesInput.value !== savedLesson.notes) {
            notesInput.value = savedLesson.notes;
            // Changing the box from code doesn't fire an input event, so the preview is told directly.
            notesTools.refreshPreview();
        }

        freeInput.checked = savedLesson.isFree;
        lastEditedValue.textContent = formatDate(updated.updated_at);

        const found = findLesson(currentTree, savedLesson.id);

        if (found) {
            found.lesson.title = updated.title;
            found.lesson.is_free = updated.is_free;
            found.lesson.has_notes = savedLesson.notes.trim() !== '';
            found.lesson.updated_at = updated.updated_at;
            renderTree();
        }

        refreshState();
        showItemNotice(saveMessage, saveMessage, 'Saved.', 'success');
        showToast(isLive ? 'Saved. Students see this change now.' : 'Saved.');
    }

    async function save() {
        if (isSavingLesson) {
            return;
        }

        clearMessages();

        // The page checks first, so an obvious mistake doesn't cost a request. The server checks again.
        const title = titleInput.value.trim();

        if (title === '') {
            showItemNotice(titleField, titleError, 'Add a title.', 'error');
            titleInput.setAttribute('aria-invalid', 'true');
            scrollToElement(titleField);
            titleInput.focus({ preventScroll: true });
            showToast('Not saved. Add a title.', 'error');
            return;
        }

        // Only what changed is sent.
        const changes = {};

        if (title !== savedLesson.title) {
            changes.title = title;
        }

        if (notesInput.value !== savedLesson.notes) {
            changes.note_content = notesInput.value;
        }

        if (freeInput.checked !== savedLesson.isFree) {
            changes.is_free = freeInput.checked;
        }

        if (Object.keys(changes).length === 0) {
            showItemNotice(saveMessage, saveMessage, 'No changes to save.');
            showToast('No changes to save.');
            return;
        }

        isSavingLesson = true;
        setBusy(true);

        try {
            const { ok, status, data } = await sendAdminJson(
                `${API_URL}/admin/lessons/${savedLesson.id}`,
                'PATCH',
                changes
            );

            if (status === 401) {
                describeExpiredSession(saveMessage, 'Save');
                return;
            }

            if (!ok) {
                explainFailure(status, data);
                return;
            }

            applySaved(data);
        }
        catch (err) {
            console.error(err);
            showItemNotice(saveMessage, saveMessage, 'Sorry, we could not save your changes. Please try again.', 'error');
            showToast('Not saved. Sorry, we could not reach the server. Please try again.', 'error');
        }
        finally {
            isSavingLesson = false;

            if (saveButton.isConnected) {
                setBusy(false);
                saveButton.focus({ preventScroll: true });
            }
        }
    }

    // ----- Publishing and unpublishing -----

    // A message under the Publishing box. What is still missing stays red in the list for as long as the message does.
    function showStatusNotice(text, kind) {
        showItemNotice(statusMessage, statusMessage, text, kind);

        if (kind === 'error') {
            setTimeout(() => checklist.classList.remove('is-attempted'), 10000);
        }
    }

    function explainStatusFailure(status, body) {
        let text = 'Sorry, we could not change the status. Please try again.';

        if (status === 409 && body.code === 'LESSON_NOT_READY') {
            const reasons = (body.problems ?? []).map((problem) => problem.message).join(' ');
            text = `This lesson is not ready to publish. ${reasons}`.trim();
            checklist.classList.add('is-attempted');
        }
        else if (status === 404) {
            text = 'This lesson no longer exists. Reload the page to see the current list.';
        }
        else if (status === 403) {
            text = 'You no longer have access to this.';
        }

        showStatusNotice(text, 'error');
        showToast(`Status not changed. ${text}`, 'error');
    }

    // Brings the page in line with the status the server now has.
    function applyStatus(updated) {
        isLive = updated.is_published;
        lastEditedValue.textContent = formatDate(updated.updated_at);

        const found = findLesson(currentTree, savedLesson.id);

        if (found) {
            found.lesson.is_published = updated.is_published;
            found.lesson.updated_at = updated.updated_at;
            renderTree();
        }

        const text = isLive
            ? 'Published. Students can see this lesson now.'
            : 'Unpublished. Students can no longer see this lesson.';

        showItemNotice(statusMessage, statusMessage, text, 'success');
        showToast(text);
    }

    async function changeStatus() {
        if (isChangingStatus) {
            return;
        }

        clearStatusMessage();

        // Before asking the server, the page says what is missing, so an obvious problem doesn't cost a request.
        // What is still missing is shown in red in the list above.
        if (!isLive) {
            const items = getPublishChecklist({ title: savedLesson.title, notes: savedLesson.notes, videoCount });

            if (hasChanges() || !items.every((item) => item.met)) {
                showStatusNotice('Finish the list above first.', 'error');
                checklist.classList.add('is-attempted');
                scrollToElement(statusSection);
                showToast('Not published. Finish the list in the Publishing box first.', 'error');
                return;
            }
        }

        isChangingStatus = true;
        renderStatus();

        try {
            const action = isLive ? 'unpublish' : 'publish';
            const { ok, status, data } = await sendAdminJson(`${API_URL}/admin/lessons/${savedLesson.id}/${action}`, 'POST');

            if (status === 401) {
                describeExpiredSession(statusMessage, isLive ? 'Unpublish' : 'Publish');
                return;
            }

            if (!ok) {
                explainStatusFailure(status, data);
                return;
            }

            applyStatus(data);
        }
        catch (err) {
            console.error(err);
            showStatusNotice('Sorry, we could not change the status. Please try again.', 'error');
            showToast('Status not changed. Sorry, we could not reach the server. Please try again.', 'error');
        }
        finally {
            isChangingStatus = false;
            renderStatus();

            // A disabled button loses keyboard focus, so it is given back.
            if (statusButton.isConnected) {
                statusButton.focus({ preventScroll: true });
            }
        }
    }

    // ----- Wiring it together -----

    function handleInput() {
        // What the page said about the last action stops being true as soon as the form changes.
        clearMessages();
        clearStatusMessage();
        refreshState();
    }

    statusButton.addEventListener('click', changeStatus);
    form.addEventListener('input', handleInput);

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        save();
    });

    // The server stamps a new "last edited" time on every video change, so it is fetched again to show it.
    async function refreshLastEdited() {
        try {
            const fresh = await fetchAdminJson(`${API_URL}/admin/lessons/${lesson.id}`);

            if (lastEditedValue.isConnected) {
                lastEditedValue.textContent = formatDate(fresh.updated_at);
            }
        }
        catch (err) {
            console.error(err);
        }
    }

    // Brings everything that depends on the videos in line: the count, the tree's markers, and the publishing checklist.
    const videoManager = createVideoManager(lesson.id, lesson.videos, (updatedVideos) => {
        videoCount = updatedVideos.length;
        videosValue.textContent = String(videoCount);

        const found = findLesson(currentTree, lesson.id);

        if (found) {
            found.lesson.video_count = videoCount;
            renderTree();
        }

        renderStatus();
        refreshLastEdited();
    });

    editorHasChanges = () => hasChanges() || videoManager.hasChanges();
    refreshEditorPlace = renderPlace;

    mainArea.replaceChildren(place, titleRow, notice, form, videoManager.element, statusSection, facts, deleteSection);
    renderPlace();
    refreshState();
}

// Loads one lesson in full and opens the editor for it.
async function openLesson(lessonId) {
    latestLessonRequest += 1;
    const request = latestLessonRequest;

    editorHasChanges = () => false;
    refreshEditorPlace = () => {};

    const heading = document.createElement('h1');
    heading.textContent = 'Edit lesson';

    const status = document.createElement('p');
    status.textContent = 'Loading lesson...';

    mainArea.replaceChildren(heading, status);

    try {
        const lesson = await fetchAdminJson(`${API_URL}/admin/lessons/${lessonId}`);

        // The admin has already chosen something else, so this answer is out of date.
        if (request !== latestLessonRequest) {
            return;
        }

        showLessonEditor(lesson);
    }
    catch (err) {
        if (request !== latestLessonRequest) {
            return;
        }

        console.error(err);

        if (err.status === 401) {
            clearToken();
            panelContent.replaceChildren();
            showLoginPrompt(mainArea);
        }
        else if (err.status === 403) {
            panelContent.replaceChildren();
            showNoAccess(mainArea);
        }
        else if (err.status === 404) {
            showAccessMessage(mainArea, 'Lesson not found', 'This lesson no longer exists. Choose another from the list.');
        }
        else {
            showAccessMessage(mainArea, 'Something went wrong', 'Sorry, we could not load this lesson. Please try again.');
        }
    }
}

// Highlights the chosen lesson, opens the topic and section it sits in, and opens its editor.
// Anything opened earlier stays open.
function selectLesson(lessonId) {
    shownAddress = window.location.href;
    rememberCurrentPlace();

    // Any lesson still loading is no longer wanted.
    latestLessonRequest += 1;

    panel.querySelectorAll('[aria-current]').forEach((element) => element.removeAttribute('aria-current'));

    const found = lessonId === null ? null : findLesson(currentTree, lessonId);

    if (!found) {
        editorHasChanges = () => false;
        refreshEditorPlace = () => {};
        panel.querySelector('[data-overview]')?.setAttribute('aria-current', 'page');
        showSubjectSummary(currentTree);
        return;
    }

    const link = panel.querySelector(`[data-lesson-id="${found.lesson.id}"]`);
    link.setAttribute('aria-current', 'page');

    let details = link.closest('details');

    while (details) {
        details.open = true;
        details = details.parentElement.closest('details');
    }

    openLesson(found.lesson.id);
}

// ---------- Hiding and resizing the panel ----------

// The Hide panel button beside "Back to admin". Hiding gives the editor the full width. The choice is remembered,
// like the panel's width. On a phone the panel is a drawer already, so the CSS hides this button there.
function setUpPanelHiding() {
    const layout = document.querySelector('.course-layout');
    const backLink = document.querySelector('.back-link');

    if (!layout || !backLink) {
        return;
    }

    const toggle = createButton('Hide panel', 'panel-hide-toggle');
    toggle.setAttribute('aria-controls', panel.id);

    // The one place that hides or shows the panel, and keeps the button's words and state in step.
    function setHidden(isHidden) {
        layout.classList.toggle('is-panel-hidden', isHidden);
        toggle.textContent = isHidden ? 'Show panel' : 'Hide panel';
        toggle.setAttribute('aria-expanded', String(!isHidden));
    }

    function choose(isHidden) {
        setHidden(isHidden);

        try {
            localStorage.setItem(PANEL_HIDDEN_KEY, String(isHidden));
        }
        catch {
            // Not saving is fine: the choice still applies for this visit.
        }
    }

    toggle.addEventListener('click', () => choose(!layout.classList.contains('is-panel-hidden')));

    showHiddenPanel = () => {
        if (layout.classList.contains('is-panel-hidden')) {
            choose(false);
        }
    };

    let wasHidden = false;

    try {
        wasHidden = localStorage.getItem(PANEL_HIDDEN_KEY) === 'true';
    }
    catch {
        // Storage is unavailable, so the panel starts shown.
    }

    // "Back to admin" and the button share one row.
    const topRow = document.createElement('div');
    topRow.className = 'admin-top-row';
    backLink.before(topRow);
    topRow.append(backLink, toggle);

    setHidden(wasHidden);
}

// The width saved last time, or the normal width if there isn't one. Number(null) is 0, so "nothing saved" falls through.
function readSavedPanelWidth() {
    try {
        const saved = Number(localStorage.getItem(PANEL_WIDTH_KEY));
        return Number.isFinite(saved) && saved > 0 ? saved : PANEL_MIN_WIDTH;
    }
    catch {
        return PANEL_MIN_WIDTH;
    }
}

// Adds a divider between the panel and the editor. Drag it, or focus it and use the arrow keys, Home and End.
// Double-click puts it back to normal. It follows the "window splitter" pattern: a focusable role="separator" that
// tells a screen reader its current, smallest and largest value.
function setUpPanelResizer() {
    const layout = document.querySelector('.course-layout');

    if (!layout) {
        return;
    }

    const resizer = document.createElement('div');
    resizer.className = 'panel-resizer';
    resizer.tabIndex = 0;
    resizer.title = 'Drag to resize. Double-click to reset.';
    resizer.setAttribute('role', 'separator');
    resizer.setAttribute('aria-orientation', 'vertical');
    resizer.setAttribute('aria-label', 'Resize the content panel');
    // drawer.js gives the panel its id, and it runs before this script.
    resizer.setAttribute('aria-controls', panel.id);

    layout.classList.add('is-resizable');
    panel.after(resizer);

    // What the admin chose, kept apart from what fits: a narrow window squeezes the panel for now,
    // and widening the window again brings the chosen width back.
    let preferredWidth = readSavedPanelWidth();

    // The width on screen right now, which can be less than preferredWidth in a narrow window.
    let shownWidth = PANEL_MIN_WIDTH;

    // A drag is measured from where it started: the pointer's position and the panel's width at that moment.
    // hasMoved tells a real drag from a plain click, so a click (or each click of a double-click) changes nothing.
    let isDragging = false;
    let hasMoved = false;
    let dragStartX = 0;
    let dragStartWidth = 0;

    function getMaxWidth() {
        const room = layout.getBoundingClientRect().width - EDITOR_MIN_WIDTH;
        return Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, room));
    }

    // The one place that sets the width: the variable the grid reads, and the numbers the divider reports.
    // Returns the width that was used, after keeping it within the limits.
    function applyWidth(requested) {
        const maxWidth = getMaxWidth();
        const width = Math.round(Math.min(Math.max(requested, PANEL_MIN_WIDTH), maxWidth));

        shownWidth = width;
        layout.style.setProperty('--panel-width', `${width}px`);
        resizer.setAttribute('aria-valuemin', String(PANEL_MIN_WIDTH));
        resizer.setAttribute('aria-valuemax', String(Math.round(maxWidth)));
        resizer.setAttribute('aria-valuenow', String(width));

        return width;
    }

    // Storage can be unavailable, so a failure just means the width isn't remembered.
    function choose(requested) {
        preferredWidth = applyWidth(requested);

        try {
            localStorage.setItem(PANEL_WIDTH_KEY, String(preferredWidth));
        }
        catch {
            // Not saving is fine: the width still applies for this visit.
        }
    }

    // Pointer capture sends every move to the divider until the button is let go, even if the pointer leaves it.
    resizer.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) {
            return;
        }

        event.preventDefault();
        isDragging = true;
        hasMoved = false;
        dragStartX = event.clientX;
        dragStartWidth = shownWidth;
        resizer.setPointerCapture(event.pointerId);
        document.body.classList.add('is-resizing-panel');
    });

    // The new width is the starting width plus how far the pointer has moved, so the panel's edge follows the pointer
    // without jumping to it, wherever on the divider it was grabbed.
    resizer.addEventListener('pointermove', (event) => {
        if (!isDragging) {
            return;
        }

        const distance = event.clientX - dragStartX;

        if (distance !== 0) {
            hasMoved = true;
            applyWidth(dragStartWidth + distance);
        }
    });

    // The width is only saved when a real drag ends, not on every move and not after a plain click.
    function stopDragging() {
        if (!isDragging) {
            return;
        }

        isDragging = false;
        document.body.classList.remove('is-resizing-panel');

        if (hasMoved) {
            choose(shownWidth);
        }
    }

    resizer.addEventListener('pointerup', stopDragging);
    resizer.addEventListener('pointercancel', stopDragging);

    resizer.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowLeft') {
            choose(preferredWidth - PANEL_KEY_STEP);
        }
        else if (event.key === 'ArrowRight') {
            choose(preferredWidth + PANEL_KEY_STEP);
        }
        else if (event.key === 'Home') {
            choose(PANEL_MIN_WIDTH);
        }
        else if (event.key === 'End') {
            choose(getMaxWidth());
        }
        else {
            return;
        }

        // The arrow keys would otherwise also scroll the page.
        event.preventDefault();
    });

    resizer.addEventListener('dblclick', () => choose(PANEL_MIN_WIDTH));

    // A narrower window can leave less room for the editor, so the limits are worked out again.
    window.addEventListener('resize', () => applyWidth(preferredWidth));

    applyWidth(preferredWidth);
}

// ---------- Loading ----------

async function loadContentManager() {
    if (!(await confirmAdminAccess(mainArea))) {
        panelContent.replaceChildren();
        return;
    }

    try {
        const subjects = await fetchAdminJson(`${API_URL}/admin/subjects`);
        const subjectId = readPositiveParam('subject');

        panelContent.replaceChildren(createSubjectPicker(subjects, subjectId));

        if (subjectId === null) {
            const heading = document.createElement('h1');
            heading.textContent = 'Content';

            const paragraph = document.createElement('p');
            paragraph.textContent = 'Choose a subject to see its sections, topics and lessons.';

            mainArea.replaceChildren(heading, paragraph);
            return;
        }

        currentTree = await fetchAdminJson(`${API_URL}/admin/subjects/${subjectId}/tree`);
        document.title = `${currentTree.name} | Content | ${SITE_NAME}`;

        // Like "About this subject" on the student course page: the way back to the subject's summary.
        // It's an ordinary link, so the panel's click handler takes care of it, unsaved-changes question included.
        const overviewLink = document.createElement('a');
        overviewLink.className = 'course-panel-link admin-overview-link';
        overviewLink.href = `admin-content.html?subject=${currentTree.id}`;
        overviewLink.dataset.overview = 'true';
        overviewLink.textContent = 'Subject overview';

        panelContent.append(overviewLink, createStructureToggle(), treeContainer);
        renderTree();
        selectLesson(readPositiveParam('lesson'));
    }
    catch (err) {
        console.error(err);
        panelContent.replaceChildren();

        if (err.status === 401) {
            clearToken();
            showLoginPrompt(mainArea);
        }
        else if (err.status === 403) {
            showNoAccess(mainArea);
        }
        else if (err.status === 404) {
            showAccessMessage(mainArea, 'Subject not found', 'This subject could not be found.', 'Back to content', 'admin-content.html');
        }
        else {
            showAccessMessage(mainArea, 'Something went wrong', 'Sorry, we could not load this. Please refresh the page or try again later.');
        }
    }
}

// ---------- Moving around the page ----------

// One listener for the whole panel. Choosing a lesson changes the address without reloading the page.
// The tree's buttons aren't links, so their clicks pass straight through here.
panel.addEventListener('click', (event) => {
    const link = event.target.closest('a');

    // Clicks meant for a new tab or window keep their normal behaviour.
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
    }

    event.preventDefault();

    // Clicking the lesson that is already open changes nothing, so there is nothing to lose.
    if (link.href === window.location.href) {
        return;
    }

    if (editorHasChanges() && !window.confirm('You have unsaved changes. Leave this lesson without saving?')) {
        return;
    }

    window.history.pushState(null, '', link.href);
    selectLesson(readPositiveParam('lesson'));
});

// Back and Forward change the address without a page load. If there are unsaved changes and the admin stays,
// the address is put back as it was.
window.addEventListener('popstate', () => {
    if (!currentTree) {
        return;
    }

    if (editorHasChanges() && !window.confirm('You have unsaved changes. Leave this lesson without saving?')) {
        window.history.pushState(null, '', shownAddress);
        return;
    }

    selectLesson(readPositiveParam('lesson'));
});

// A click anywhere outside the open ⋯ menu closes it.
document.addEventListener('click', (event) => {
    if (openMenu && !openMenu.wrapper.contains(event.target)) {
        openMenu.close();
    }
});

// Reloading, closing the tab, or changing subject asks the browser to warn first.
window.addEventListener('beforeunload', (event) => {
    if (editorHasChanges()) {
        event.preventDefault();
        event.returnValue = '';
    }
});

setUpPanelHiding();
setUpPanelResizer();
loadContentManager();