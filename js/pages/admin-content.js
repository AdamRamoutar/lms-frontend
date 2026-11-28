const panel = document.querySelector('.course-panel');
const panelContent = document.querySelector('.course-panel-content');
const mainArea = document.querySelector('.course-main');

// The subject's whole structure, loaded once. Choosing a lesson only changes the highlight and the right-hand side.
let currentTree = null;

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

// A read-only summary. The editor replaces this in the next stage.
function showLessonSummary({ lesson, topic }) {
    const heading = document.createElement('h1');
    heading.textContent = lesson.title;

    const status = document.createElement('p');
    status.append(lesson.is_published ? createBadge('Live', 'badge-live') : createBadge('Draft', 'badge-draft'));

    const facts = document.createElement('dl');
    facts.className = 'admin-facts';

    [
        ['Topic', topic.title],
        ['Last edited', formatDate(lesson.updated_at)],
        ['Notes', lesson.has_notes ? 'Yes' : 'No'],
        ['Videos', String(lesson.video_count)],
        ['Free preview', lesson.is_free ? 'Yes' : 'No']
    ].forEach(([name, value]) => {
        const term = document.createElement('dt');
        term.textContent = name;

        const description = document.createElement('dd');
        description.textContent = value;

        facts.append(term, description);
    });

    const note = document.createElement('p');
    note.textContent = 'Editing comes next.';

    mainArea.replaceChildren(heading, status, facts, note);
}

// Highlights the chosen lesson, opens the topic and section it sits in, and shows its summary.
// Anything the student opened earlier stays open.
function selectLesson(lessonId) {
    panel.querySelectorAll('[aria-current]').forEach((element) => element.removeAttribute('aria-current'));

    const found = lessonId === null ? null : findLesson(currentTree, lessonId);

    if (!found) {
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

    showLessonSummary(found);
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

    if (link.href !== window.location.href) {
        window.history.pushState(null, '', link.href);
    }

    selectLesson(readPositiveParam('lesson'));
});

// Back and Forward change the address without a page load, so the page follows them.
window.addEventListener('popstate', () => {
    if (currentTree) {
        selectLesson(readPositiveParam('lesson'));
    }
});

loadContentManager();