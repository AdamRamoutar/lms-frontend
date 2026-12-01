// ---------- Page elements, and what the page remembers ----------

const panel = document.querySelector('.course-panel');
const panelContent = document.querySelector('.course-panel-content');
const mainArea = document.querySelector('.course-main');

// The page puts its own content back after Back and Forward, so the browser must not move the scroll position by itself.
// Otherwise cancelling "leave without saving" would still jump the page to where the earlier entry was scrolled.
history.scrollRestoration = 'manual';

const TITLE_MAX_LENGTH = 255;

// The subject's whole structure, loaded once. Choosing a lesson only changes the highlight and the right-hand side.
let currentTree = null;

// The lesson in the editor, as the server last saved it, and whether a save is in progress.
let savedLesson = null;
let isSavingLesson = false;

// Asks the open editor whether it has changes that aren't saved yet. Replaced each time an editor opens.
let editorHasChanges = () => false;

// The address the page is showing, so Back and Forward can be undone if the student decides not to leave.
let shownAddress = window.location.href;

// Counts lesson loads, so a slow answer for an earlier lesson can't draw over a later one.
let latestLessonRequest = 0;

// Whether the tree shows its editing controls. Off by default, so browsing the tree stays uncluttered.
let isEditingStructure = false;

// Closes whichever Add form is open, so only one is open at a time. Set by the form that opened last.
let closeOpenAddForm = null;

// Holds the tree, under the subject picker. Only this part is redrawn, so the picker keeps its choice.
const treeContainer = document.createElement('div');
treeContainer.className = 'admin-tree';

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

// ---------- The panel ----------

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

function createLessonItem(tree, lesson) {
    const item = document.createElement('li');

    const link = document.createElement('a');
    link.className = 'admin-lesson-link';
    link.href = `admin-content.html?subject=${tree.id}&lesson=${lesson.id}`;
    link.dataset.lessonId = lesson.id;

    const title = document.createElement('span');
    title.textContent = lesson.title;

    const badges = document.createElement('span');
    badges.className = 'admin-badges';

    // A lesson with nothing in it is easy to miss, so it says so.
    if (!lesson.has_notes && lesson.video_count === 0) {
        badges.append(createBadge('Empty', 'badge-muted'));
    }

    badges.append(lesson.is_published ? createBadge('Live', 'badge-live') : createBadge('Draft', 'badge-draft'));

    link.append(title, badges);
    item.append(link);
    return item;
}

function createEmptyNote(text) {
    const note = document.createElement('p');
    note.className = 'admin-empty';
    note.textContent = text;
    return note;
}

function createTopic(tree, topic, index) {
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
        list.append(...topic.lessons.map((lesson) => createLessonItem(tree, lesson)));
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

    return details;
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
        details.append(createTopic(tree, topic, topicIndex));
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

    return details;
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

// Replaces one lesson's entry in the panel, so a rename or a change of status shows straight away.
function refreshLessonItem(lesson) {
    const oldLink = panel.querySelector(`[data-lesson-id="${lesson.id}"]`);

    if (!oldLink) {
        return;
    }

    const newItem = createLessonItem(currentTree, lesson);

    if (oldLink.hasAttribute('aria-current')) {
        newItem.querySelector('a').setAttribute('aria-current', 'page');
    }

    oldLink.closest('li').replaceWith(newItem);
}

// Draws the tree from currentTree. Every change to the structure updates currentTree first, then calls this,
// so the panel always matches the data. Open sections and topics, and the highlighted lesson, survive the redraw.
function renderTree() {

    // The redraw replaces every Add form, so any reference to an old one is dropped.
    closeOpenAddForm = null;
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

    treeContainer.querySelectorAll('details').forEach((details) => {
        details.open = openKeys.has(details.dataset.key);
    });

    // The editor isn't reloaded, so only the highlight is put back.
    const lessonId = readPositiveParam('lesson');
    const currentLink = lessonId === null ? null : treeContainer.querySelector(`[data-lesson-id="${lessonId}"]`);

    if (currentLink) {
        currentLink.setAttribute('aria-current', 'page');
    }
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

    return button;
}

// The "Add …" button at the end of a list in the tree. Pressing it opens a small form in its place.
// The form sends the title to url. On success, the server's answer goes to onAdded, which updates currentTree and redraws.
function createAddForm({ buttonText, inputLabel, placeholder, url, onAdded }) {
    const wrapper = document.createElement('div');
    wrapper.className = 'admin-add';

    const openButton = createButton(`+ ${buttonText}`, 'admin-add-button');

    const form = document.createElement('form');
    form.className = 'admin-add-form';
    form.noValidate = true;
    form.hidden = true;

    const input = createTextInput(inputLabel, placeholder, TITLE_MAX_LENGTH);
    const saveButton = createButton('Save', 'button button-small', 'submit');
    const cancelButton = createButton('Cancel', 'button button-secondary button-small');

    const actions = document.createElement('div');
    actions.className = 'admin-add-actions';
    actions.append(saveButton, cancelButton);

    const message = document.createElement('p');
    message.className = 'form-message';
    message.setAttribute('role', 'status');

    form.append(input, actions, message);
    wrapper.append(openButton, form);

    let isSaving = false;

    function close() {
        clearItemNotice(form, message);
        input.value = '';
        form.hidden = true;
        openButton.hidden = false;

        if (closeOpenAddForm === close) {
            closeOpenAddForm = null;
        }
    }

    function open() {
        if (closeOpenAddForm) {
            closeOpenAddForm();
        }

        closeOpenAddForm = close;
        openButton.hidden = true;
        form.hidden = false;
        input.focus();
    }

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
        showToast(`Not added. ${text}`, 'error');
        input.focus();
    }

    openButton.addEventListener('click', open);

    cancelButton.addEventListener('click', () => {
        close();
        openButton.focus();
    });

    // Escape cancels. stopPropagation keeps the same key press from also closing the phone drawer.
    form.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !isSaving) {
            event.stopPropagation();
            close();
            openButton.focus();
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

        setBusy(true);

        try {
            const { ok, status, data } = await sendAdminJson(url, 'POST', { title });

            if (status === 401) {
                describeExpiredSession(message, 'Save');
                return;
            }

            if (!ok) {
                fail(describeAdminFailure(status, data));
                return;
            }

            onAdded(data);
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

    return wrapper;
}

// Makes one element in the tree flash briefly and brings it into view, so a change is easy to spot.
function flashInTree(element) {
    element.classList.add('is-flash');
    element.scrollIntoView({ block: 'nearest' });
    setTimeout(() => element.classList.remove('is-flash'), 1500);
}

// After a redraw, opens one section or topic and whatever it sits in, brings it into view, flashes it,
// and puts focus on it, because the form that had focus is gone.
function revealInTree(key) {
    const details = treeContainer.querySelector(`[data-key="${key}"]`);

    if (!details) {
        return;
    }

    let current = details;

    while (current) {
        current.open = true;
        current = current.parentElement.closest('details');
    }

    const summary = details.querySelector('summary');
    flashInTree(summary);
    summary.focus({ preventScroll: true });
}

function handleSectionAdded(created) {
    const { moduleLabel } = getLevelDetails(currentTree.level_name);

    currentTree.modules.push({ ...created, topics: [] });
    renderTree();
    revealInTree(`module-${created.id}`);
    showToast(`${moduleLabel} "${created.title}" added.`);
}

function handleTopicAdded(moduleRow, created) {
    moduleRow.topics.push({ ...created, module_id: moduleRow.id, lessons: [] });
    renderTree();
    revealInTree(`topic-${created.id}`);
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
        const newLink = treeContainer.querySelector(`[data-lesson-id="${created.id}"]`);

        if (newLink) {
            flashInTree(newLink);
            newLink.focus({ preventScroll: true });
        }

        showToast(`Lesson "${created.title}" added as a draft. Your unsaved changes are still here.`);
        return;
    }

    showToast(`Lesson "${created.title}" added as a draft.`);
    window.history.pushState(null, '', `admin-content.html?subject=${currentTree.id}&lesson=${created.id}`);
    selectLesson(created.id);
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
        `${tree.modules.length} ${moduleLabel.toLowerCase()}${tree.modules.length === 1 ? '' : 's'}`,
        `${topics.length} ${topics.length === 1 ? 'topic' : 'topics'}`,
        `${live} live`,
        `${drafts} ${drafts === 1 ? 'draft' : 'drafts'}`
    ].forEach((text) => {
        const item = document.createElement('li');
        item.textContent = text;
        stats.append(item);
    });

    const hint = document.createElement('p');
    hint.textContent = 'Choose a lesson in the list to see it here.';

    mainArea.replaceChildren(heading, level, stats, hint);
}

// ---------- Video helpers ----------

const VIDEO_LINK_MAX_LENGTH = 2048;

// A web address starting with http:// or https://, the only kind of video link the server accepts.
function isWebAddress(value) {
    if (!/^https?:\/\//i.test(value)) {
        return false;
    }

    try {
        const { protocol } = new URL(value);
        return protocol === 'https:' || protocol === 'http:';
    }
    catch {
        return false;
    }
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

// Says the login has run out, with a link that opens the login page in a new tab, so that typing isn't lost.
function describeExpiredSession(target, buttonName) {
    clearToken();
    target.textContent = 'Your session has expired. ';

    const link = document.createElement('a');
    link.href = `login.html?${new URLSearchParams({ next: 'admin.html' })}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Log in in a new tab';

    target.append(link, `, then press ${buttonName} again. Your changes are still here.`);
    showToast('Your session has expired. Log in again in a new tab, then press the button again.', 'error');
}

// The list of a lesson's videos, with adding, renaming, moving and removing. Each change is saved to the server at once.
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
    hint.textContent = 'Each change to a video is saved as soon as you press its button.';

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
    const addLink = createTextInput('New video link', 'https://...', VIDEO_LINK_MAX_LENGTH);
    const addButton = createButton('Add video', 'button button-small', 'submit');

    const addMessage = document.createElement('p');
    addMessage.className = 'form-message';
    addMessage.setAttribute('role', 'status');

    addForm.append(addHeading, addTitle, addLink, addButton, addMessage);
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

    function describeFailure(status, body) {
        if (status === 409 && body.code === 'LESSON_WOULD_BE_EMPTY') {
            return body.error;
        }

        if (status === 404 && body.error) {
            return `${body.error} Reload the page to see the current list.`;
        }

        if (status === 403) {
            return 'You no longer have access to this.';
        }

        if (status === 400 && body.error) {
            return body.error;
        }

        return 'Sorry, we could not save that. Please try again.';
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
                fail(owner, target, label, describeFailure(status, data));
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
        return rows.some((row) => row.isDirty()) || addTitle.value.trim() !== '' || addLink.value.trim() !== '';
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

        const linkInput = createTextInput(`${label} link`, 'https://...', VIDEO_LINK_MAX_LENGTH);
        linkInput.value = video.video_link;

        const actions = document.createElement('div');
        actions.className = 'admin-video-actions';

        const saveButton = createButton('Save', 'button button-small', 'submit');
        const upButton = createButton('Move up', 'button button-secondary button-small');
        const downButton = createButton('Move down', 'button button-secondary button-small');
        const removeButton = createButton('Remove', 'button button-secondary button-danger button-small');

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

        actions.append(saveButton, upButton, downButton, removeButton);
        form.append(name, titleInput, linkInput, actions, rowMessage);
        item.append(form);

        const row = {
            videoId: video.id,
            label,
            element: item,
            message: rowMessage,
            isDirty: () => titleInput.value.trim() !== (video.title ?? '') || linkInput.value.trim() !== video.video_link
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
            const link = linkInput.value.trim();

            if (!isWebAddress(link)) {
                linkInput.setAttribute('aria-invalid', 'true');
                linkInput.focus({ preventScroll: true });
                fail(item, rowMessage, label, 'A video link must be a web address starting with http:// or https://.');
                return;
            }

            // Only what changed is sent. A blank title is sent as null, which means "no title".
            const changes = {};

            if (title !== (video.title ?? '')) {
                changes.title = title === '' ? null : title;
            }

            if (link !== video.video_link) {
                changes.video_link = link;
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

            video.title = result.title;
            video.video_link = result.video_link;
            titleInput.value = video.title ?? '';
            linkInput.value = video.video_link;

            succeed(rowMessage, `${label} saved.`);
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
        const link = addLink.value.trim();

        if (!isWebAddress(link)) {
            addLink.setAttribute('aria-invalid', 'true');
            addLink.focus({ preventScroll: true });
            fail(addForm, addMessage, 'New video', 'A video link must be a web address starting with http:// or https://.');
            return;
        }

        const body = title === '' ? { video_link: link } : { title, video_link: link };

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
        addLink.value = '';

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
    notesHint.textContent = 'Plain text for now. Maths and formatting come later.';

    const notesError = document.createElement('p');
    notesError.className = 'form-message';
    notesError.id = 'lesson-notes-error';

    notesField.append(notesLabel, notesInput, notesHint, notesError);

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

    const topicValue = document.createElement('dd');
    topicValue.textContent = lesson.topic_title;

    const facts = document.createElement('dl');
    facts.className = 'admin-facts';

    [['Topic', topicValue], ['Videos', videosValue], ['Last edited', lastEditedValue]].forEach(([name, valueElement]) => {
        const term = document.createElement('dt');
        term.textContent = name;
        facts.append(term, valueElement);
    });

    const note = document.createElement('p');
    note.className = 'admin-empty';
    note.textContent = 'Deleting comes in the next stage.';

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

    // Brings the form and the panel in line with what the server kept.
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
        }

        freeInput.checked = savedLesson.isFree;
        lastEditedValue.textContent = formatDate(updated.updated_at);

        const found = findLesson(currentTree, savedLesson.id);

        if (found) {
            found.lesson.title = updated.title;
            found.lesson.is_free = updated.is_free;
            found.lesson.has_notes = savedLesson.notes.trim() !== '';
            found.lesson.updated_at = updated.updated_at;
            refreshLessonItem(found.lesson);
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
            refreshLessonItem(found.lesson);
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

    // Brings everything that depends on the videos in line: the count, the panel's markers, and the publishing checklist.
    const videoManager = createVideoManager(lesson.id, lesson.videos, (updatedVideos) => {
        videoCount = updatedVideos.length;
        videosValue.textContent = String(videoCount);

        const found = findLesson(currentTree, lesson.id);

        if (found) {
            found.lesson.video_count = videoCount;
            refreshLessonItem(found.lesson);
        }

        renderStatus();
        refreshLastEdited();
    });

    editorHasChanges = () => hasChanges() || videoManager.hasChanges();

    mainArea.replaceChildren(titleRow, notice, form, videoManager.element, statusSection, facts, note);
    refreshState();
}

// Loads one lesson in full and opens the editor for it.
async function openLesson(lessonId) {
    latestLessonRequest += 1;
    const request = latestLessonRequest;

    editorHasChanges = () => false;

    const heading = document.createElement('h1');
    heading.textContent = 'Edit lesson';

    const status = document.createElement('p');
    status.textContent = 'Loading lesson...';

    mainArea.replaceChildren(heading, status);

    try {
        const lesson = await fetchAdminJson(`${API_URL}/admin/lessons/${lessonId}`);

        // The student has already chosen something else, so this answer is out of date.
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

    // Any lesson still loading is no longer wanted.
    latestLessonRequest += 1;

    panel.querySelectorAll('[aria-current]').forEach((element) => element.removeAttribute('aria-current'));

    const found = lessonId === null ? null : findLesson(currentTree, lessonId);

    if (!found) {
        editorHasChanges = () => false;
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

        panelContent.append(createStructureToggle(), treeContainer);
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

// Back and Forward change the address without a page load. If there are unsaved changes and the student stays,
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

// Reloading, closing the tab, or changing subject asks the browser to warn first.
window.addEventListener('beforeunload', (event) => {
    if (editorHasChanges()) {
        event.preventDefault();
        event.returnValue = '';
    }
});

loadContentManager();

