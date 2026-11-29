const panel = document.querySelector('.course-panel');
const panelContent = document.querySelector('.course-panel-content');
const mainArea = document.querySelector('.course-main');

// The subject's whole structure, loaded once. Choosing a lesson only changes the highlight and the right-hand side.
let currentTree = null;

const TITLE_MAX_LENGTH = 255;

// The lesson in the editor, as the server last saved it, and whether a save is in progress.
let savedLesson = null;
let isSavingLesson = false;

// Asks the open editor whether it has changes that aren't saved yet. Replaced each time an editor opens.
let editorHasChanges = () => false;

// The address the page is showing, so Back and Forward can be undone if the student decides not to leave.
let shownAddress = window.location.href;

// Counts lesson loads, so a slow answer for an earlier lesson can't draw over a later one.
let latestLessonRequest = 0;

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

    const summary = document.createElement('summary');
    summary.textContent = `${index + 1}. ${topic.title}`;
    details.append(summary);

    if (topic.lessons.length === 0) {
        details.append(createEmptyNote('No lessons yet.'));
        return details;
    }

    const list = document.createElement('ul');
    list.className = 'admin-lessons';
    list.append(...topic.lessons.map((lesson) => createLessonItem(tree, lesson)));
    details.append(list);

    return details;
}

function createSection(tree, moduleRow, index, moduleLabel) {
    const details = document.createElement('details');
    details.className = 'admin-section';

    const summary = document.createElement('summary');
    summary.textContent = `${moduleLabel} ${index + 1}: ${moduleRow.title}`;
    details.append(summary);

    if (moduleRow.topics.length === 0) {
        details.append(createEmptyNote('No topics yet.'));
        return details;
    }

    moduleRow.topics.forEach((topic, topicIndex) => {
        details.append(createTopic(tree, topic, topicIndex));
    });

    return details;
}

function createTree(tree) {
    const { moduleLabel } = getLevelDetails(tree.level_name);

    if (tree.modules.length === 0) {
        return [createEmptyNote(`This subject has no ${moduleLabel.toLowerCase()}s yet.`)];
    }

    return tree.modules.map((moduleRow, index) => createSection(tree, moduleRow, index, moduleLabel));
}

// ---------- The right-hand side ----------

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

    // NEW: whether the lesson is live, how many videos it has, and whether a status change is in progress.
    let isLive = lesson.is_published;
    const videoCount = lesson.videos.length;
    let isChangingStatus = false;

    // ----- The heading, the status and the live notice -----

    const heading = document.createElement('h1');
    heading.textContent = 'Edit lesson';

    // NEW: the badge is filled in by renderStatus, because it changes when the lesson is published or unpublished.
    const statusBadge = document.createElement('span');
    const unsavedBadge = createBadge('Unsaved changes', 'badge-unsaved');
    unsavedBadge.hidden = true;

    const titleRow = document.createElement('div');
    titleRow.className = 'lesson-title-row';
    titleRow.append(heading, statusBadge, unsavedBadge);

    // NEW: always created, and shown only while the lesson is live.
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

    // ----- NEW: the publishing box -----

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

    // ----- What is known about the lesson, read-only for now -----

    const lastEditedValue = document.createElement('dd');
    lastEditedValue.textContent = formatDate(lesson.updated_at);

    const facts = document.createElement('dl');
    facts.className = 'admin-facts';

    [
        ['Topic', lesson.topic_title],
        ['Videos', String(videoCount)]
    ].forEach(([name, value]) => {
        const term = document.createElement('dt');
        term.textContent = name;

        const description = document.createElement('dd');
        description.textContent = value;

        facts.append(term, description);
    });

    const lastEditedTerm = document.createElement('dt');
    lastEditedTerm.textContent = 'Last edited';
    facts.append(lastEditedTerm, lastEditedValue);

    const note = document.createElement('p');
    note.className = 'admin-empty';
    note.textContent = 'Videos and deleting come in the next stages.';

    // ----- Changes, and what the page says about them -----

    function hasChanges() {
        return titleInput.value.trim() !== savedLesson.title
            || notesInput.value !== savedLesson.notes
            || freeInput.checked !== savedLesson.isFree;
    }

    function clearStatusMessage() {
        statusMessage.textContent = '';
        statusMessage.classList.remove('is-success');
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
        titleError.textContent = '';
        notesError.textContent = '';
        saveMessage.textContent = '';
        saveMessage.classList.remove('is-success');
        titleInput.removeAttribute('aria-invalid');
        notesInput.removeAttribute('aria-invalid');
    }

    // Nothing can be typed while a save is in progress, so the save can't overwrite what is typed during it.
    function setBusy(isBusy) {
        titleInput.readOnly = isBusy;
        notesInput.readOnly = isBusy;
        freeInput.disabled = isBusy;
        saveButton.disabled = isBusy;
        saveButton.textContent = isBusy ? 'Saving...' : 'Save';
    }

    // The session ran out while editing. The typing is kept: a login in another tab is shared by this one.
    // NEW: it now writes into whichever message area the action used, and names that action's button.
    function showSessionExpired(target, buttonName) {
        clearToken();
        target.textContent = 'Your session has expired. ';

        const link = document.createElement('a');
        link.href = `login.html?${new URLSearchParams({ next: 'admin.html' })}`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Log in in a new tab';

        target.append(link, `, then press ${buttonName} again. Your changes are still here.`);
    }

    function explainFailure(status, body) {
        if (status === 409 && body.code === 'LESSON_WOULD_BE_EMPTY') {
            notesError.textContent = body.error;
            notesInput.setAttribute('aria-invalid', 'true');
            notesInput.focus();
            return;
        }

        if (status === 404) {
            saveMessage.textContent = 'This lesson no longer exists. Reload the page to see the current list.';
            return;
        }

        if (status === 403) {
            saveMessage.textContent = 'You no longer have access to this.';
            return;
        }

        if (status === 400 && body.error) {
            saveMessage.textContent = body.error;
            return;
        }

        saveMessage.textContent = 'Sorry, we could not save your changes. Please try again.';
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
        saveMessage.textContent = 'Saved.';
        saveMessage.classList.add('is-success');
    }

    async function save() {
        if (isSavingLesson) {
            return;
        }

        clearMessages();

        // The page checks first, so an obvious mistake doesn't cost a request. The server checks again.
        const title = titleInput.value.trim();

        if (title === '') {
            titleError.textContent = 'Add a title.';
            titleInput.setAttribute('aria-invalid', 'true');
            titleInput.focus();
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
            saveMessage.textContent = 'No changes to save.';
            return;
        }

        isSavingLesson = true;
        setBusy(true);

        try {
            const response = await fetch(`${API_URL}/admin/lessons/${savedLesson.id}`, {
                method: 'PATCH',
                headers: { ...buildRequestHeaders(), 'Content-Type': 'application/json' },
                body: JSON.stringify(changes)
            });

            if (response.status === 401) {
                showSessionExpired(saveMessage, 'Save');
                return;
            }

            const body = await response.json().catch(() => ({}));

            if (!response.ok) {
                explainFailure(response.status, body);
                return;
            }

            applySaved(body);
        }
        catch (err) {
            console.error(err);
            saveMessage.textContent = 'Sorry, we could not save your changes. Please try again.';
        }
        finally {
            isSavingLesson = false;

            if (saveButton.isConnected) {
                setBusy(false);
                saveButton.focus();
            }
        }
    }

    // ----- NEW: publishing and unpublishing -----

    function explainStatusFailure(status, body) {
        if (status === 409 && body.code === 'LESSON_NOT_READY') {
            const reasons = (body.problems ?? []).map((problem) => problem.message).join(' ');
            statusMessage.textContent = `This lesson is not ready to publish. ${reasons}`.trim();
            return;
        }

        if (status === 404) {
            statusMessage.textContent = 'This lesson no longer exists. Reload the page to see the current list.';
            return;
        }

        if (status === 403) {
            statusMessage.textContent = 'You no longer have access to this.';
            return;
        }

        statusMessage.textContent = 'Sorry, we could not change the status. Please try again.';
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

        statusMessage.textContent = isLive
            ? 'Published. Students can see this lesson now.'
            : 'Unpublished. Students can no longer see this lesson.';
        statusMessage.classList.add('is-success');
    }

    async function changeStatus() {
        if (isChangingStatus) {
            return;
        }

        clearStatusMessage();

        // Before asking the server, the page says what is missing, so an obvious problem doesn't cost a request.
        // The list above already names it, including unsaved changes.
        if (!isLive) {
            const items = getPublishChecklist({ title: savedLesson.title, notes: savedLesson.notes, videoCount });

            if (hasChanges() || !items.every((item) => item.met)) {
                statusMessage.textContent = 'Finish the list above first.';
                return;
            }
        }

        isChangingStatus = true;
        renderStatus();

        try {
            const response = await fetch(`${API_URL}/admin/lessons/${savedLesson.id}/${isLive ? 'unpublish' : 'publish'}`, {
                method: 'POST',
                headers: buildRequestHeaders()
            });

            if (response.status === 401) {
                showSessionExpired(statusMessage, isLive ? 'Unpublish' : 'Publish');
                return;
            }

            const body = await response.json().catch(() => ({}));

            if (!response.ok) {
                explainStatusFailure(response.status, body);
                return;
            }

            applyStatus(body);
        }
        catch (err) {
            console.error(err);
            statusMessage.textContent = 'Sorry, we could not change the status. Please try again.';
        }
        finally {
            isChangingStatus = false;
            renderStatus();

            // A disabled button loses keyboard focus, so it is given back.
            if (statusButton.isConnected) {
                statusButton.focus();
            }
        }
    }

    statusButton.addEventListener('click', changeStatus);

    function handleInput() {
        // What the page said about the last action stops being true as soon as the form changes.
        saveMessage.textContent = '';
        saveMessage.classList.remove('is-success');
        clearStatusMessage();
        refreshState();
    }

    form.addEventListener('input', handleInput);

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        save();
    });

    editorHasChanges = hasChanges;

    mainArea.replaceChildren(titleRow, notice, form, statusSection, facts, note);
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

        panelContent.append(...createTree(currentTree));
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